import {execFileSync} from 'node:child_process'

function npm(...args) {
    execFileSync(process.execPath, [process.env.npm_execpath, ...args], {stdio: 'inherit'})
}

npm('ci', '--ignore-scripts', '--no-fund', '--no-audit')
npm('run', 'typecheck')
npm('test')
npm('run', 'build')
