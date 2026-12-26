<div align="center">

# TinyASR Web Worker

**English** · [Русский](README.ru.md)

**Streaming Russian speech recognition in the browser**

![Web Worker · WebAssembly SIMD · TinyASR](docs/badges.svg)

[🚀 Quick start](#quick-start) · [API v1](docs/PROTOCOL.md) · [Performance](#performance) · [Development](docs/DEVELOPMENT.md) · [⚖️ GPL-3.0-or-later](LICENSE)

</div>

TinyASR Web Worker transcribes Russian speech **on the user’s device**. It processes audio as it arrives, so your app can display text while someone is still speaking. Once the model loads, recognition works offline. The worker never sends audio to a server.

The library is designed for continuous audio streams in desktop browsers, with a target session length of 2–6 hours. Speech recognition runs on a separate thread.

## Use cases

- **Live captions for talks and broadcasts.** Show a draft as the speaker talks and update it as the worker confirms words.
- **Meeting notes and interviews.** Save confirmed words with timestamps so readers can click a phrase to jump to that point in the recording.
- **Offline dictation.** Once the model loads, users can keep dictating even if they lose their connection.

## Quick start

1. Extract `tinyasr-web-worker-<build>.zip`. Copy the entire build directory into your site’s public folder and name it `speech`. If you’re working from source, [build the archive](docs/DEVELOPMENT.md#build) first.
2. Place [example.html](docs/example.html) and [recognize.js](docs/recognize.js) alongside the `speech` folder.
3. Open `example.html` over HTTPS or on `localhost` and select a mono WAV file, such as this [FLEURS sample](tests/fixtures/10011799110630615565.wav).

The example displays draft text in *italics* and confirmed words in regular type.

## Integrating with your app

For a single session, use the helper in [recognize.js](docs/recognize.js). It accepts a synchronous or asynchronous iterable of audio blocks and calls your `render` function with each result.

```js
import { recognize } from './recognize.js'

await recognize('./speech/worker.js', blocks, render)
```

- **Audio.** Send 16 kHz mono PCM in `Float32Array` blocks of 1–640 samples. Each block needs its own buffer.
- **Text.** In `render(commits, draft)`, append each new group of words from `commits` once and replace the entire previous draft with `draft`.

To reuse the loaded model across sessions, communicate with the worker directly through [API v1](docs/PROTOCOL.md).

## Compatibility and hosting

| Component | Requirements |
| --- | --- |
| Browser | Desktop Chromium with WebAssembly SIMD128, Web Crypto and `DecompressionStream` |
| Server | HTTPS or `localhost`. Opening the page via `file://` is unsupported. |
| MIME types | Serve `worker.js` as `text/javascript` with UTF-8 encoding and `tinyasr.wasm` as `application/wasm`. |
| Models | Serve `.gz` files as raw binary data or with `Content-Encoding: gzip`. |

When upgrading, replace the entire build directory. Keep relative paths intact and use the models, manifest and engine from the same build.

## Performance

In two 15-minute tests in Edge on an Intel Core i5-4590, the worker processed all audio without dropping any blocks. The backlog averaged about one second of audio and showed no sustained growth. At its peak, about seven seconds of audio were waiting for processing. The worker then caught up. Performance depends on the device and its workload.

[Results and methodology](docs/reports/README.md) · [Interactive charts](docs/reports/index.html) (open locally in your browser)

## Development and license

The [developer guide](docs/DEVELOPMENT.md) covers builds, testing, memory diagnostics and releases.

TinyASR Web Worker uses [TinyASR](https://github.com/dkaraush/tinyasr) and is licensed under [GPL-3.0-or-later](LICENSE). See [NOTICES](NOTICES) for model details, credits and local changes.
