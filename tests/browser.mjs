import pkg from '../package.json' with {type: 'json'}
import {chromium} from 'playwright-core'
import {createServer} from 'node:http'
import {createServer as httpsServer} from 'node:https'
import {existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync} from 'node:fs'
import {execFileSync} from 'node:child_process'
import {cpus, platform, release, totalmem} from 'node:os'
import {resolve} from 'node:path'
import {sha256} from '../scripts/upstream.mjs'
import assert from 'node:assert/strict'
import fixtures from './fixtures/index.json' with {type: 'json'}
import {collect} from './metrics.mjs'

const experimental = process.argv.includes('--low-cpu')
const destination = experimental ? 'dist/experiments/' : 'dist/'
const build = readFileSync(destination + 'current', 'utf8').trim()
assert.equal(build.endsWith('-lowcpu1'), experimental)
const zip = destination + pkg.name + '-' + build + '.zip'
const hash = sha256(readFileSync(zip))
assert.equal(readFileSync(zip + '.sha256', 'utf8').split(' ')[0], hash)
mkdirSync('.work', {recursive: true})
const tmp = mkdtempSync('.work/browser-')
if (platform() === 'win32') execFileSync('tar', ['-xf', zip, '-C', tmp])
else execFileSync('unzip', ['-q', zip, '-d', tmp])
const dir = resolve(tmp, build)
assert.equal(JSON.parse(readFileSync(dir + '/manifest.json', 'utf8')).lowCpu, Number(experimental))
const files = [
    'manifest.json',
    'worker.js',
    'tinyasr.wasm',
    'models/en-ru-uk.tzf.gz',
    'models/silero_vad.onnx.gz',
]
const soak = process.argv.includes('--soak')
const silence = process.argv.includes('--silence')
const seconds = Number(process.env.SECONDS_TO_TEST || (silence ? 400 : 7200))
assert(Number.isSafeInteger(seconds) && seconds > 0)
const mode = silence ? 'silence' : soak ? 'realtime' : 'browser'
const profile = process.argv.includes('--profile')
const edge = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
const executablePath = process.env.BROWSER_PATH || (existsSync(edge) ? edge : undefined)
const browser = await chromium.launch({executablePath, headless: true})
const report = {
    build,
    lowCpu: Number(experimental),
    sha256: hash,
    mode,
    seconds,
    profile,
    memory: [],
    errors: 0,
    browser: browser.version(),
    os: platform() + ' ' + release(),
    cpu: cpus()[0].model,
    ram: totalmem(),
    cases: [],
    started: new Date().toISOString(),
}
mkdirSync('reports', {recursive: true})
const save = () =>
    writeFileSync(
        'reports/' + mode + (profile ? '-profile' : '') + '-' + build + '.json',
        JSON.stringify(report, null, 2),
    )
const prefix = '/test/1.0.0/'
for (const f of fixtures) {
    const b = readFileSync('tests/fixtures/' + f.file)
    assert.equal(sha256(b), f.sha256)
    assert.equal(b.length, 58 + 4 * f.samples)
    assert.equal(b.readUInt32LE(24), 16000)
    assert.equal(b.readUInt16LE(20), 3)
    assert.equal(b.readUInt16LE(22), 1)
    assert.equal(b.toString('ascii', 50, 54), 'data')
}

async function run(encoded, secure) {
    const requests = []

    function serve(req, res) {
        const path = req.url.slice(prefix.length)
        let data
        if (req.url === '/') data = '<meta charset="utf-8"><link rel="icon" href="data:,">'
        else if (req.url === '/test.js') data = readFileSync('tests/host.js')
        else if (req.url.startsWith(prefix) && files.includes(path)) {
            requests.push(path)
            data = readFileSync(dir + '/' + path)
            if (profile && path === 'worker.js') {
                const bundle = data.toString()
                assert(bundle.includes('createEngine(instance.exports,'))
                data =
                    readFileSync('tests/instrument.js', 'utf8') +
                    '\n' +
                    bundle.replace('createEngine(instance.exports,', 'createEngine(instrument(instance.exports),')
            }
            if (encoded && path.endsWith('.gz')) res.setHeader('Content-Encoding', 'gzip')
        } else if (fixtures.some((f) => req.url === '/' + f.file))
            data = readFileSync('tests/fixtures' + req.url)
        else {
            res.writeHead(404)
            res.end()
            return
        }
        res.setHeader(
            'Content-Type',
            req.url === '/'
                ? 'text/html; charset=utf-8'
                : req.url.endsWith('.js')
                    ? 'text/javascript; charset=utf-8'
                    : path.endsWith('.wasm')
                        ? 'application/wasm'
                        : path.endsWith('.json')
                            ? 'application/json'
                            : 'application/octet-stream',
        )
        res.end(data)
    }

    const server = secure
        ? httpsServer({key: readFileSync('.work/test.key'), cert: readFileSync('.work/test.crt')}, serve)
        : createServer(serve)
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
    const context = await browser.newContext({ignoreHTTPSErrors: secure})
    try {
        const page = await context.newPage()
        page.on('console', (m) => console.log(m.text()))
        await page.goto((secure ? 'https' : 'http') + '://127.0.0.1:' + server.address().port)
        await page.addScriptTag({url: '/test.js'})
        const attempts = []
        await page.exposeFunction('offline', async () => {
            // The protocol failure test creates a separate worker without init.
            const expected = mode === 'browser' ? ['worker.js', ...files] : files
            assert.deepEqual(requests.slice().sort(), expected.slice().sort())
            context.on('request', (req) => attempts.push(req.resourceType()))
            await context.setOffline(true)
        })
        await page.exposeFunction('checkpoint', async (data) => {
            report.latest = data
            const sample = await collect(browser, page, profile)
            report.memory.push({encoded, count: data.count, ...sample})
            save()
            console.log(data, sample)
        })
        const summary = await page.evaluate((opts) => window.exercise(opts), {
            fixtures,
            build,
            mode,
            seconds,
            prefix,
            encoded,
        })
        if (profile) {
            const metrics = report.memory.at(-1).elapsed
            assert.equal(metrics.session_new.calls, metrics.session_free.calls)
            assert.equal(metrics.session_push.calls, summary.count)
        }
        assert.deepEqual(attempts, [])
        assert.equal(requests.length, mode === 'browser' ? 6 : 5)
        report.cases.push({encoded, secure, ...summary})
        console.log(report.cases.at(-1))
        save()
    } finally {
        await context.close()
        server.close()
    }
}

try {
    await run(false, false)
    if (mode === 'browser') await run(true, existsSync('.work/test.key') && existsSync('.work/test.crt'))
    report.passed = true
} catch (e) {
    report.passed = false
    report.errors++
    report.failure = String(e).split('\n')[0]
    throw e
} finally {
    report.finished = new Date().toISOString()
    save()
    await browser.close()
    if (existsSync('docs/reports/update.mjs')) {
        await import('../docs/reports/update.mjs')
    }
}
