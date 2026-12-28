// blocks — итератор готовых Float32Array. Каждый блок владеет своим буфером.
export async function recognize(url, blocks, render) {
    const worker = new Worker(url, {type: 'module'})
    const fifo = []
    let resume, failure
    const stop = error => {
        failure = error;
        resume?.()
    }
    worker.onerror = worker.onmessageerror = () => stop(Error('Worker failed'))
    worker.onmessage = ({data}) => {
        if (data.type === 'error') return stop(Error(data.stage + ' ' + data.code))
        fifo.push(data)
        resume?.()
    }

    async function next(type) {
        if (!failure && !fifo.length) await new Promise(resolve => {
            const timer = setTimeout(() => stop(Error('Timeout')), 125000)
            resume = () => {
                clearTimeout(timer);
                resume = undefined;
                resolve()
            }
        })
        if (failure) throw failure
        const event = fifo.shift()
        if (event?.type !== type) throw Error('Unexpected answer')
        return event
    }

    try {
        worker.postMessage({type: 'init', v: 1})
        await next('ready')
        worker.postMessage({type: 'start'})
        await next('started')
        let offset = 0
        for await (const pcm of blocks) {
            const n = pcm.length
            worker.postMessage({type: 'audio', pcm, offset}, [pcm.buffer])
            const r = await next('result')
            offset += n
            if (r.processed !== offset) throw Error('Unexpected position')
            render(r.commits, r.draft)
        }
        worker.postMessage({type: 'finish'})
        const last = await next('result')
        render(last.commits, last.draft)
        await next('finished')
    } finally {
        worker.terminate()
    }
}
