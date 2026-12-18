# Four-tab queue benchmark

A paired test of [`runTabJobs`](../../packages/extension/src/agent/parallel/queue.ts) with four independent, already-open Chromium tabs. Each tab loads a synthetic report over loopback HTTP. The runner imports the queue directly from this checkout and drives real page DOMs via Playwright. No browser extension is installed.

## Recorded results

| Concurrency | Batches | Batch p50 (ms) | Batch p95 (ms) | Median paired speedup |
| ----------: | ------: | -------------: | -------------: | --------------------: |
|           1 |      20 |         333.03 |         375.96 |                 1.00x |
|           2 |      20 |         182.45 |         205.73 |                 1.85x |
|           3 |      20 |         155.53 |         180.84 |                 2.19x |
|           4 |      20 |         108.78 |         118.87 |                 3.14x |

All 320 records passed identity and content checks. At concurrency four, completion order differed from input order in all 20 batches. Returned records always followed input order.

The benchmark measures how much independent waits can overlap. It excludes opening tabs, extension messaging and permissions, language models, production websites, browser background throttling under ordinary user settings and work that requires a focused tab. It cannot establish user-facing speedup. Shared server limits, local CPU work or a sequential dependency chain can materially change the result.

## Reproduce

The recorded run used Linux, Node 24.22.1, Playwright 1.62.1 and headless Chromium 155.0.8059.79. From the repository root, use Node 24 to verify the reported statistics and the SHA-256 hash of the measured queue source. The verifier only uses standard Node modules.

```sh
cd scripts/bench-tabs
QUEUE=../../packages/extension/src/agent/parallel/queue.ts
node verify.mjs results.json "$QUEUE"
```

To rerun the benchmark from this folder, set `CHROMIUM_PATH` to your Chromium executable and make Playwright available to Node. If Playwright is missing, install it in a temporary directory to keep project dependencies unchanged.

```sh
if ! node -e "require.resolve('playwright')" 2>/dev/null; then
    BENCH_DEPS=$(mktemp -d)
    npm install --prefix "$BENCH_DEPS" --no-save --package-lock=false playwright@1.62.1
    export NODE_PATH="$BENCH_DEPS/node_modules"
fi
CHROMIUM_PATH=/usr/bin/chromium node benchmark.mjs
node verify.mjs rerun.json "$QUEUE"
```

## Method

- One fresh browser context holds four tabs throughout. Fixture IDs 17, 61, 42 and 88 identify the pages. These are synthetic keys, independent of Chrome extension tab IDs.
- Each job sets a batch number, clicks a button in the DOM, waits for a MutationObserver to see the response state and reads the output element. A page checks its URL path, title and DOM identifier before the click and after the update. The server disables caching.
- Each concurrency setting runs one excluded warm-up. Every measured round uses the same four inputs and the same server delay vector for all four settings. Seed 20261218 generates delays from 45 to 115 ms inclusive and shuffles setting order within the round.
- The timer starts immediately before calling the queue and stops once all four jobs settle. The runtime asserts exactly one HTTP request per tab, the configured peak job count, ordered expected values and cross-setting equality. Exceptions fail the run. No failed batches are dropped.
- `results.json` stores the source hash, delays, completion order, ordered records and elapsed times. The verifier recomputes the summary using p50 as the midpoint of ordered samples 10 and 11 and p95 as sample 19 of 20. Paired speedup is the median of the 20 within-round ratios of serial to concurrent batch time. With 20 samples the tail estimate is approximate.
