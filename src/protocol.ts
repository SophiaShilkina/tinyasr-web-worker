export type Word = { text: string; start: number; end: number; join?: true }

export type Command =
    | { type: 'init'; v: 1 }
    | { type: 'start' }
    | { type: 'audio'; offset: number; pcm: Float32Array }
    | { type: 'finish' }

export type WorkerError =
    | 'UNSUPPORTED'
    | 'ASSET'
    | 'INCOMPATIBLE'
    | 'MODEL'
    | 'SESSION'
    | 'BAD_STATE'
    | 'BAD_AUDIO'
    | 'GAP'
    | 'ENGINE'

export type Output =
    | { type: 'ready'; v: 1; build: string; engineApi: 10 }
    | { type: 'started' }
    | { type: 'result'; processed: number; commits: Word[][]; draft: Word[] }
    | { type: 'finished'; processed: number }
    | { type: 'error'; code: WorkerError; stage: Command['type'] }

export class Failure extends Error {
    readonly code: WorkerError

    constructor(code: WorkerError) {
        super(code)
        this.code = code
    }
}

export function check(value: unknown, code: WorkerError): asserts value {
    if (!value) throw new Failure(code)
}

export function record(x: unknown): x is Record<string, unknown> {
    return typeof x === 'object' && x !== null && !Array.isArray(x)
}

export function audio(input: Record<string, unknown>, processed: number) {
    const {offset, pcm} = input
    check(
        pcm instanceof Float32Array &&
        pcm.buffer instanceof ArrayBuffer &&
        pcm.byteOffset === 0 &&
        pcm.byteLength === pcm.buffer.byteLength &&
        pcm.length >= 1 &&
        pcm.length <= 640 &&
        typeof offset === 'number' &&
        Number.isSafeInteger(offset) &&
        offset >= 0 &&
        Number.isSafeInteger(offset + pcm.length),
        'BAD_AUDIO',
    )
    for (const x of pcm) check(x >= -1 && x <= 1, 'BAD_AUDIO')
    check(offset === processed, 'GAP')
    return pcm
}
