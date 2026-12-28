import {execFileSync} from 'node:child_process'
import {copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync} from 'node:fs'
import {dirname} from 'node:path'
import {gunzipSync} from 'node:zlib'
import {build as bundle} from 'esbuild'
import {prepare, root, sha256} from './upstream.mjs'
import {archive} from './archive.mjs'
import pin from '../upstream.json' with {type: 'json'}
import pkg from '../package.json' with {type: 'json'}
import assert from 'node:assert/strict'

await prepare()
const read = (path) => readFileSync(path)
const base = '.work/release'
const patch = 'patches/silence.patch'
const sourceFiles = {}
for (const path of Object.keys(pin.blobs)) {
    const file = root + '/' + path
    sourceFiles['vendor/tinyasr/' + path] = read(file)
    if (path.startsWith('models/')) continue
    mkdirSync(dirname(base + '/' + path), {recursive: true})
    copyFileSync(file, base + '/' + path)
}
execFileSync('git', ['apply', '--directory=' + base, patch], {stdio: 'inherit'})
// Both packages must be workspace members. An external path dependency
// otherwise embeds a directory-dependent crate ID in the linked WASM.
const manifestPath = base + '/Cargo.toml'
const upstream = read(manifestPath).toString().split('[profile.release]')[0]
const profile = read(base + '/web/wasm/Cargo.toml')
    .toString()
    .split('[profile.release]')[1]
assert(profile?.includes('lto = "fat"'))
writeFileSync(
    manifestPath,
    upstream + '\n[workspace]\nmembers = ["web/wasm"]\nresolver = "3"\n\n[profile.release]' + profile,
)
copyFileSync('Cargo.lock', base + '/Cargo.lock')
const target = 'wasm32-unknown-unknown'
execFileSync(
    'cargo',
    [
        'build',
        '--manifest-path',
        manifestPath,
        '-p',
        'tinyasr-web',
        '--release',
        '--target',
        target,
        '--locked',
        '--offline',
    ],
    {
        stdio: 'inherit',
        env: {
            ...process.env,
            CARGO_ENCODED_RUSTFLAGS: ['-C', 'target-feature=+simd128'].join('\x1f'),
        },
    },
)
const wasm = read(base + '/target/' + target + '/release/tinyasr_web.wasm')
const mod = new WebAssembly.Module(wasm)
assert.deepEqual(WebAssembly.Module.imports(mod), [{module: 'env', name: 'now', kind: 'function'}])
const x = new WebAssembly.Instance(mod, {env: {now: () => performance.now() / 1000}}).exports
assert.equal(x.tinyasr_version(), 10)
assert(x.memory.buffer instanceof ArrayBuffer && !x.diagnostic_retained)
const files = {'tinyasr.wasm': wasm}
for (const path of Object.keys(pin.blobs).filter((s) => s.startsWith('models/')))
    files[path] = read(root + '/' + path)
const resources = Object.entries(files).map(([path, data]) => {
    const decoded = path.endsWith('.gz') ? gunzipSync(data) : data
    return {path, size: decoded.length, sha256: sha256(decoded)}
})
for (const name of ['LICENSE', 'NOTICES']) files[name] = read(name)
files['PROTOCOL.md'] = read('docs/PROTOCOL.md')
files['PROTOCOL.ru.md'] = read('docs/PROTOCOL.ru.md')
for (const name of ['docs', 'src', 'scripts', 'patches', 'tests', '.github']) {
    if (!existsSync(name)) continue
    for (const entry of readdirSync(name, {recursive: true, withFileTypes: true})) {
        if (!entry.isFile()) continue
        const path = (entry.parentPath + '/' + entry.name).replaceAll('\\', '/')
        if (!/\.(ts|mjs|js|json|md|wav|patch|yml|html|svg)$/.test(path)) continue
        sourceFiles[path] = read(path)
    }
}
for (const name of [
    'Cargo.lock',
    'rust-toolchain.toml',
    '.node-version',
    'package.json',
    'package-lock.json',
    'upstream.json',
    'tsconfig.json',
    '.gitignore',
    '.gitattributes',
    'LICENSE',
    'NOTICES',
    'README.md',
    'README.ru.md',
])
    sourceFiles[name] = read(name)
const digest = sha256(
    JSON.stringify([
        Object.keys(sourceFiles)
            .sort()
            .map((k) => [k, sha256(sourceFiles[k])]),
        resources,
    ]),
)
const experimental = process.argv.includes('--low-cpu')
const destination = experimental ? 'dist/experiments/' : 'dist/'
const build = pkg.version + '-' + digest.slice(0, 12) + (experimental ? '-lowcpu1' : '')
const sourceName = 'tinyasr-streaming-worker-' + build + '-source.zip'
const source = experimental
    ? '../' + sourceName
    : 'https://github.com/DeekinDnD/tinyasr-streaming-worker/releases/download/v' + build + '/' + sourceName
const manifest = {
    build,
    lowCpu: experimental ? 1 : 0,
    protocol: 1,
    engineApi: 10,
    upstreamCommit: pin.commit,
    patchSha256: sha256(read(patch)),
    resources,
    source,
}
files['manifest.json'] = JSON.stringify(manifest, null, 2) + '\n'
files.SOURCE = [
    'Corresponding source: ' + sourceName,
    source,
    'For local builds use the adjacent source archive. See README.md.',
    'TinyASR: https://github.com/dkaraush/tinyasr/tree/' + pin.commit,
    'Local modifications: ' + patch + ' (SHA-256 ' + manifest.patchSha256 + ')',
    '',
].join('\n')
const result = await bundle({
    entryPoints: ['src/worker.ts'],
    bundle: true,
    format: 'esm',
    target: 'es2022',
    write: false,
    define: {BUILD: JSON.stringify(build), EXPERIMENT_LOW_CPU: JSON.stringify(experimental)},
    metafile: true,
    legalComments: 'none',
})
assert.equal(result.outputFiles.length, 1)
assert.equal(Object.values(result.metafile.outputs)[0].imports.length, 0)
files['worker.js'] = result.outputFiles[0].contents
for (const name of ['tinyasr.wasm', 'worker.js']) {
    const text = Buffer.from(files[name]).toString('latin1')
    assert(
        !text.includes(process.cwd()) && !/[a-z]:[\\/](Users|Projects)[\\/]|\/home\/[^/]+\//i.test(text),
        'local path in ' + name,
    )
}
const dir = destination + build
mkdirSync(dir + '/models', {recursive: true})
for (const [file, bytes] of Object.entries(files)) writeFileSync(dir + '/' + file, bytes)
archive(sourceName, sourceFiles, destination)
archive(
    'tinyasr-streaming-worker-' + build + '.zip',
    Object.fromEntries(Object.entries(files).map(([k, v]) => [build + '/' + k, v])),
    destination,
)
writeFileSync(destination + 'current', build)
console.log(dir)
