# Synthetic performance baseline

The repository includes a manual diagnostic benchmark. It is not a CI gate, optimization proof, or user-facing performance guarantee. Its purpose is to broaden measurements enough to identify candidates for a repeatable, same-machine investigation before changing implementation.

## Run it

From the repository root:

```sh
npm run benchmark
```

The benchmark creates disposable sites under the OS temporary directory and removes them after completion. Options:

```sh
npm run benchmark -- --routes 2500 --assets 500 --requests 300 --iterations 7 --warmups 2 --lookups 10000
```

| Option | Default | Meaning |
| --- | ---: | --- |
| `--routes` | 1,000 | Number of routes, including `/` |
| `--assets` | 200 | Number of public files, including CSS |
| `--requests` | 200 | Sequential HTTP requests per server scenario |
| `--iterations` | 3 | Measured discovery/check/build iterations |
| `--warmups` | 1 | Unreported warm-up operation before each repeated measurement |
| `--lookups` | 2,000 | Route resolutions per sample for last-route and missing-route cases |

Unknown options, missing values, non-integers, and values below the documented minimum fail immediately.

## Workloads and reported measurements

Each generated route tree is run in three scenarios:

1. Root-mounted site with shared layout.
2. Non-root `/benchmark/` site with shared layout, exercising HTML/CSS base-path rewriting.
3. Root-mounted site without a layout.

The JSON output records runtime/CPU/workload metadata; repeated discovery, `check`, and build distributions; direct `resolveRoute` cost for the lexically last route and a missing route; sequential dev-server request latency; and memory snapshots plus a sampled peak. HTTP requests rotate through home, first nested route, last route, CSS, and missing route; response bodies are consumed and statuses checked. Peak memory is sampled every 20 ms, so brief spikes between samples may be missed. Request latency includes Node fetch/HTTP and body consumption, not just route resolution.

The harness reports min/median/p95/max. Percentiles with only three measured iterations are weak estimates (p95 is effectively the maximum); raise `--iterations` for comparisons. One warm-up is also not a substitute for a controlled long-running benchmark. Scenario order, JIT state, filesystem cache, garbage collection, host load, and temporary storage can affect results. Compare identical environments and options, repeat runs, and report distributions rather than selecting a single best number.

## Recorded exploratory run

A full default run in the Arena sandbox used Node.js 22.22.3 on Linux 6.1.158+, x64, an Intel Xeon processor reported at 2.60 GHz, and 2 logical CPUs. Each scenario had 1,000 routes, 200 public assets (1,202 source files with layout and 404; 1,201 without layout), 1 warm-up, 3 measured discovery/check/build iterations, 2,000 lookups per sample, and 200 sequential HTTP requests.

| Scenario | Discovery median (ms) | Check median (ms) | Build median (ms) | Last route lookup median (µs/op) | Missing lookup median (µs/op) | Dev request median / p95 (ms) | Sampled peak RSS (MiB) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Root + layout | 61.80 | 557.40 | 1,387.58 | 13.53 | 5.70 | 1.28 / 3.59 | 121.9 |
| Non-root + layout/CSS rewrite | 61.30 | 594.58 | 1,414.40 | 11.97 | 6.36 | 1.24 / 1.89 | 124.8 |
| Root, no layout | 57.60 | 295.29 | 1,162.19 | 10.88 | 5.70 | 0.90 / 1.91 | 129.5 |

This is a first expanded baseline, not a performance conclusion. The apparent difference between layout and no-layout check/build workloads is consistent with additional composition work but is not an isolated causal measurement. Route lookup microbenchmarks are especially sensitive to JIT and sample size. The sampled memory values include process-wide retained runtime state and can be influenced by preceding scenarios; they are not per-request allocation or a precise peak.

## Output-collision index experiment

A V8 CPU profile on a synthetic 5,000-route, no-layout project (5,002 output paths including the reserved endpoint and generated 404) identified the collision checker’s per-output `add` scan as a major self-time contributor: about 188 ms of sampled CPU in the pre-change profile. The checker then scanned every previous output to find descendants, resulting in quadratic work for ordinary non-colliding paths.

The implementation now records the first output below each case-folded parent prefix. Duplicate and ancestor checks remain direct map lookups, while the reverse descendant check is a prefix lookup. This trades memory proportional to unique output-directory prefixes for expected work proportional to total path segments rather than the square of output count. On the same 5,002 synthetic output strings, a direct microbenchmark replayed the prior scan and the indexed implementation, with two warm-ups and seven measured runs each:

