# TinyASR Web Worker test results

**English** · [Русский](README.ru.md)

[Queue comparison](index.html#all) · [Long runs](index.html#full) · [Short traces](index.html#trace) · [Threshold checks](index.html#realtime) · [Memory](index.html#buffer) · [Browser](index.html#browser) · [Silence](index.html#silence)

Open `index.html` locally. Toggle individual series or select a table entry to inspect a run. Use ← and → to move the cursor on line charts. Dates are in UTC. Bar charts show measured values for reports without time series.

## Can the worker keep up?

December 28, 2026 · Intel Core i5-4590 · 16 GiB · Edge 159.0.4402.78 · 1.0.0-f0ef66ecbd21 · low_cpu=0.

**Neither 15-minute run showed sustained queue growth.** Each run processed all 22,500 blocks, totaling 14,400,000 samples.

| Metric | [With pauses](index.html#6e132751fb65d1ae) | [No added pauses](index.html#a3a04cba52bf8047) |
|---|---:|---:|
| Mean queue in first 5 min, s | 0.969 | 1.260 |
| Next 5 min, s | 1.231 | 1.063 |
| Last 5 min, s | 0.930 | 0.893 |
| Overall mean, s | 1.043 | 1.072 |
| Queue median / P95, s | 0.52 / 3.68 | 0.84 / 2.88 |
| Peak, s | 7.12 | 5.60 |
| Time above 2 s | 179.431 s | 162.934 s |
| Time above 5 s | 9.653 s | 0.696 s |
| Longest stretch above 2 s | 19.929 s | 5.462 s |
| Time with an empty queue | 218.888 s | 86.194 s |
| Mean TinyASR call, ms | 27.93 | 35.109 |
| Word confirmation median / P95, s | 6.89 / 10.42 | 6.43 / 9.70 |
| Peak WASM memory, MiB | 123.81 | 89.88 |
| Time from input stop to shutdown, s | 0.440 | 1.021 |

**With pauses.** The 90.12-second Google FLEURS cycle included 2 and 0.4 seconds of silence between clips, followed by 12 seconds of silence and 3 seconds of quiet noise at the end. The queue peaked at 382.56 seconds and emptied 11.98 seconds later. It returned to zero 57 times after exceeding the threshold.

**No added pauses.** The three files played back to back in the same order, retaining natural pauses. The queue emptied in each of the 24 complete 36.36-second cycles. It returned to zero 70 times after exceeding the threshold. The last partial cycle ended with 1.64 seconds of queued audio. The last response arrived 591 ms later. The queue spent less time empty despite a lower peak.

## Reading the measurements

A virtual source supplies 640 mono samples at 16 kHz every 40 ms according to the browser clock. The next block is sent after the previous response. The queue measures the duration of all available audio awaiting a response, including the block in flight. Queue means and percentiles are time-weighted. P95 is the value at or below which the queue spent 95% of the time.

Each point on the queue chart summarizes the second starting at that point. Block latency and engine call charts show the maximum for blocks due in that second.

Word confirmation delay runs from the model's word-end timestamp to delivery of the final text, including time spent waiting for context. Word counts do not measure recognition accuracy. WASM memory measures allocated linear memory, only part of the browser's footprint.

## Short tests and diagnostics

- [Four threshold checks](index.html#realtime) stopped after processing 7.92–8.04 seconds of audio. Build f0ef66ecbd21 peaked at 2.08 seconds with low_cpu=0 and 2.32 seconds with low_cpu=1. These runs ended too early to measure recovery.
- [Four 18-second traces](index.html#trace) contain 450 blocks each. Peaks were 4.12 seconds for stock, 3.20 for timed, 3.96 for timed with low_cpu=1 and 4.00 for repeat. Profiling settings differed. Each point represents a block response plotted against its position in the recording.
- [Three memory diagnostics](index.html#buffer) include one early run without a retained-audio counter. After 400 seconds of silence the instrumented original retained 400 seconds of audio and the patched version retained 30 seconds. Linear memory reached 129.94 and 89.88 MiB respectively.
- [All seven browser runs](index.html#browser) passed. They covered resource loading, repeated sessions and expected words. [Two accelerated silence tests](index.html#silence) processed 360 and 407.92 seconds of audio. The second recognized 17 words after 400 seconds of silence. Accelerated input with response waits cannot measure lag against a live source.

## Adding runs

After saving a result, `tests/browser.mjs` updates the journal in checkouts containing `docs/reports`. The chart series and summaries live in `data.js`, so viewing the journal requires neither a server nor the raw logs.

To import results from another harness, run `node docs/reports/update.mjs` from the project root. Optionally pass a directory or JSON file. By default the importer scans `reports/` recursively and preserves existing entries. Reimporting the same build, mode and start time updates that entry. Undated diagnostics use a hash of the data.

For detailed charts, save each run in a separate directory containing `run.json`, `summary.json`, `seconds.csv`, `blocks.csv` and `words.csv` in the long-run format. The importer supports 40 ms blocks and uses the directory name as the series label. Import after generating the CSV files. Standard harness JSON without a time series contributes available summary metrics. Keep the raw logs separately.
