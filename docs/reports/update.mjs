import fs from 'node:fs'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
import {createHash} from 'node:crypto'
import assert from 'node:assert/strict'

const root = fileURLToPath(new URL('.', import.meta.url))
const output = path.join(root, 'data.js')
const prefix = 'window.runs = '
const read = p => fs.readFileSync(p, 'utf8').trim()
const runs = fs.existsSync(output) ? JSON.parse(read(output).slice(prefix.length)) : []
const direct = path.resolve(process.argv[1] || '') === fileURLToPath(import.meta.url)
const folder = path.resolve((direct && process.argv[2]) || path.join(root, '../../reports'))
const round = x => Math.round(x * 1000) / 1000
const csv = p => read(p).split('\n').slice(1).map(l => l.split(',').map(Number))
const files = fs.statSync(folder).isFile() ? [folder] : fs.readdirSync(folder, {recursive: true}).sort().filter(n => n.endsWith('.json')).map(n => path.join(folder, n))
for (const file of files) {
    const m = JSON.parse(read(file)), l = m.latest || {}, dir = path.dirname(file), name = path.basename(file, '.json')
    const diag = Array.isArray(m.samples) && m.wasm
    if (!diag && (!['browser', 'silence', 'realtime'].includes(m.mode) || typeof m.passed !== 'boolean')) continue
    const id = createHash('sha256').update(JSON.stringify([m.build, m.started, m.mode, diag ? m : null])).digest('hex').slice(0, 16)
    const r = {
        id,
        build: m.build,
        started: m.started,
        cpu: m.cpu,
        browser: m.browser,
        low: m.lowCpu,
        profile: m.profile,
        passed: m.passed,
        label: name,
        kind: m.mode,
        series: {},
        words: l.words,
        count: l.count,
        seconds: l.processed / 16000
    }
    if (diag) {
        r.kind = 'buffer'
        r.series.wasm = m.samples.map(v => [v.seconds, round(v.wasm / 1048576)])
        if (m.samples[0].retainedSamples != null) r.series.buffer = m.samples.map(v => [v.seconds, v.retainedSamples / 16000])
    } else if (m.mode === 'browser') {
        r.init = m.cases.map(v => round(v.initMs))
    } else if (m.mode === 'silence') {
        r.trip = l.roundTrip?.max
    } else {
        r.peak = l.peak / 16000;
        r.p95 = l.lag?.p95;
        r.commit = l.commit?.p50
        if (l.rows?.length) {
            r.kind = 'trace'
            r.series.queue = l.rows.map(([n, , , , samples]) => [n * .04, samples / 16000].map(round))
            r.series.lag = l.rows.map(([n, , , ms]) => [n * .04, ms / 1000].map(round))
        }
        const get = n => path.join(dir, n)
        if (name === 'run' && fs.existsSync(get('summary.json'))) {
            const s = JSON.parse(read(get('summary.json')))
            assert(m.passed && s.blocks === l.count && s.peakSec === r.peak && s.endMs === m.seconds * 1000, file)
            const source = path.basename(dir)
            r.label = ({continuous: 'Без вставок', '15min': 'С паузами'})[source] || source
            r.kind = 'full'
            Object.assign(r, {
                mean: s.queueMeanSec,
                p95q: s.queuePercentilesSec[1],
                over: s.abovePct[0],
                overSec: s.aboveSec,
                commit: s.commitMs.p50,
                commit95: s.commitMs.p95,
                last: s.queueEndSec,
                close: s.totalAfterMs,
                recovery: s.recoveries
            })
            const seconds = csv(get('seconds.csv'))
            assert.equal(seconds.length, Math.ceil(m.seconds))
            for (const [key, k] of Object.entries({
                queue: 3,
                min: 2,
                max: 4,
                over: 6
            })) r.series[key] = seconds.map(v => [v[0] - 1, v[k]])
            const blocks = csv(get('blocks.csv'))
            assert.equal(blocks.length, s.blocks)
            for (const [key, k] of Object.entries({lag: 8, push: 9, wasm: 10})) {
                r.series[key] = seconds.map(([n]) => [n - 1, round(Math.max(...blocks.slice((n - 1) * 25, n * 25).map(b => b[k])) / (k === 10 ? 1048576 : 1000))])
            }
            r.series.words = csv(get('words.csv')).map(v => [v[5], round(v[7] / 1000)])
        }
    }
    if (runs.some(v => v.label === r.label && v.id !== id) && r.started) r.label += ' · ' + r.started
    const i = runs.findIndex(v => v.id === id)
    if (i < 0) runs.push(r)
    else if (runs[i].kind !== 'full' || r.kind === 'full') runs[i] = r
}
runs.sort((a, b) => (a.started || '').localeCompare(b.started || '') || a.id.localeCompare(b.id))
fs.writeFileSync(output, prefix + '[\n' + runs.map(r => JSON.stringify(r)).join(',\n') + '\n]\n')
console.log(runs.length, 'runs')
