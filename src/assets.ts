import {createEngine} from './engine.ts'
import {check, Failure, record} from './protocol.ts'
import pin from '../upstream.json' with {type: 'json'}

const paths = ['tinyasr.wasm', 'models/en-ru-uk.tzf.gz', 'models/silero_vad.onnx.gz'] as const
const simd = new Uint8Array([
    0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 8, 1, 6, 0, 65, 0, 253, 15, 11,
])

export function manifest(data: unknown, build: string) {
    check(record(data), 'ASSET')
    check(
        build &&
        data.build === build &&
        data.protocol === 1 &&
        data.engineApi === 10 &&
        data.upstreamCommit === pin.commit,
        'INCOMPATIBLE',
    )
    check(typeof data.source === 'string' && data.source.length > 0, 'ASSET')
    const files = data.resources
    check(Array.isArray(files) && files.length === paths.length, 'ASSET')
    return paths.map((path) => {
        const item: unknown = files.find((v) => record(v) && v.path === path)
        check(
            record(item) &&
            typeof item.size === 'number' &&
            Number.isSafeInteger(item.size) &&
            item.size > 0 &&
            item.size <= 128 * 1024 * 1024 &&
            typeof item.sha256 === 'string' &&
            /^[a-f0-9]{64}$/.test(item.sha256),
            'ASSET',
        )
        return {path, size: item.size, sha256: item.sha256}
    })
}

async function request(path: string, signal: AbortSignal) {
    const response = await fetch(new URL(path, import.meta.url), {
        signal,
        redirect: 'error',
        credentials: 'omit',
        mode: 'same-origin',
    })
    check(response.ok && response.body, 'ASSET')
    return response
}

async function bounded(stream: ReadableStream<Uint8Array>, limit: number, signal: AbortSignal) {
    const reader = stream.getReader()
    const bytes = new Uint8Array(limit)
    let written = 0
    try {
        for (; ;) {
            signal.throwIfAborted()
            const {done, value} = await reader.read()
            if (done) return bytes.subarray(0, written)
            check(written + value.length <= limit, 'ASSET')
            bytes.set(value, written)
            written += value.length
        }
    } catch (e) {
        void reader.cancel().catch(() => {
        })
        throw e
    }
}

async function resource(item: ReturnType<typeof manifest>[number], signal: AbortSignal) {
    const {path, size, sha256} = item
    const response = await request(path, signal)
    let bytes = await bounded(response.body!, size + 65536, signal)
    if (path.endsWith('.gz') && bytes[0] === 31 && bytes[1] === 139) {
        const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))
        bytes = await bounded(stream, size, signal)
    }
    check(bytes.length === size, 'ASSET')
    const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
    check(Array.from(hash, (n) => n.toString(16).padStart(2, '0')).join('') === sha256, 'ASSET')
    return bytes
}

export async function load(build: string, signal: AbortSignal) {
    check(
        typeof WebAssembly !== 'undefined' &&
        WebAssembly.validate(simd) &&
        typeof TextDecoder !== 'undefined' &&
        typeof DecompressionStream !== 'undefined' &&
        globalThis.crypto?.subtle,
        'UNSUPPORTED',
    )
    try {
        new DecompressionStream('gzip')
    } catch {
        throw new Failure('UNSUPPORTED')
    }
    const decoder = new TextDecoder('utf-8', {fatal: true})
    let resources
    try {
        const response = await request('manifest.json', signal)
        const data = JSON.parse(decoder.decode(await bounded(response.body!, 65536, signal)))
        resources = await Promise.all(manifest(data, build).map((item) => resource(item, signal)))
    } catch (e) {
        if (e instanceof Failure) throw e
        throw new Failure('ASSET')
    }
    signal.throwIfAborted()
    const [wasm, asr, vad] = resources
    const module = await WebAssembly.compile(wasm!).catch(() => {
        throw new Failure('INCOMPATIBLE')
    })
    signal.throwIfAborted()
    check(
        WebAssembly.Module.imports(module).every(
            (i) => i.module === 'env' && i.name === 'now' && i.kind === 'function',
        ),
        'INCOMPATIBLE',
    )
    const instance = new WebAssembly.Instance(module, {env: {now: () => performance.now() / 1000}})
    return createEngine(instance.exports, asr!, vad!)
}
