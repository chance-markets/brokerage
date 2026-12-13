# Comparing Electron with Tauri 2 on Apple silicon

The [raw measurements](results-macos-arm64.json) include every recorded launch, each request time,
the frame gaps and timer delays. Lower values are better for durations and resource use.

## Results on an Apple M2 Max running macOS 26.3

Tauri cut the arm64 bundle by 92.1% and estimated idle RSS by 48.4%. It took 290 ms
longer to show the guest desk. The two apps used about the same CPU time over the full workload.

| Metric | Electron 45.6 | Tauri 2 |
| --- | ---: | ---: |
| App bundle | 281.24 MiB | 22.35 MiB |
| Idle RSS, four processes | 509.08 MiB | 262.78 MiB |
| Launch to desk | 459.30 ms | 749.31 ms |
| Launch range | 457–475 ms | 742–753 ms |
| Open Connectors | 416.3 ms | 443.0 ms |
| Return to Chief | 41.3 ms | 59.0 ms |
| Navigation p95 | 425.4 ms | 444.0 ms |
| Frame gap p50 | 8.3 ms | 17 ms |
| Frame gap p95 | 10 ms | 19 ms |
| Largest frame gap across all runs | 18.2 ms | 28 ms |
| Gaps over 50 ms across all runs | 0 of 4,701 | 0 of 2,592 |
| Timer lateness p95 | 1.4 ms | 5 ms |
| 160 session reads | 19.6 ms | 56 ms |
| 160 local team reads | 22.6 ms | 52 ms |
| CPU time during 1.2 s idle | 30 ms | 80 ms |
| CPU time during workload | 2,000 ms | 2,010 ms |

Electron delivered about 120 animation callbacks per second on this display. WebKit delivered
about 60. That explains some of the difference in a test that waits two frames for every page.
The data supports using Tauri to reduce download and memory costs. A switch for better
responsiveness would need more work on launch, UI cadence and cross-process calls. The workload
uses local fixtures, so it cannot establish a speedup for live trading or agent research.

## How to reproduce

Run from the root of the desktop checkout with its normal build dependencies, Python 3 and the
original Electron commit available locally. Leave the screen on, keep the test windows unobscured
and close other WebKit apps. Each run opens a window and exits automatically.

```bash
work=$(mktemp -d)
python3 bench/prepare.py "$work"
python3 bench/compare.py "$work" "$work/results.json" --warmup --count 7
```

The build script exports Electron commit `d63c4b7` with Git and copies this branch's Tauri sources.
It installs each lockfile and injects [the same workload](workload.ts) only in those disposable
copies. The temporary directory contains instrumented apps and a Cargo build cache. Delete that
directory when the experiment is over. Never distribute either instrumented app.

Both are optimized, packaged arm64 builds. Electron uses its own bundled Chromium and V8. Tauri
uses the system WebKit and JavaScriptCore. The renderer is the project's existing React app.
The two builds retain their respective Vite pipelines. A fresh profile is assigned to each native
host. WebKit can reuse OS-managed caches across launches of the benchmark bundle identifier.

## What was measured

One warm-up per app precedes seven recorded pairs. The order alternates per pair. Results are
medians across those seven runs. For percentile metrics the script computes the nearest rank within
each run before taking the median.

- **Launch** starts just before process creation. It ends when the runner receives the renderer's
  signal after the agent desk exists and two animation frames have elapsed. This includes native
  startup, asset loading, the initial session request and UI work. It excludes installation, OS
  first-open checks, keychain access, login-shell discovery, background jobs and onboarding.
- **Navigation** alternates between the real Connectors page and Chief's desk eight times each.
  Each step waits for the destination element and two frames, then pauses for 140 ms. The
  connectors grid waits for its loading skeleton to clear. These timings include transitions and
  app data loading. A long transition can occur while frames continue to arrive smoothly.
- **Responsiveness** uses animation frame gaps during navigation, counts gaps strictly over 50 ms
  and measures lateness of a 20 ms interval. The browser engines selected different refresh rates.
  An animation callback is an approximation of display cadence and cannot measure physical input
  or display latency.
- **Bridge cost** measures 160 sequential session lookups and 160 guest team reads. Compare the
  batch totals. The webviews have different timer resolution and single calls can round to zero.
- **Memory** sums RSS just after a 1.2 second idle interval. The runner includes child processes and
  newly started WebKit GPU, networking and content helpers, which macOS launches outside the app's
  process tree. Shared pages can be counted more than once. Unrelated new WebKit processes could
  affect the estimate. The figure excludes any optional agent research browser or provider CLI.
- **CPU time** sums process CPU counter changes over the idle interval and over the bridge and
  navigation workload. The macOS counters have 10 ms resolution. These are CPU durations across
  processes. They do not measure energy or the elapsed time a user waits.
- **Bundle size** sums regular files, excluding symlinks, in each instrumented app. WebKit ships
  with macOS and contributes no bytes to the Tauri bundle. The uninstrumented build differs slightly.

The benchmark uses a guest team and synthetic local interactions. It disables analytics, external
renderer requests, provider discovery at startup and background workers. The Rust host uses a
temporary test key. No real device, paid AI, trade, market feed or update is involved. These
numbers do not establish latency under live market load or behavior on Windows and Linux.
