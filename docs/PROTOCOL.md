# TinyASR Web Worker protocol v1

**English** · [Русский](PROTOCOL.ru.md)

Create a module worker with `new Worker(url, { type: "module" })`, where `url` points to `worker.js`. Communicate through `postMessage`. Each instance supports one active Russian speech recognition session at a time. After `finished`, you can start another session.

## Message types

```ts
type Word = { text: string; start: number; end: number; join?: true }

type Command =
  | { type: "init"; v: 1 }
  | { type: "start" }
  | { type: "audio"; offset: number; pcm: Float32Array }
  | { type: "finish" }

type Output =
  | { type: "ready"; v: 1; build: string; engineApi: 10 }
  | { type: "started" }
  | { type: "result"; processed: number; commits: Word[][]; draft: Word[] }
  | { type: "finished"; processed: number }
  | { type: "error"; code: WorkerError; stage: Command["type"] }

type WorkerError =
  | "UNSUPPORTED" | "ASSET" | "INCOMPATIBLE" | "MODEL"
  | "SESSION" | "BAD_STATE" | "BAD_AUDIO" | "GAP" | "ENGINE"
```

The message version `v`, the `build` identifier in `manifest.json` and the engine interface version `engineApi` are independent. Incompatible changes to fields or their meaning require a new protocol version. Known commands ignore extra fields, including URLs and recognition settings.

## Message sequence

| Send | Wait for | Next step |
| --- | --- | --- |
| `init` once with `v: 1` | `ready` after resource validation | `start` |
| `start` | `started` with the position reset to zero | `audio` or `finish` |
| `audio` | One `result`, even when there are no new words | Next `audio` or `finish` |
| `finish`, even for an empty session | Final `result`, then `finished` after cleanup | `start` or `terminate()` |

Register one listener before sending `init`. Wait for loading, startup and shutdown to complete before sending another command. Keep only one block in flight. The browser may defer message delivery until a synchronous call returns. The worker checks its state when it receives the command.

Your application manages the input queue. Keep sending audio during pauses. Silence does not end a session.

## Audio and position

Send mono PCM at 16,000 samples per second. Each block must contain 1–640 finite floating-point values in [−1, 1]. Decode WAV or other encoded audio first. Integer arrays are unsupported.

Use a dedicated, ordinary `ArrayBuffer` that exactly fits the `Float32Array`, with `byteOffset = 0`. Save the length before transferring the buffer in the second argument to `postMessage`. The worker does not return the buffer. The source handles resampling and channel conversion.

`offset` is the index of the first sample in the block relative to the session start. Begin at zero and use the previous `processed` value for every subsequent block. Both counters and `offset + length` must be nonnegative safe integers.

A full block contains 640 samples (40 ms). Short blocks are accepted without padding. Zero-valued samples are valid. For block lengths of 640, 640 and 173, the resulting positions are 640, 1280 and 1453. Both final messages retain 1453. Reset the position to zero after the next `started`.

## Updating the transcript

- `processed` counts accepted samples. The last recognized word may end earlier.
- Each group in `commits` contains newly confirmed words from one engine group. Append each group once, in order, preserving boundaries and repetitions. A group can span part of a sentence. An empty array means no new confirmations.
- Replace the entire previous draft with `draft`. An empty array clears it. If the engine emits no events, the worker repeats the current draft. The final draft is always empty. Never promote an earlier draft to confirmed text yourself.
- `text` is nonempty and preserves case and punctuation. The timestamps `start` and `end` are seconds from the session start, with 0 ≤ start ≤ end. Preserve delivery order even when timestamps overlap. Insert a space between adjacent words unless the next word has `join: true`.

For example, the draft “мак” may change to “маяк” and persist when the engine emits no events. A later result may confirm “Маяк.” and introduce the draft “Окна”. The next result will omit the previously confirmed “Маяк.”.

## Errors

| Code | Cause |
| --- | --- |
| `UNSUPPORTED` | A required browser feature is unavailable. |
| `ASSET` | A resource failed to load, timed out or failed gzip, size or hash validation. |
| `INCOMPATIBLE` | Missing version 1 or incompatible build, API, exports, model language or event type. |
| `MODEL` | The engine could not load the model. |
| `SESSION` | The engine could not create a valid Russian session. |
| `BAD_STATE` | A known command is invalid in the current state. |
| `BAD_AUDIO` | Invalid PCM type, length, values or counter format. |
| `GAP` | A valid position skips or repeats samples. |
| `ENGINE` | Memory, execution, response parsing or word structure error. |

A failure produces one `error` message whose `stage` identifies the command. Validation proceeds from command type and state to data format, continuity and engine execution. For example, after 640 samples, a block with `offset: 1280` produces `{"type":"error","code":"GAP","stage":"audio"}`.

No further replies follow an error. If cleanup fails, the final result already delivered remains valid and `error` replaces `finished`.

An unknown command or an unavailable reply channel triggers the Worker's own `error` event. Handle `messageerror` and response timeouts as well. Create a new instance after a failure. Calling `terminate()` before `finished` can lose the last words. After normal completion the model remains available offline.
