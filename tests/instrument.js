// Injected only by the --profile test server. No audio or text is retained.
function instrument(api) {
    const x = {...api}
    const elapsed = {}
    for (const key of ['session_new', 'session_push', 'session_finish', 'session_free']) {
        const name = 'tinyasr_' + key
        const record = (elapsed[key] = {calls: 0, totalMs: 0, maxMs: 0})
        x[name] = (...args) => {
            const t = performance.now()
            const result = api[name](...args)
            const ms = performance.now() - t
            record.calls++
            record.totalMs += ms
            record.maxMs = Math.max(record.maxMs, ms)
            return result
        }
    }
    self.measure = () => ({wasmBytes: x.memory.buffer.byteLength, elapsed})
    return x
}
