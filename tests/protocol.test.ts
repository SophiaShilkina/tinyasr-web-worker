import test from 'node:test'
import assert from 'node:assert/strict'
import {controller} from '../src/controller.ts'
import {audio, Failure} from '../src/protocol.ts'
import {normalize} from '../src/transcript.ts'

const init = {type: 'init', v: 1},
    start = {type: 'start'},
    finish = {type: 'finish'}
const block = (offset = 0, n = 640) => ({type: 'audio', offset, pcm: new Float32Array(n)})
const word = {text: 'Свет.', start: 0.5, end: 1.074}
const partial = {type: 'partial', open: [], tail: [word]}
const commit = {type: 'commit', words: [word]}
const tick = () => new Promise((resolve) => setImmediate(resolve))

function setup(changes = {}, loader?, ms = 1000) {
    const calls = [],
        messages = []
    let crashes = 0
    const engine = {
        start() {
            calls.push('start')
        },
        push(pcm) {
            calls.push(pcm.length)
            return []
        },
        finish() {
            calls.push('finish')
            return []
        },
        end() {
            calls.push('end')
        },
        dispose() {
            calls.push('dispose')
        },
        ...changes,
    }
    const receive = controller(
        'fixture',
        loader ??
        (async () => {
            calls.push('load')
            return engine
        }),
        (m) => messages.push(m),
        () => {
            crashes++
        },
        ms,
    )
    const active = async () => {
        receive(init)
        await tick()
        receive(start)
    }

    function error(code, stage) {
        assert.deepEqual(messages.at(-1), {type: 'error', code, stage})
        const len = messages.length
        for (const input of [finish, start, init, {}, block()]) receive(input)
        assert.equal(messages.length, len)
        assert.equal(crashes, 0)
    }

    return {receive, messages, calls, active, error, crashes: () => crashes, engine}
}

test('P01: exactly four results, including the final result', async () => {
    const h = setup()
    await h.active()
    for (const cmd of [block(), block(640), block(1280, 173), finish]) h.receive(cmd)
    assert.deepEqual(h.messages, [
        {type: 'ready', v: 1, build: 'fixture', engineApi: 10},
        {type: 'started'},
        ...[640, 1280, 1453, 1453].map((processed) => ({
            type: 'result',
            processed,
            commits: [],
            draft: [],
        })),
        {type: 'finished', processed: 1453},
    ])
    assert.deepEqual(h.calls, ['load', 'start', 640, 640, 173, 'finish', 'end'])
})

test('P02: illegal transitions fail once and take priority over payload validation', async () => {
    for (const seq of [
        [start],
        [init, block()],
        [init, {type: 'init'}],
        [init, start, start],
        [init, start, finish, finish],
        [init, start, finish, {type: 'audio'}],
    ]) {
        const h = setup()
        for (const cmd of seq) {
            h.receive(cmd)
            await tick()
        }
        h.error('BAD_STATE', seq.at(-1).type)
    }
    const h = setup()
    h.receive({type: 'init'})
    h.error('INCOMPATIBLE', 'init')
})

test('P03: abort late loader and dispose late success', async () => {
    for (const timeout of [false, true]) {
        const p = Promise.withResolvers()
        let signal
        const h = setup(
            {},
            (s) => {
                signal = s
                return p.promise
            },
            timeout ? 5 : 2000,
        )
        h.receive(init)
        if (timeout) await new Promise((r) => setTimeout(r, 20))
        else h.receive(start)
        assert(signal.aborted)
        p.resolve(h.engine)
        await tick()
        assert.deepEqual(h.calls, ['dispose'])
        assert.equal(h.messages.length, 1)
        h.error(timeout ? 'ASSET' : 'BAD_STATE', timeout ? 'init' : 'start')
    }
})

test('P04: push exact lengths including silence and extrema', async () => {
    const h = setup()
    await h.active()
    let offset = 0
    for (const n of [1, 173, 639, 640]) {
        const cmd = block(offset, n)
        if (n === 173) {
            cmd.pcm[0] = -1
            cmd.pcm[1] = 1
        }
        h.receive(cmd)
        offset += n
        assert.equal(h.messages.at(-1).processed, offset)
        assert.equal(h.calls.at(-1), n)
    }
})