| Algorithm | Median for all 5,002 paths | Range |
| --- | ---: | ---: |
| Prior full-map descendant scan | 97.19 ms | 92.32–132.82 ms |
| Indexed descendant-prefix lookup | 6.29 ms | 5.92–9.51 ms |

That is a 93.5% lower median for this isolated collision check. It excludes filesystem discovery, HTML parsing, asset handling, and output generation; do not translate it into an end-to-end check/build speedup. The post-change CPU profile sampled about 13 ms in `add`, down from about 188 ms in the prior profile. Both are single profiler captures and profiler sampling is noisy. Correctness coverage asserts exact duplicate collisions, case-insensitive duplicate/parent collisions, file-versus-directory behavior, reserved endpoint conflicts, and collision-free multi-thousand-route checks. Continue to compare end-to-end workloads and preserve case-folding semantics before considering further changes.

## HTML multi-replacement assembly experiment

HTML URL rewriting previously applied each source replacement by slicing and concatenating the entire current output string. With many URL attributes, repeated full-string copies scaled superlinearly. Output assembly now sorts source ranges in ascending order and joins untouched spans with replacement values once; overlapping/invalid source ranges fail conservatively with a classified HTML error.

A direct `rewriteHtmlUrls` microbenchmark generated otherwise-identical HTML documents containing only independent `<img src>` replacements. Each size was measured five times without a separate warm-up; medians are reported. This compares the old and new assembly on the same Node.js 22.22.3 Linux sandbox and same source generator, but excludes filesystem/build costs and is sensitive to runtime/JIT state.

| URL attributes | Source bytes/chars | Previous median (ms) | Joined-output median (ms) | Median reduction |
| ---: | ---: | ---: | ---: | ---: |
| 1,000 | 33,960 | 22.0 | 17.9 | 18.6% |
| 5,000 | 173,960 | 609.0 | 26.0 | 95.7% |
| 10,000 | 348,960 | 2,030.4 | 53.5 | 97.4% |

These synthetic results support the specific string-assembly change only; parsing remains proportional to document size, and this does not establish general build speedups. The regression suite includes 5,000 distinct URL attributes and verifies exact preservation of all untouched bytes.

## Repeatability follow-up

Two further independent runs used the same Linux sandbox and workload with 7 measured iterations, 2 warm-ups, 5,000 lookups per sample, and 200 sequential requests. The table lists each run's median timings; request figures are median/p95 across the request sample.

| Scenario | Check A / B (ms) | Build A / B (ms) | Last lookup A / B (µs/op) | Missing lookup A / B (µs/op) | HTTP median/p95 A / B (ms) |
| --- | ---: | ---: | ---: | ---: | ---: |
| Root + layout | 532.02 / 528.19 | 1,357.71 / 1,540.22 | 11.26 / 11.63 | 5.58 / 5.83 | 1.22/3.16 · 1.17/2.94 |
| Non-root + layout/CSS rewrite | 591.58 / 542.54 | 1,510.98 / 1,358.84 | 12.42 / 12.41 | 6.50 / 7.06 | 1.13/1.99 · 1.14/1.74 |
| Root, no layout | 292.37 / 285.85 | 1,361.55 / 1,244.79 | 12.14 / 11.89 | 6.01 / 5.73 | 0.88/1.50 · 0.86/1.55 |

Discovery medians were relatively close between runs (roughly 54–66 ms depending on scenario). Check and lookup medians were also broadly similar, while build times varied more, including a high tail in one no-layout run. This suggests build timing needs more isolated repetitions and workload controls before drawing conclusions. The two runs are not fully independent machine states: they share one process environment per invocation but used separate synthetic trees and separate Node processes.

The lower no-layout check median is consistent with less HTML composition, but the broad benchmark does not isolate causality or prove a user-facing bottleneck. Route lookup remains a small synthetic in-process operation; HTTP timings are dominated by additional runtime/client effects. The separate collision-index experiment is evidence of an isolated algorithm improvement, not an end-to-end performance claim. Before proposing another hot-path change, repeat on a larger route/asset workload and profile the owning operation. Do not introduce route indexes, caches, parallelism, or complexity until a repeatable before/after comparison establishes benefit without changing correctness.
