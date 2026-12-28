# Developing Speech Worker

**English** · [Русский](DEVELOPMENT.ru.md)

[Quick start](../README.md) · [Protocol](PROTOCOL.md) · [Test results](reports/README.md)

Run all commands from the project root.

## Build

Install the Node.js version in `.node-version` (26.13.1 with npm 11.20.0), Git, curl and rustup. Use Rust 1.94.0 and the `wasm32-unknown-unknown` target specified in `rust-toolchain.toml`.

```sh
npm run release
```

This runs `npm ci`, checks types, runs tests and produces `dist/<build>/`, two ZIP files and their individual `.sha256` files. Find the build identifier in `dist/current`. With dependencies installed, use `npm run build` to rebuild. Run `npm test` and `npm run typecheck` independently after `npm ci`.

A Git checkout fetches only the [TinyASR files](https://github.com/dkaraush/tinyasr/tree/39021c5372df3d311c9968583c60331e03ab097b) listed in `upstream.json` and verifies their Git object IDs. The source archive includes `vendor/tinyasr`, so it needs no engine download. You still need npm access or a populated local cache. Cargo uses `Cargo.lock` with `--offline` and `--locked`. Keep the temporary contents of `.work/` private.

The build uses one WASM32 SIMD128 module, engine API 10, Russian (`ru`), `beam=1`, `low_cpu=0` and voice activity detection. WASM threads, SharedArrayBuffer, language hints, file mode and paragraphs are disabled. Initialization has a 120-second deadline. Synchronous WASM calls occupy the worker thread until they return, so the worker checks the deadline again before sending `ready`.

## Diagnosing long pauses

In the original revision, `Session.aud` keeps accumulating PCM during silence. After 400 seconds of zeros, the diagnostic counter reported 6,400,000 samples.

The build applies the [silence patch](../patches/silence.patch) to a working copy only. After 40 seconds of silence, if there are no open words, pending recomputations or active speech, it drops old audio and frame flags while retaining 30 seconds of context. Session timestamps remain absolute. The same test retained 480,000 samples. Both versions recognized 17 words after the pause. The first word started at 400.8 seconds.

After building, run these comparisons in order.

```sh
node scripts/diagnose.mjs
node scripts/diagnose.mjs --patched
```

The counter exists only in a diagnostic build. An increase in WASM capacity after a peak does not establish a leak. Compare retained data across equivalent cycles. Avoid resetting the session to control memory usage.

## Browser tests

Use ZIP-capable tar (bsdtar on Windows) or unzip on Linux, plus Chromium or Edge. Set `BROWSER_PATH` or install Chromium with `node node_modules/playwright-core/cli.js install chromium`. Windows defaults to the installed Edge browser.

For HTTPS, create a temporary self-signed certificate in `.work/` as in CI. The harness binds only to `127.0.0.1`. Without a certificate it checks the second compression mode over HTTP, leaving the HTTPS release requirement unmet.

```sh
npm run browser
npm run profile
npm run silence
npm run soak
npm run check:release
```

- **browser** extracts the verified archive into a temporary directory, serves it under a nested path and tests failure handling, raw gzip files and transparent decompression. After `ready`, it disables networking, repeats recognition on [FLEURS](../tests/fixtures/README.md) and runs 100 short sessions.
- **profile** measures engine call times, session creation and cleanup counts, and linear memory size. Only this mode injects instrumentation through the test server. The public protocol stays unchanged.
- **silence** feeds 400 seconds of silence at accelerated speed and checks for expected words after the pause. For profiling, run `node tests/browser.mjs --silence --profile`.
- **soak** targets 7,200 seconds. Use `node tests/browser.mjs --soak --profile` to investigate latency. You can shorten development runs with `SECONDS_TO_TEST`. Release checks require the full duration. The source cycles through speech, pauses and noise on a monotonic clock. The queue includes every block due, including the block being processed. The test stops with an error above 32,000 queued samples. Missing samples are never replaced with silence.

JSON files in `reports/` record the environment, archive hash, queue, initialization and shutdown times, block latency from arrival and dispatch, word confirmation delay from word end, worker JS heap via DevTools and profiling metrics. Times use milliseconds and memory sizes use bytes. Aggregates exclude speech and transcripts. Repeating the same mode for a build updates its raw report. The [test journal](reports/README.md) preserves imported runs.

## Comparing low_cpu modes

Build the experimental variant with a fixed `low_cpu=1`. It has its own build identifier in `dist/experiments/` and leaves `dist/current` unchanged. Run the tests sequentially on an idle machine.

```sh
node scripts/build.mjs --low-cpu
node tests/browser.mjs --low-cpu
node tests/browser.mjs --soak --low-cpu
```

Both modes use the same WASM module, recording and queue threshold. The public API does not expose `low_cpu`. Release checks and CI artifacts exclude the experimental version.

## Release criteria

Run P01–P13, browser tests and a two-hour session on a laptop comparable to a quad-core eighth-generation Core i5 with 8 GB of RAM and integrated graphics. Expect 115,200,000 samples with no loss. Compare memory across equivalent intervals, verify ZIP integrity and rebuild from the source archive in an empty directory.

`npm run check:release` matches reports to a specific archive. Check hardware, memory trends and source availability separately. CI prepares a candidate without publishing it.

Publish the verified package under tag `v<build>`. Keep both ZIPs, their SHA-256 files and reports together. Verify anonymous access and retest the downloaded package. The path in `SOURCE` points from the build directory to the adjacent `tinyasr-streaming-worker-<build>-source.zip`. Checksums alone cannot authenticate the publisher. Keep published builds immutable. To roll back, switch the URL to the previous build.
