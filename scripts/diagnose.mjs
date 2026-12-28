import {copyFileSync, mkdirSync, readFileSync, writeFileSync} from 'node:fs'
import {dirname} from 'node:path'
import {execFileSync} from 'node:child_process'
import {root} from './upstream.mjs'
import pin from '../upstream.json' with {type: 'json'}

// A separate, non-distributable build. Only used in a one-session diagnostic.
const dir = '.work/diagnostic'
for (const path of Object.keys(pin.blobs).filter((s) => !s.startsWith('models/'))) {
    mkdirSync(dirname(dir + '/' + path), {recursive: true})
    copyFileSync(root + '/' + path, dir + '/' + path)
}
if (process.argv.includes('--patched')) {
    execFileSync('git', ['apply', '--directory=' + dir, 'patches/silence.patch'])
}
const path = dir + '/src/session.rs'
const src = readFileSync(path, 'utf8')
writeFileSync(
    path,
    src.replace(
        'self.display();\n    }\n}',
        'self.display();\n        RETAINED.store(self.aud.len(), Ordering::Relaxed);\n    }\n}',
    ) +
    '\nuse core::sync::atomic::{AtomicUsize, Ordering}; static RETAINED: AtomicUsize = AtomicUsize::new(0);\n#[allow(unsafe_code)]\n#[unsafe(no_mangle)] pub extern "C" fn diagnostic_retained() -> usize { RETAINED.load(Ordering::Relaxed) }\n',
)
copyFileSync('Cargo.lock', dir + '/web/wasm/Cargo.lock')
execFileSync(
    'cargo',
    [
        'build',
        '--manifest-path',
        dir + '/web/wasm/Cargo.toml',
        '--release',
        '--target',
        'wasm32-unknown-unknown',
        '--locked',
    ],
    {stdio: 'inherit', env: {...process.env, RUSTFLAGS: '-C target-feature=+simd128'}},
)
execFileSync(
    process.execPath,
    [
        'tests/memory.mjs',
        dir + '/web/wasm/target/wasm32-unknown-unknown/release/tinyasr_web.wasm',
        process.argv.includes('--patched') ? 'diagnostic-fixed' : 'diagnostic-original',
        '400',
    ],
    {stdio: 'inherit'},
)
