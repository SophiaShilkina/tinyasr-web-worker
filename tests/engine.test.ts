import test from 'node:test'
import assert from 'node:assert/strict'
import {createEngine} from '../src/engine.ts'
import {normalize} from '../src/transcript.ts'
import {load, manifest} from '../src/assets.ts'
import pin from '../upstream.json' with {type: 'json'}

const input = Uint8Array.of(42)
const make = (x) => createEngine(x, input, input)

function mock() {
    const memory = new WebAssembly.Memory({initial: 1})
    const live = new Map()
    const calls = []
    let cursor = 256

    function bytes(ptr, data) {
        new Uint8Array(memory.buffer, ptr, data.length).set(data)
        return ptr
    }

    const string = (text) => bytes(16, new TextEncoder().encode(text + '\0'))
    const api = {
        memory,
        tinyasr_alloc(size) {
            const p = cursor
            cursor += Math.ceil(size / 16) * 16
            if (cursor >= memory.buffer.byteLength) memory.grow(1)
            live.set(p, size)
            return p
        },
        tinyasr_dealloc(ptr, n) {
            assert.equal(live.get(ptr), n)
            live.delete(ptr)
            calls.push('dealloc')
        },
        tinyasr_version: () => 10,
        tinyasr_clock: () => 7,
        tinyasr_load: (a, an, v, vn, e, en) => {
            assert.equal(an, 1)
            assert.equal(vn, 1)
            assert.equal(new Uint8Array(memory.buffer)[a], 42)
            assert.equal(new Uint8Array(memory.buffer)[v], 42)
            assert(!new Uint8Array(memory.buffer, e, en).some(Boolean))
            return 123
        },
        tinyasr_lang_count: () => 1,
        tinyasr_lang: () => string('ru'),
        tinyasr_session_new(m, ptr, clock, beam, low, err, n) {
            assert.deepEqual([m, clock, beam, low], [123, 7, 1, 0])
            assert.deepEqual([...new Uint8Array(memory.buffer, ptr, 3)], [114, 117, 0])
            assert(!new Uint8Array(memory.buffer, err, n).some(Boolean))
            calls.push('new')
            return 987
        },
        tinyasr_session_lang: () => string('ru'),
        tinyasr_session_push: () => string('[]'),
        tinyasr_session_finish: () => string('[]'),
        tinyasr_session_free() {
            calls.push('end')
        },
        tinyasr_free() {
            calls.push('free')
        },
    }
    return {api, calls, live, string, bytes}
}

test('P11: model and API failures release acquired resources', () => {
    for (const [key, value, code] of [
        ['version', () => 9, 'INCOMPATIBLE'],
        ['clock', null, 'INCOMPATIBLE'],
        ['load', () => 0, 'MODEL'],
        ['lang_count', () => 0, 'INCOMPATIBLE'],
        ['alloc', () => 0, 'ENGINE'],
    ]) {
        const {api, live} = mock()
        api['tinyasr_' + key] = value
        assert.throws(() => make(api), {code})
        assert.equal(live.size, 0)
    }
    const {api, live, calls, string} = mock()
    const missing = mock()
    missing.api.tinyasr_session_new = () => 0
    const badSession = make(missing.api)
    assert.throws(() => badSession.start(), {code: 'SESSION'})
    badSession.dispose()
    assert.equal(missing.live.size, 0)
    api.tinyasr_session_lang = () => string('en')
    const e = make(api)
    assert.throws(() => e.start(), {code: 'SESSION'})
    e.dispose()
    assert.equal(live.size, 0)
    assert.deepEqual(calls.slice(-2), ['end', 'free'])
})

test('P11: no calls after trap, including dispose', () => {
    for (const name of ['load', 'session_new', 'session_push', 'session_free']) {
        const {api, calls} = mock()
        api['tinyasr_' + name] = () => {
            calls.push('trap')
            throw new WebAssembly.RuntimeError('trap')
        }
        let e
        assert.throws(() => {
            e = make(api)
            e.start()
            e.push(Float32Array.of(1))
            e.end()
        }, WebAssembly.RuntimeError)
        e?.dispose()
        assert.equal(calls.at(-1), 'trap')
    }
})

test('P11: invalid manifest, missing or corrupt resources, no hidden retries', async (t) => {
    const build = 'v'
    const resources = ['tinyasr.wasm', 'models/en-ru-uk.tzf.gz', 'models/silero_vad.onnx.gz'].map(
        (path) => ({path, size: 4, sha256: '0'.repeat(64)}),
    )
    const data = {
        build,
        resources,
        protocol: 1,
        engineApi: 10,
        upstreamCommit: pin.commit,
        source: 'source.zip',
    }
    assert.throws(() => manifest({...data, build: 'old'}, build), {code: 'INCOMPATIBLE'})
    assert.throws(
        () => manifest({...data, resources: [...resources.slice(0, 2), resources[1]]}, build),
        {code: 'ASSET'},
    )
    const f = t.mock.method(globalThis, 'fetch')
    for (const bad of [
        () => new Response(null, {status: 404}),
        () => new Response('<html>'),
        () => new Response(Uint8Array.of(31, 139, 1, 2)),
        () => new Response('data'),
        () => {
            throw Error('offline')
        },
    ]) {
        let attempts = 0
        f.mock.mockImplementation((url) => {
            attempts++
            if (url.pathname.endsWith('manifest.json')) return Response.json(data)
            return bad()
        })
        await assert.rejects(load(build, new AbortController().signal), {code: 'ASSET'})
        assert.equal(attempts, 4)
    }
    t.mock.method(WebAssembly, 'validate', () => false)
    await assert.rejects(load(build, new AbortController().signal), {code: 'UNSUPPORTED'})
})

test('P11: reject invalid engine response pointer, missing NUL, UTF-8 and JSON', () => {
    for (const kind of ['null', 'outside', 'nul', 'utf8', 'json']) {
        const {api, string, bytes} = mock()
        api.tinyasr_session_push = () =>
            ({
                null: () => 0,
                outside: () => -1,
                nul: () => bytes(65535, [65]),
                utf8: () => bytes(16, [255, 0]),
                json: () => string('['),
            })[kind]()
        const e = make(api)
        e.start()
        assert.throws(() => e.push(Float32Array.of(0)))
        e.dispose()
    }
})

test('P12: memory growth on push, UTF-8, join, and sample count', () => {
    const {api, live, string} = mock()
    const words = [
        {text: 'Во', start: 0.01, end: 0.02},
        {text: '-первых,', start: 0.02, end: 0.03, join: true},
    ]
    api.tinyasr_session_push = (session, p, n) => {
        assert.equal(session, 987)
        assert.equal(n, 3)
        assert.deepEqual([...new Float32Array(api.memory.buffer, p, n)], [-1, 0, 1])
        api.memory.grow(1)
        return string(JSON.stringify([{type: 'commit', words}]))
    }
    const e = make(api)
    e.start()
    for (let i = 0; i < 2; i++)
        assert.deepEqual(normalize(e.push(Float32Array.of(-1, 0, 1)), []).commits, [words])
    e.end()
    e.dispose()
    assert.equal(live.size, 0)
})

test('P13: 100 starts, 100 frees, no leaked allocation', () => {
    const {api, calls, live} = mock()
    const e = make(api)
    for (let i = 0; i < 100; i++) {
        e.start()
        e.push(Float32Array.of(0))
        e.finish()
        e.end()
        assert.equal(live.size, 0)
    }
    e.dispose()
    for (const event of ['new', 'end']) assert.equal(calls.filter((v) => v === event).length, 100)
    assert.equal(calls.filter((v) => v === 'free').length, 1)
})
