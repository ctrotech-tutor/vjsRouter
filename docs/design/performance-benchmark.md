# Synthetic performance baseline

The repository includes a manual benchmark harness for a reproducible, medium-sized static site. It measures validation/check time, build time, sequential development-server request latency, and process memory snapshots. The harness creates its site under the system temporary directory and removes it when finished.

This is a debugging and comparison baseline, not a CI gate, user-facing performance guarantee, or proof that every site will scale similarly. Run comparisons on the same machine, Node version, and workload; do not optimize from a single noisy result.

## Run the benchmark

From the repository root:

```sh
npm run benchmark
```

Defaults: 1,000 routes, 200 public assets, 200 development requests, and three `check`/`build` iterations. To use a smaller or larger workload:

```sh
npm run benchmark -- --routes 2500 --assets 500 --requests 300 --iterations 5
```

The output is JSON containing the Node version, operating system, architecture, CPU, workload and source-file counts, min/median/p95/max durations, and RSS/heap snapshots. Request timings alternate among the home page, a nested page, a CSS asset, and a missing URL; each request is made sequentially and its response body is consumed. Memory figures are snapshots, not a sampled peak-memory measurement.

The synthetic site uses one shared layout, full HTML documents, nested routes, a not-found page, and static assets. It does not model every application, filesystem, host, network, or watcher behavior. The dev server is started with an already discovered manifest; filesystem notification performance is not measured.

## Recorded run

One baseline run in the Arena sandbox used Node.js 22.22.3 on Linux x64, an Intel Xeon processor reported at 2.60 GHz, and 2 logical CPUs. The workload had 1,000 routes, 200 public assets (1,202 source files including the layout and custom 404), 3 check/build iterations, and 200 sequential development requests.

| Measurement | Result |
| --- | ---: |
| `check` duration, median (range) | 566.83 ms (559.02–730.97 ms) |
| `build` duration, median (range) | 883.67 ms (869.27–909.30 ms) |
| Development request latency, median / p95 / max | 1.13 / 2.46 / 18.05 ms |
| RSS / heap after site generation | 68.0 / 10.0 MiB |
| RSS / heap after checks and builds | 87.7 / 14.1 MiB |
| RSS / heap after dev requests | 94.1 / 18.9 MiB |

This records one environment's output to make later measurements comparable. It is not a threshold and does not imply the tool is “fast”; repeat the benchmark before making performance decisions, and include the workload and machine with any comparison.
