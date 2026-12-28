import {mkdirSync, readFileSync, writeFileSync} from 'node:fs'
import {gunzipSync} from 'node:zlib'
import {createEngine} from '../src/engine.ts'
import {normalize} from '../src/transcript.ts'
import {root, sha256} from '../scripts/upstream.mjs'
import assert from 'node:assert/strict'

const [file, name = 'memory', seconds = '320'] = process.argv.slice(2)
const wasm = readFileSync(file)
const {instance} = await WebAssembly.instantiate(wasm, {
    env: {now: () => performance.now() / 1000},
})
const x = instance.exports
const model = (path) => gunzipSync(readFileSync(root + '/models/' + path))
const engine = createEngine(x, model('en-ru-uk.tzf.gz'), model('silero_vad.onnx.gz'))
const report = {wasm: sha256(wasm), samples: []}
engine.start()
const zero = new Float32Array(640)
const clip = new Float32Array(
    Uint8Array.from(readFileSync('tests/fixtures/10011799110630615565.wav').subarray(58)).buffer,
)

function sample(t) {
    const snapshot = {
        seconds: t,
        wasm: x.memory.buffer.byteLength,
        heap: process.memoryUsage().heapUsed,
        retainedSamples: x.diagnostic_retained?.(),
    }
    report.samples.push(snapshot)
    console.log(snapshot)
}

sample(0)
for (let frame = 1; frame <= Number(seconds) * 25; frame++) {
    const result = normalize(engine.push(zero), [])
    assert.equal(result.commits.length, 0)
    if (frame % 1000 === 0) sample(frame / 25)
}
const commits = []
for (let i = 0; i < clip.length; i += 640)
    commits.push(...normalize(engine.push(clip.subarray(i, i + 640)), []).commits)
commits.push(...normalize(engine.finish(), [], true).commits)
engine.end()
engine.dispose()
const words = commits.flat()
assert(words.some((w) => /экраны|Рима|церемонией/iu.test(w.text)))
assert(words[0].start >= Number(seconds) - 1)
report.afterSilence = {words: words.length, first: words[0].start, last: words.at(-1).end}
if (name === 'diagnostic-fixed') {
    for (const entry of report.samples) assert(entry.retainedSamples < 640000)
}
console.log(report.afterSilence)
mkdirSync('reports', {recursive: true})
writeFileSync('reports/' + name + '.json', JSON.stringify(report, null, 2))
