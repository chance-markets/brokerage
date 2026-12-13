"""Run arm64 apps in separate disposable profiles. Captures only aggregate counters."""
import argparse
import json
import math
import os
import pathlib
import platform
import plistlib
import selectors
import statistics
import subprocess
import tempfile
import time

Path = pathlib.Path
MIB = 1024 ** 2


def processes():
    rows = subprocess.check_output(['ps', '-axo', 'pid=,ppid=,rss=,time=,comm='], text=True)
    table = {}
    for line in rows.splitlines():
        fields = line.split(None, 4)
        if len(fields) != 5:
            continue
        pid, parent, rss, cpu, name = fields
        seconds = sum(float(n) * 60 ** i for i, n in enumerate(reversed(cpu.split(':'))))
        table[int(pid)] = (int(parent), int(rss), seconds, Path(name).name)
    return table


def snapshot(pid, existing, webkit):
    data = processes()
    members = {pid}
    if webkit:
        members.update(p for p, row in data.items() if p not in existing and row[3].startswith('com.apple.WebKit.'))
    while True:
        count = len(members)
        members.update(p for p, row in data.items() if row[0] in members)
        if count == len(members):
            break
    active = [data[p] for p in members if p in data]
    return {
        'processes': len(active),
        'rssMiB': round(sum(row[1] for row in active) / 1024, 2),
        'cpuMs': round(sum(row[2] for row in active) * 1000),
        'webKit': sorted(row[3].split('.')[-1] for row in active if row[3].startswith('com.apple.WebKit.')),
    }


def executable(app):
    info = plistlib.loads((app / 'Contents/Info.plist').read_bytes())
    return app / 'Contents/MacOS' / info['CFBundleExecutable']


def run(app, webkit):
    with tempfile.TemporaryDirectory() as profile:
        command = executable(app)
        env = {**os.environ, 'CHANCE_PROFILE': profile}
        before = processes()
        start = time.monotonic()
        result = {}
        with subprocess.Popen([command], stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                              env=env, bufsize=0) as p, selectors.DefaultSelector() as selector:
            selector.register(p.stdout, selectors.EVENT_READ)
            try:
                lines = []
                while selector.select(timeout=15):
                    line = p.stdout.readline()
                    stamp = time.monotonic()
                    if not line:
                        break
                    if not line.startswith(b'MEASURE '):
                        lines.append(line.decode(errors='replace')[:240])
                        continue
                    event = json.loads(line[8:])
                    stage = event.pop('stage')
                    if stage == 'error':
                        raise RuntimeError(event)
                    result[stage] = {'ms': round((stamp - start) * 1000, 2), **event}
                    if stage != 'paint':
                        result[stage].update(snapshot(p.pid, before, webkit))
                    if stage == 'finish':
                        if result[stage]['cpuMs'] < result['busy']['cpuMs'] or result[stage]['processes'] < 3:
                            raise RuntimeError('Lost processes before the final CPU sample')
                        if webkit and any('WebContent' not in result[k]['webKit'] for k in ['idle', 'busy', 'finish']):
                            raise RuntimeError('Could not measure the webview')
                        if result['paint']['visible'] != 'visible':
                            raise RuntimeError('Hidden window')
                        p.wait(timeout=5)
                        if p.returncode:
                            raise RuntimeError(f'Exit {p.returncode}')
                        return result
                raise RuntimeError((p.poll(), list(result), lines[-12:]))
            finally:
                if p.poll() is None:
                    p.terminate()
                    try:
                        p.wait(timeout=2)
                    except subprocess.TimeoutExpired:
                        p.kill()


def percentile(samples, value):
    return sorted(samples)[math.ceil(len(samples) * value) - 1]


def summary(item):
    elapsed = item['finish']
    metrics = {
        'launchMs': item['paint']['ms'],
        'idleMiB': item['busy']['rssMiB'],
        'idleCpuMs': item['busy']['cpuMs'] - item['idle']['cpuMs'],
        'workCpuMs': elapsed['cpuMs'] - item['busy']['cpuMs'],
        'longFrames': sum(t > 50 for t in elapsed['gaps']),
        'frames': len(elapsed['gaps']),
        'maxFrameMs': max(elapsed['gaps']),
        'sessionBatchMs': sum(elapsed['session']),
        'teamBatchMs': sum(elapsed['localTeam']),
        'connectorsMs': statistics.median(elapsed['navTime'][::2]),
        'deskMs': statistics.median(elapsed['navTime'][1::2]),
    }
    for field in ['navTime', 'gaps', 'timers', 'session', 'localTeam']:
        for q in [50, 95]:
            metrics[f'{field}P{q}Ms'] = percentile(elapsed[field], q / 100)
    return {k: round(v, 3) for k, v in metrics.items()}


def measure(args):
    targets = {n: (args.work / (n + '.app')).resolve(strict=True) for n in args.apps}
    data = {'system': platform.mac_ver()[0], 'cpu': subprocess.check_output(['sysctl', '-n', 'machdep.cpu.brand_string'], text=True).strip(),
            'arch': platform.machine(), 'bundleMiB': {}, 'runs': [], 'medians': {}}
    for name, app in targets.items():
        data['bundleMiB'][name] = round(sum(f.stat().st_size for f in app.rglob('*') if f.is_file() and not f.is_symlink()) / MIB, 2)
    for i in range(-1 if args.warmup else 0, args.count):
        for name in (list(reversed(targets)) if i % 2 else targets):
            result = run(targets[name], name == 'tauri')
            print(i, name, summary(result), result['busy']['webKit'], flush=True)
            if i >= 0:
                data['runs'].append({'app': name, 'pair': i, **result})
                args.output.write_text(json.dumps(data, separators=(',', ':')) + '\n')
            time.sleep(.8)
    summarize(data)
    print(json.dumps(data['medians'], indent=2))
    args.output.write_text(json.dumps(data, separators=(',', ':')) + '\n')


def summarize(data):
    for name in data['bundleMiB']:
        rows = [summary(r) for r in data['runs'] if r['app'] == name]
        data['medians'][name] = {k: round(statistics.median(r[k] for r in rows), 3) for k in rows[0]}


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('work', type=Path)
    parser.add_argument('output', type=Path)
    parser.add_argument('--apps', nargs='+', default=['electron', 'tauri'])
    parser.add_argument('--count', type=int, default=7)
    parser.add_argument('--warmup', action='store_true')
    measure(parser.parse_args())
