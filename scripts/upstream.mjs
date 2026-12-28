import {existsSync, mkdirSync, readFileSync, writeFileSync} from 'node:fs'
import {dirname} from 'node:path'
import {createHash} from 'node:crypto'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import pin from '../upstream.json' with {type: 'json'}

const models = {
    'models/en-ru-uk.tzf.gz': '5215d4e6c90b9c119f1267862d83833ba5b6ea9c28c5df4ebefe4265e26f2f53',
    'models/silero_vad.onnx.gz': '4f4fd094f7d05a852d037c5c190c91fd2c0b87047f4f788da63ad7322e7fbc13',
}
export const root = existsSync('vendor/tinyasr') ? 'vendor/tinyasr' : '.work/tinyasr'
export const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex')

async function obtain([name, hash]) {
    const file = root + '/' + name
    const verify = (bytes) =>
        createHash('sha1')
            .update('blob ' + bytes.length + '\0')
            .update(bytes)
            .digest('hex') === hash &&
        (!models[name] || sha256(bytes) === models[name])
    if (existsSync(file) && verify(readFileSync(file))) return
    if (root.startsWith('vendor/')) throw Error('Missing or modified source: ' + name)
    const url = 'https://raw.githubusercontent.com/dkaraush/tinyasr/' + pin.commit + '/' + name
    const {stdout} = await promisify(execFile)(
        'curl',
        ['-fsSL', '--max-time', '180', '--retry', '2', url],
        {encoding: 'buffer', maxBuffer: 64 * 1024 * 1024},
    )
    if (!verify(stdout)) throw Error('Wrong upstream blob: ' + name)
    mkdirSync(dirname(file), {recursive: true})
    writeFileSync(file, stdout)
}

export async function prepare() {
    const queue = Object.entries(pin.blobs)
    await Promise.all(
        Array.from({length: 5}, async () => {
            while (queue.length) await obtain(queue.shift())
        }),
    )
}

if (import.meta.main) await prepare()