test('P05: reject malformed data and discontinuity before push', async () => {
    const detached = new Float32Array(2)
    structuredClone(detached, {transfer: [detached.buffer]})
    for (const pcm of [
        detached,
        null,
        [],
        new Int16Array(3),
        new Float32Array(0),
        new Float32Array(641),
        new Float32Array(new SharedArrayBuffer(4)),
        new Float32Array(5).subarray(1),
        new Float32Array(5).subarray(0, 3),
        ...[NaN, Infinity, -Infinity, -2, 1.1].map((x) => Float32Array.of(x)),
    ]) {
        const h = setup()
        await h.active()
        h.receive({type: 'audio', offset: 42, pcm})
        h.error('BAD_AUDIO', 'audio')
        assert.deepEqual(h.calls, ['load', 'start', 'dispose'])
    }
    for (const offset of [1.5, -1, NaN, Number.MAX_SAFE_INTEGER, Infinity, '0']) {
        assert.throws(() => audio(block(offset), 0), {code: 'BAD_AUDIO'})
    }
    for (const offset of [0, 1280]) {
        const h = setup()
        await h.active()
        h.receive(block())
        h.receive(block(offset))
        h.error('GAP', 'audio')
        assert.deepEqual(h.calls, ['load', 'start', 640, 'dispose'])
    }
})

test('P06: replace, retain on [], explicitly clear', () => {
    let r = normalize([{...partial, tail: [{...word, text: 'мак'}]}], [])
    r = normalize([partial], r.draft)
    assert.deepEqual(normalize([], r.draft), {commits: [], draft: [word]})
    assert.deepEqual(normalize([{...partial, tail: []}], r.draft), {commits: [], draft: []})
})

test('P07: independent groups and trailing partial, no deduplication', () => {
    assert.deepEqual(normalize([partial, commit, commit, {...commit, words: []}, partial], []), {
        commits: [[word], [word]],
        draft: [word],
    })
    assert.deepEqual(normalize([{...commit, words: []}], [word]), {commits: [], draft: []})
})

test('P08: EOU ignored, invalid suffix invalidates the whole array', async () => {
    assert.deepEqual(
        normalize(
            [0, 0.6, 1].map((p) => ({type: 'eou', p, at: 0.1})),
            [word],
        ).draft,
        [word],
    )
    for (const event of [
        {type: 'replace'},
        {type: 'future'},
        null,
        {},
        {type: 'eou', at: 1, p: NaN},
        ...[{join: false}, {end: 0.2}, {text: ''}, {end: Infinity}].map((x) => ({
            ...commit,
            words: [{...word, ...x}],
        })),
    ]) {
        const h = setup({push: () => [commit, event]})
        await h.active()
        h.receive(block())
        h.error(['replace', 'future'].includes(event?.type) ? 'INCOMPATIBLE' : 'ENGINE', 'audio')
        assert.equal(h.messages.length, 3)
    }
})

test('P09: only engine-confirmed tail survives, cleanup before finished', async () => {
    for (const tail of [[], [commit]]) {
        const h = setup({push: () => [partial], finish: () => tail})
        await h.active()
        h.receive(block(0, 1))
        h.receive(finish)
        assert.deepEqual(h.messages.at(-2), {
            type: 'result',
            processed: 1,
            draft: [],
            commits: tail.length ? [[word]] : [],
        })
        assert.equal(h.messages.at(-1).type, 'finished')
    }
    const h = setup({
        end() {
            throw Error('cleanup')
        },
    })
    await h.active()
    h.receive(finish)
    assert.equal(h.messages.at(-2).type, 'result')
    h.error('ENGINE', 'finish')
})

test('P10: repeat without reloading and reset both offset and draft', async () => {
    let first = true
    const h = setup({
        push() {
            if (first) {
                first = false
                return [partial]
            }
            return []
        },
    })
    await h.active()
    h.receive(block())
    h.receive(finish)
    h.receive(start)
    h.receive(block(0, 1))
    assert.deepEqual(h.messages.at(-1), {type: 'result', processed: 1, draft: [], commits: []})
    assert.equal(h.calls.filter((c) => c === 'load').length, 1)
})

test('fatal delivery and unknown input have no synthetic stage', async () => {
    const h = setup()
    h.receive(null)
    h.receive(init)
    assert.equal(h.crashes(), 1)
    assert.equal(h.messages.length, 0)
    let fatal = 0
    const receive = controller(
        'test',
        async () => {
            throw new Failure('ASSET')
        },
        () => {
            throw Error('channel')
        },
        () => fatal++,
    )
    receive(init)
    await tick()
    assert.equal(fatal, 1)
})
