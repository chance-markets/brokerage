//! Process handling shared by provider streams, ACP and local MCP connectors.
use crate::core::*;
use serde_json::{Value as V, json};
use std::{
    env,
    ffi::OsString,
    path::{Path, PathBuf},
    process::Stdio,
    sync::OnceLock,
    time::Duration,
};
use tokio::{
    io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader, Lines},
    process::{Child, ChildStdin, ChildStdout, Command},
};
static LOGIN_PATH: OnceLock<OsString> = OnceLock::new();
pub fn home() -> PathBuf {
    env::home_dir().unwrap_or_default()
}
pub async fn read_path() {
    if cfg!(windows) {
        return;
    }
    let mut cmd = Command::new(env::var("SHELL").unwrap_or_else(|_| "/bin/sh".into()));
    cmd.args(["-ilc", r#"printf "__PATH__%s__PATH__" "$PATH""#])
        .env("TERM", "dumb")
        .stdin(Stdio::null())
        .kill_on_drop(true);
    if let Ok(Ok(out)) = tokio::time::timeout(Duration::from_secs(5), cmd.output()).await
        && let Some(path) = String::from_utf8_lossy(&out.stdout)
            .split("__PATH__")
            .nth(1)
    {
        let _ = LOGIN_PATH.set(path.into());
    }
}
fn dirs() -> Vec<PathBuf> {
    let mut dirs = vec![];
    for path in [LOGIN_PATH.get().cloned(), env::var_os("PATH")]
        .into_iter()
        .flatten()
    {
        dirs.extend(env::split_paths(&path).filter(|p| p.is_absolute()))
    }
    for p in [
        ".local/bin",
        ".grok/bin",
        ".kimi-code/bin",
        ".opencode/bin",
        ".bun/bin",
        ".claude/local",
        ".npm-global/bin",
        "AppData/Roaming/npm",
    ] {
        dirs.push(home().join(p))
    }
    if !cfg!(windows) {
        dirs.extend(["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin"].map(PathBuf::from))
    }
    dirs
}
pub fn find(name: &str) -> Option<PathBuf> {
    if Path::new(name).is_absolute() {
        return Path::new(name).is_file().then(|| name.into());
    }
    if name.contains(['/', '\\']) {
        return None;
    }
    let mut paths = dirs();
    if name == "codex" {
        paths.extend(
            [
                "/Applications/ChatGPT.app/Contents/Resources/codex-cli/bin",
                "/Applications/Codex.app/Contents/Resources",
            ]
            .map(PathBuf::from),
        )
    }
    for dir in paths {
        let path = dir.join(name);
        if cfg!(windows) {
            for ext in ["exe", "cmd"] {
                let file = path.with_extension(ext);
                if file.is_file() {
                    return Some(file);
                }
            }
        }
        if path.is_file() {
            return Some(path);
        }
    }
    None
}
pub fn command(path: &Path) -> Command {
    let mut cmd = Command::new(path);
    cmd.env_clear();
    for name in [
        "HOME",
        "USER",
        "LOGNAME",
        "SHELL",
        "LANG",
        "LC_ALL",
        "TMPDIR",
        "TMP",
        "TEMP",
        "USERPROFILE",
        "LOCALAPPDATA",
        "APPDATA",
        "SYSTEMROOT",
        "WINDIR",
        "COMSPEC",
        "PATHEXT",
        "PROGRAMFILES",
        "PROGRAMFILES(X86)",
        "XDG_RUNTIME_DIR",
        "DBUS_SESSION_BUS_ADDRESS",
        "DISPLAY",
        "WAYLAND_DISPLAY",
        "SSH_AUTH_SOCK",
    ] {
        if let Some(value) = env::var_os(name) {
            cmd.env(name, value);
        }
    }
    cmd.env("PATH", env::join_paths(dirs()).unwrap_or_default())
        .env("NO_COLOR", "1")
        .stdin(Stdio::null())
        .kill_on_drop(true);
    #[cfg(windows)]
    cmd.creation_flags(0x08000000);
    cmd
}
pub async fn output(cmd: &mut Command, secs: u64) -> Result<std::process::Output> {
    tokio::time::timeout(Duration::from_secs(secs), cmd.output())
        .await
        .map_err(|_| bad("The program didn't answer in time."))?
        .map_err(|_| bad("Couldn't start the program."))
}
pub struct Pipe {
    _child: Child,
    pub input: Option<ChildStdin>,
    pub lines: Lines<BufReader<ChildStdout>>,
    pub seq: u64,
}
impl Pipe {
    pub fn spawn(cmd: &mut Command) -> Result<Self> {
        let mut child = cmd
            .kill_on_drop(true)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|_| bad("Couldn't start the program."))?;
        let input = child.stdin.take();
        let lines = BufReader::new(child.stdout.take().unwrap()).lines();
        Ok(Self {
            _child: child,
            input,
            lines,
            seq: 0,
        })
    }
    pub async fn write(&mut self, mut data: String) -> Result<()> {
        data.push('\n');
        self.input
            .as_mut()
            .unwrap()
            .write_all(data.as_bytes())
            .await
            .map_err(|_| bad("The program stopped."))
    }
    pub async fn send(&mut self, method: &str, params: V) -> Result<u64> {
        self.seq += 1;
        self.write(
            json!({"jsonrpc":"2.0","id":self.seq,"method":method,"params":params}).to_string(),
        )
        .await?;
        Ok(self.seq)
    }
    pub async fn next(&mut self) -> Result {
        loop {
            let Some(line) = self.lines.next_line().await? else {
                return Err(bad("The program stopped."));
            };
            if line.len() > 8 * 1024 * 1024 {
                return Err(bad("Response too long."));
            }
            if let Ok(v) = serde_json::from_str::<V>(&line)
                && v.is_object()
            {
                return Ok(v);
            }
        }
    }
    pub async fn request(&mut self, method: &str, params: V) -> Result {
        let id = self.send(method, params).await?;
        loop {
            let r = self.next().await?;
            if !r["method"].is_null() {
                if !r["id"].is_null() {
                    let reply = if r["method"] == "ping" {
                        json!({"jsonrpc":"2.0","id":r["id"],"result":{}})
                    } else {
                        json!({"jsonrpc":"2.0","id":r["id"],"error":{"code":-32601,"message":"Unavailable"}})
                    };
                    self.write(reply.to_string()).await?;
                }
                continue;
            }
            if r["id"] == id {
                return result(r);
            }
        }
    }
}
pub fn result(mut v: V) -> Result {
    if v.get("error").is_some() {
        return Err(bad("The connected service refused this request."));
    }
    v.get_mut("result")
        .map(V::take)
        .ok_or_else(|| bad("Unexpected response from the connected service."))
}
pub async fn drain(mut stream: impl tokio::io::AsyncRead + Unpin) -> String {
    let mut bytes = Vec::new();
    let mut buf = [0; 2048];
    while let Ok(n) = stream.read(&mut buf).await {
        if n == 0 {
            break;
        }
        bytes.extend_from_slice(&buf[..n]);
        if bytes.len() > 8192 {
            bytes.drain(..bytes.len() - 4096);
        }
    }
    String::from_utf8_lossy(&bytes).into_owned()
}
