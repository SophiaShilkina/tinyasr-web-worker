import {audio, check, type Command, Failure, type Output, record, type Word} from './protocol.ts'
import {normalize} from './transcript.ts'

export interface Engine {
    start(): void

    push(pcm: Float32Array): unknown

    finish(): unknown

    end(): void

    dispose(): void
}

type State = 'NEW' | 'LOADING' | 'READY' | 'STARTING' | 'ACTIVE' | 'FINISHING' | 'FAILED'

export function controller(
    build: string,
    load: (signal: AbortSignal) => Promise<Engine>,
    send: (msg: Output) => void,
    fatal: () => void,
    deadline = 120_000,
) {
    let state: State = 'NEW'
    let engine: Engine | undefined
    let processed = 0
    let draft: Word[] = []
    let pending: AbortController | undefined
    let timer: ReturnType<typeof setTimeout> | undefined

    function stopLoading() {
        clearTimeout(timer)
        pending?.abort()
        pending = undefined
    }

    function fail(stage?: Command['type'], reason?: unknown) {
        if (state === 'FAILED') return
        state = 'FAILED'
        stopLoading()
        draft = []
        try {
            engine?.dispose()
        } catch {
            /* retain first error */
        }
        engine = undefined
        if (stage) {
            const code = reason instanceof Failure ? reason.code : 'ENGINE'
            try {
                return send({type: 'error', stage, code})
            } catch {
                /* delivery failed */
            }
        }
        fatal()
    }

    function sendOnce(msg: Output) {
        try {
            send(msg)
        } catch {
            fail()
        }
    }

    async function init() {
        try {
            const start = performance.now()
            pending = new AbortController()
            timer = setTimeout(() => fail('init', new Failure('ASSET')), deadline)
            const loaded = await load(pending.signal)
            if (state !== 'LOADING') {
                loaded.dispose()
                return
            }
            engine = loaded
            check(performance.now() - start < deadline, 'ASSET')
            clearTimeout(timer)
            pending = undefined
            state = 'READY'
            sendOnce({type: 'ready', build, v: 1, engineApi: 10})
        } catch (e) {
            fail('init', e)
        }
    }

    return (input: unknown) => {
        if (state === 'FAILED') return
        if (!record(input)) return fail()
        const stage = input.type
        if (stage !== 'init' && stage !== 'start' && stage !== 'audio' && stage !== 'finish') return fail()
        try {
            switch (stage) {
                case 'init':
                    check(state === 'NEW', 'BAD_STATE')
                    check(input.v === 1, 'INCOMPATIBLE')
                    state = 'LOADING'
                    void init()
                    break
                case 'start':
                    check(state === 'READY', 'BAD_STATE')
                    state = 'STARTING'
                    engine!.start()
                    processed = 0
                    draft = []
                    state = 'ACTIVE'
                    sendOnce({type: 'started'})
                    break
                case 'audio': {
                    check(state === 'ACTIVE', 'BAD_STATE')
                    const pcm = audio(input, processed)
                    const next = normalize(engine!.push(pcm), draft)
                    processed += pcm.length
                    draft = next.draft
                    sendOnce({type: 'result', processed, ...next})
                    break
                }
                case 'finish': {
                    check(state === 'ACTIVE', 'BAD_STATE')
                    state = 'FINISHING'
                    const next = normalize(engine!.finish(), draft, true)
                    draft = []
                    try {
                        send({type: 'result', processed, ...next})
                    } catch {
                        return fail()
                    }
                    engine!.end()
                    state = 'READY'
                    sendOnce({type: 'finished', processed})
                }
            }
        } catch (e) {
            fail(stage, e)
        }
    }
}
