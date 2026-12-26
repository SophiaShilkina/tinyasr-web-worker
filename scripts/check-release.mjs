import pkg from '../package.json' with {type: 'json'}
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {sha256} from './upstream.mjs'

const build = readFileSync('dist/current', 'utf8').trim()
const hash = sha256(readFileSync('dist/' + pkg.name + '-' + build + '.zip'))

function verified(mode, profile = false) {
    const name = mode + (profile ? '-profile' : '') + '-' + build
    const report = JSON.parse(readFileSync('reports/' + name + '.json', 'utf8'))
    assert(
        report.passed &&
        report.errors === 0 &&
        report.mode === mode &&
        report.profile === profile &&
        report.build === build &&
        report.sha256 === hash,
        'Not accepted: ' + name,
    )
    assert(report.memory.length >= 2)
    return report
}

for (const profile of [false, true]) {
    const smoke = verified('browser', profile)
    assert(smoke.cases.some((c) => c.repeat === 100))
    assert(smoke.cases.some((c) => c.encoded && c.secure))
}
const silence = verified('silence')
assert(silence.seconds >= 400 && silence.cases[0].words > 0)
const real = verified('realtime')
assert(real.seconds >= 7200 && Date.parse(real.finished) - Date.parse(real.started) >= 7200000)
assert(real.cases[0].offered === real.seconds * 16000)
assert(real.cases[0].processed === real.cases[0].offered && real.cases[0].peak <= 32000)
console.log('Review hardware, memory trends and source availability before publishing', build)
