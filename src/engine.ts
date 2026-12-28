import type {Engine} from './controller.ts'
import {check} from './protocol.ts'

const functions = [
    'version',
    'alloc',
    'dealloc',
    'load',
    'free',
    'clock',
    'lang_count',
    'lang',
    'session_new',
    'session_lang',
    'session_push',
    'session_finish',
    'session_free',
] as const

type Name = (typeof functions)[number]
type API = Record<`tinyasr_${Name}`, (...args: number[]) => number> & { memory: WebAssembly.Memory }
// Compile-time only. Commands never select decoding options.
declare const EXPERIMENT_LOW_CPU: boolean
const lowCpu = typeof EXPERIMENT_LOW_CPU !== 'undefined' && EXPERIMENT_LOW_CPU ? 1 : 0
const ERR = 512
const PCM = 640 * 4

export function createEngine(exports: WebAssembly.Exports, asr: Uint8Array, vad: Uint8Array): Engine {
    const x = exports as API
    check(
        x.memory instanceof WebAssembly.Memory &&
        functions.every((name) => typeof x[`tinyasr_${name}`] === 'function'),
        'INCOMPATIBLE',
    )
    const decoder = new TextDecoder('utf-8', {fatal: true})
    let broken = false
    let model = 0,
        session = 0,
        pcm = 0

    function call(name: Name, ...args: number[]) {
        check(!broken, 'ENGINE')
        try {
            return x[`tinyasr_${name}`](...args) >>> 0
        } catch (e) {
            broken = true
            throw e
        }
    }

    function view(ptr: number, size: number) {
        const buffer = x.memory.buffer
        check(ptr && ptr + size <= buffer.byteLength, 'ENGINE')
        return new Uint8Array(buffer, ptr, size)
    }

    function string(ptr: number) {
        const bytes = view(ptr, x.memory.buffer.byteLength - ptr)
        const end = bytes.indexOf(0)
        check(end >= 0, 'ENGINE')
        return decoder.decode(bytes.subarray(0, end))
    }

    function alloc(size: number) {
        const ptr = call('alloc', size)
        view(ptr, size)
        return ptr
    }

    // Acquire and release one allocation per scope, including on partial failures.
    function temporary(data: Uint8Array, action: (ptr: number) => void) {
        const p = alloc(data.length)
        try {
            view(p, data.length).set(data)
            action(p)
        } finally {
            if (!broken) call('dealloc', p, data.length)
        }
    }

    function end() {
        if (broken) return
        if (session) {
            call('session_free', session)
            session = 0
        }
        if (pcm) {
            call('dealloc', pcm, PCM)
            pcm = 0
        }
    }

    function dispose() {
        if (broken) return
        end()
        if (model) {
            call('free', model)
            model = 0
        }
    }

    try {
        check(call('version') === 10, 'INCOMPATIBLE')
        temporary(asr, (a) =>
            temporary(vad, (v) =>
                temporary(new Uint8Array(ERR), (e) => {
                    model = call('load', a, asr.length, v, vad.length, e, ERR)
                    check(model, 'MODEL')
                }),
            ),
        )
        const count = call('lang_count', model)
        let ru = false
        for (let i = 0; i < count; i++) {
            if (string(call('lang', model, i)) === 'ru') {
                ru = true
                break
            }
        }
        check(ru, 'INCOMPATIBLE')
    } catch (e) {
        dispose()
        throw e
    }

    return {
        start() {
            temporary(new Uint8Array([114, 117, 0]), (lang) =>
                temporary(new Uint8Array(ERR), (err) => {
                    session = call('session_new', model, lang, call('clock'), 1, lowCpu, err, ERR)
                    check(session, 'SESSION')
                    const ptr = call('session_lang', session)
                    check(ptr && string(ptr) === 'ru', 'SESSION')
                }),
            )
            pcm = alloc(PCM)
            check(pcm % 4 === 0, 'ENGINE')
        },
        push(samples) {
            new Float32Array(x.memory.buffer, pcm, samples.length).set(samples)
            return JSON.parse(string(call('session_push', session, pcm, samples.length)))
        },
        finish() {
            return JSON.parse(string(call('session_finish', session)))
        },
        end,
        dispose,
    }
}
