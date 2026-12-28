window.exercise = async ({fixtures, build, mode, seconds, prefix, encoded}) => {
    const check = (v, why) => {
        if (!v) throw Error(why)
    }
    const now = () => performance.now()
    const clips = await Promise.all(
        fixtures.map(async (f) => {
            const data = await (await fetch('/' + f.file)).arrayBuffer()
            return new Float32Array(data.slice(58))
        }),
    )
    const url = prefix + 'worker.js'
    if (mode === 'browser') {
        await new Promise((ok, fail) => {
            const bad = new Worker(url, {type: 'module'})
            const timer = setTimeout(() => fail(Error('missing ErrorEvent')), 10000)
            bad.onerror = (e) => {
                e.preventDefault()
                clearTimeout(timer)
                bad.terminate()
                ok()
            }
            bad.onmessage = () => fail(Error('unexpected structured error'))
            bad.postMessage({type: 'unknown'})
        })
    }
    const worker = new Worker(url, {type: 'module'})
    const queue = []
    let wake,
        failure,
        count = 0

    function stop(err) {
        failure = err
        wake?.()
    }

    worker.onmessage = ({data}) => {
        if (data.type === 'error') stop(Error(data.stage + ' ' + data.code))
        else {
            queue.push(data)
            wake?.()
        }
    }
    worker.onerror = (e) => stop(Error('worker crash ' + e.message))
    worker.onmessageerror = () => stop(Error('messageerror'))

    async function next(type) {
        if (!failure && !queue.length)
            await new Promise((resolve) => {
                const timer = setTimeout(() => stop(Error('timeout ' + type)), 125000)
                wake = () => {
                    clearTimeout(timer)
                    wake = null
                    resolve()
                }
            })
        if (failure) throw failure
        const msg = queue.shift()
        check(msg?.type === type, 'expected ' + type + ', received ' + msg?.type)
        return msg
    }

    let offset = 0,
        finishMs = 0

    async function start() {
        worker.postMessage({type: 'start'})
        await next('started')
        offset = 0
    }

    async function push(pcm) {
        const n = pcm.length
        worker.postMessage({type: 'audio', offset, pcm}, [pcm.buffer])
        check(!pcm.byteLength, 'transfer')
        const r = await next('result')
        offset += n
        check(r.processed === offset, 'position')
        count++
        return r
    }

    async function finish() {
        const t = now()
        worker.postMessage({type: 'finish'})
        const r = await next('result')
        check(r.processed === offset && r.draft.length === 0, 'final result')
        check((await next('finished')).processed === offset, 'finish')
        finishMs = Math.max(finishMs, now() - t)
        return r
    }

    try {
        const begin = now()
        worker.postMessage({type: 'init', v: 1})
        const ready = await next('ready')
        check(ready.v === 1 && ready.engineApi === 10 && ready.build === build, 'incompatible')
        const initMs = now() - begin
        await window.offline()
        await window.checkpoint({count})
        if (mode === 'browser') {
            const wordCounts = []
            for (const i of encoded ? [0, 2] : [2, 1]) {
                await start()
                const words = []
                for (let j = 0; j < clips[i].length; j += 640)
                    words.push(...(await push(clips[i].slice(j, j + 640))).commits.flat())
                words.push(...(await finish()).commits.flat())
                check(
                    words.some((w) => fixtures[i].anchors.some((a) => w.text.toLowerCase().includes(a))),
                    'anchor ' + i,
                )
                check(
                    words.every((w) => w.start >= 0 && w.end >= w.start && w.end <= offset / 16000 + 1),
                    'times',
                )
                wordCounts.push(words.length)
            }
            const repeat = encoded ? 0 : 100
            for (let i = 0; i < repeat; i++) {
                await start()
                const r = await push(new Float32Array(173))
                check(!r.draft.length && !r.commits.length, 'old text')
                await finish()
            }
            check(!queue.length, 'extra output')
            await window.checkpoint({count})
            return {initMs, wordCounts, count, repeat, finishMs}
        }

        await start()
        const histogram = () => {
            const bins = new Uint32Array(60001)
            let n = 0,
                max = 0
            return {
                add(ms) {
                    bins[Math.max(0, Math.min(60000, Math.ceil(ms)))]++
                    n++
                    max = Math.max(ms, max)
                },
                stats() {
                    const p = (q) => {
                        let k = 0
                        return bins.findIndex((x) => (k += x) >= n * q)
                    }
                    return {n, p50: n ? p(0.5) : null, p95: n ? p(0.95) : null, max}
                },
            }
        }
        const lag = histogram(),
            trip = histogram(),
            commit = histogram()
        const total = seconds * 16000
        const audio = mode === 'silence' ? total + clips[2].length : total
        // A bounded cyclic source indexed by wall time, independent of Worker speed.
        const cycle = [
            clips[0],
            clips[2],
            clips[1],
            clips[0],
            new Float32Array(32000),
            clips[2],
            new Float32Array(6400),
            clips[1],
            new Float32Array(16000 * 12),
        ]
        let seed = 9
        const noise = Float32Array.from(
            {length: 16000 * 3},
            () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5) * 0.006,
        )
        cycle.push(noise)
        const length = cycle.reduce((n, a) => n + a.length, 0)

        function sample(i) {
            if (mode === 'silence') return i < total ? 0 : clips[2][i - total]
            let k = i % length
            for (const a of cycle) {
                if (k < a.length) return a[k]
                k -= a.length
            }
        }

        let peak = 0,
            last = 0,
            words = 0,
            anchor = false
        const epoch = now()
        const offered = () =>
            mode === 'silence' ? offset : Math.min(audio, Math.floor((now() - epoch) / 40) * 640)
        const stats = () => ({
            count,
            processed: offset,
            offered: offered(),
            peak,
            words,
            lag: lag.stats(),
            roundTrip: trip.stats(),
            commit: commit.stats(),
        })
        const accept = (r) => {
            for (const group of r.commits)
                for (const word of group) {
                    words++
                    if (
                        mode === 'silence' &&
                        word.start >= seconds - 1 &&
                        fixtures[2].anchors.some((a) => word.text.toLowerCase().includes(a))
                    )
                        anchor = true
                    if (mode === 'realtime') commit.add(now() - epoch - word.end * 1000)
                }
        }
        while (offset < audio) {
            const n = Math.min(640, audio - offset)
            const due = epoch + (offset + n) / 16
            if (mode === 'realtime')
                while (now() < due) await new Promise((r) => setTimeout(r, Math.ceil(due - now())))
            const pos = offset
            const block = Float32Array.from({length: n}, (_, i) => sample(pos + i))
            const sent = now()
            const result = await push(block)
            const received = now()
            peak = Math.max(peak, offered() - pos)
            if (mode === 'realtime') lag.add(received - due)
            trip.add(received - sent)
            accept(result)
            if (offset - last >= 960000 || peak > 32000) {
                last = offset
                await window.checkpoint(stats())
                check(peak <= 32000, 'overrun ' + peak)
            }
        }
        accept(await finish())
        await window.checkpoint(stats())
        check(offset === audio && words > 0 && (mode !== 'silence' || anchor), 'tail')
        return {initMs, finishMs, offered: audio, ...stats()}
    } finally {
        worker.terminate()
    }
}
