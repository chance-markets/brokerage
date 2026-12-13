"""Build disposable, isolated arm64 benchmark variants. Never patch a working tree."""
import os
import pathlib
import re
import shutil
import subprocess
import sys
import tempfile

Path = pathlib.Path
ROOT = Path(__file__).resolve().parents[1]
BASE = 'd63c4b7'


def run(path, *args, **env):
    subprocess.run(args, cwd=path, check=True, env={**os.environ, **env})


def patch(file, before, after):
    text = file.read_text()
    if text.count(before) != 1:
        raise ValueError(f'Unexpected source in {file.name} at {before}')
    file.write_text(text.replace(before, after))


def renderer(path, report):
    src = path / 'src/renderer/src'
    shutil.copy(ROOT / 'bench/workload.ts', src)
    main = src / 'main.tsx'
    main.write_text("""
import { run } from "./workload";
""" + report + """
const fail = e => report({stage:"error", error: String(e?.message ?? e)});
window.addEventListener("error", event => fail(event.message));
window.addEventListener("unhandledrejection", event => fail(event.reason));
const realFetch = window.fetch.bind(window);
window.fetch = (input, init) => {
  const raw = typeof input === 'string' ? input : input.url ?? input.href;
  if (/^https?:/.test(raw) && !raw.startsWith("http://ipc.localhost")) return Promise.reject(new Error("Offline"));
  return realFetch(input, init);
};
window.WebSocket = class extends EventTarget { readyState = 0; send() {} close() {} };
""" + main.read_text() + '\nrun(report).catch(fail);\n')


def electron(work):
    path = Path(tempfile.mkdtemp(dir=work, prefix='electron-'))
    with tempfile.TemporaryFile() as archive:
        subprocess.run(['git', 'archive', BASE], cwd=ROOT, check=True, stdout=archive)
        archive.seek(0)
        subprocess.run(['tar', '-xf', '-'], cwd=path, check=True, stdin=archive)
    run(path, 'bun', 'install', '--frozen-lockfile')
    main = path / 'src/main/index.ts'
    patch(main, 'if (!app.requestSingleInstanceLock()', """
app.setPath("userData", process.env.CHANCE_PROFILE!);
ipcMain.handle("benchmark", (_event, data) => {
  console.log("MEASURE " + JSON.stringify(data));
  if (data.stage === "error" || data.stage === "finish") setTimeout(() => app.exit(0), 650);
});
if (!app.requestSingleInstanceLock()""")
    patch(main, '  wireBrowser();\n  await loadShellPath();', '  wireBrowser();')
    patch(main, '  if (store.get().onboarded) notify.askOnce();', '  return;')
    patch(main, 'ipcMain.handle("session", () => session());', 'ipcMain.handle("session", () => ({...session(), onboarded:true, analytics:false}));')
    session = path / 'src/main/session.ts'
    patch(session, 'onboarded: s.onboarded,', 'onboarded: true,')
    patch(session, 'analytics: app.isPackaged && !s.mock,', 'analytics: false,')
    with (path / 'src/preload/index.ts').open('a') as f:
        f.write('\ncontextBridge.exposeInMainWorld("report", data => ipcRenderer.invoke("benchmark", data));\n')
    renderer(path, 'const report = window.report;')
    run(path, 'bun', 'run', 'build')
    run(path, 'bunx', 'electron-builder', '--mac', '--arm64', '--dir', '--publish', 'never',
        '--config.mac.identity=null', '--config.appId=cc.chance.benchmark.electron',
        CSC_IDENTITY_AUTO_DISCOVERY='false')
    app = next((path / 'release').glob('*/*.app'))
    run(path, 'codesign', '--force', '--deep', '--sign', '-', str(app))
    (work / 'electron.app').unlink(missing_ok=True)
    (work / 'electron.app').symlink_to(app)


def tauri(work):
    path = Path(tempfile.mkdtemp(dir=work, prefix='tauri-'))
    for sub in ['src', 'dev', 'src-tauri', 'build']:
        shutil.copytree(ROOT / sub, path / sub, ignore=shutil.ignore_patterns('target', 'gen'))
    for file in ['vite.config.ts', 'tsconfig.web.json', 'tsconfig.node.json', 'package.json', 'bun.lock', '.gitignore']:
        shutil.copy(ROOT / file, path)
    run(path, 'bun', 'install', '--frozen-lockfile')
    renderer(path, 'import { invoke } from "@tauri-apps/api/core"; const report = data => invoke("benchmark", {data});')
    native = path / 'src-tauri/src'
    patch(path / 'src-tauri/tauri.conf.json', 'cc.chance.brokerage.tauri', 'cc.chance.benchmark.tauri')
    main = native / 'main.rs'
    code = main.read_text()
    code = code[:code.index('let mut dir')] + """
    let dir = std::path::PathBuf::from(std::env::var_os("CHANCE_PROFILE").unwrap());
    let store = storage::Storage::test(&dir);
    """ + code[code.index('let host', code.index('let mut dir')):]
    code = code.replace('host.background();', '')
    code = code.replace('tauri::generate_handler![', 'tauri::generate_handler![benchmark,')
    main.write_text(code + """
#[tauri::command]
fn benchmark(data: V, app: AppHandle) {
    println!("MEASURE {}",data);
    if data["stage"]=="error" || data["stage"]=="finish" {
        std::thread::spawn(move || {
            std::thread::sleep(std::time::Duration::from_millis(650));
            app.exit(0);
        });
    }
}
""")
    storage = native / 'storage.rs'
    storage.write_text(re.sub(r'#\[cfg\(test\)\]\s+pub fn test', 'pub fn test', storage.read_text()))
    core = native / 'core.rs'
    core.write_text(re.sub(r'"onboarded":\s*d\["onboarded"\]\s*==\s*true', '"onboarded":true',
                     re.sub(r'"analytics":\s*!cfg!\(debug_assertions\)\s*&&\s*!a.mock', '"analytics":false', core.read_text())))
    assert '"onboarded":true' in core.read_text() and '"analytics":false' in core.read_text()
    run(path, 'bunx', 'tauri', 'build', '--bundles', 'app', CARGO_TARGET_DIR=str(work / 'target'))
    app = next((work / 'target/release/bundle/macos').glob('*.app'))
    (work / 'tauri.app').unlink(missing_ok=True)
    (work / 'tauri.app').symlink_to(app)


if __name__ == '__main__':
    dest = Path(sys.argv[1]).resolve(strict=True)
    for build in sys.argv[2:] or ['electron', 'tauri']:
        {'electron': electron, 'tauri': tauri}[build](dest)
