import {crc32, deflateRawSync} from 'node:zlib'
import {writeFileSync} from 'node:fs'
import {sha256} from './upstream.mjs'

// Deterministic ZIP32. All names are relative ASCII, UTC date 1980-01-01.
export function archive(file, entries, destination = 'dist/') {
    const local = [],
        central = []
    let offset = 0
    for (const [path, data] of Object.entries(entries).sort(([a], [b]) => (a < b ? -1 : 1))) {
        const name = Buffer.from(path)
        const bytes = Buffer.from(data)
        const compressed = deflateRawSync(bytes, {level: 6})
        const header = Buffer.alloc(30)
        header.writeUInt32LE(0x04034b50)
        header.writeUInt16LE(20, 4)
        header.writeUInt16LE(8, 8)
        header.writeUInt16LE(33, 12)
        header.writeUInt32LE(crc32(bytes), 14)
        header.writeUInt32LE(compressed.length, 18)
        header.writeUInt32LE(bytes.length, 22)
        header.writeUInt16LE(name.length, 26)
        local.push(header, name, compressed)
        const dir = Buffer.alloc(46)
        dir.writeUInt32LE(0x02014b50)
        dir.writeUInt16LE(20, 4)
        header.copy(dir, 6, 4)
        dir.writeUInt32LE(offset, 42)
        central.push(dir, name)
        offset += header.length + name.length + compressed.length
    }
    const end = Buffer.alloc(22)
    end.writeUInt32LE(0x06054b50)
    end.writeUInt16LE(central.length / 2, 8)
    end.writeUInt16LE(central.length / 2, 10)
    end.writeUInt32LE(
        central.reduce((n, b) => n + b.length, 0),
        12,
    )
    end.writeUInt32LE(offset, 16)
    const zip = Buffer.concat([...local, ...central, end])
    writeFileSync(destination + file, zip)
    writeFileSync(destination + file + '.sha256', sha256(zip) + '  ' + file + '\n')
}
