// Makes the two downloads: dist/chrome (Chrome, Edge, Brave...) and dist/firefox, each also as a .zip.
// Usage: node build.mjs      Chrome and Edge can also load the extension/ folder as it is, without building.
import { cpSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { crc32, deflateRawSync } from 'node:zlib'

const here = dirname(fileURLToPath(import.meta.url))
const source = join(here, 'extension')
const dist = join(here, 'dist')
const version = JSON.parse(readFileSync(join(source, 'manifest.json'), 'utf8')).version
if (JSON.parse(readFileSync(join(here, 'firefox-manifest.json'), 'utf8')).version !== version) throw new Error('The two manifests have different versions.')

const files = (dir) => readdirSync(dir).sort().flatMap((n) => (statSync(join(dir, n)).isDirectory() ? files(join(dir, n)) : [join(dir, n)]))

/** A plain .zip with fixed dates, so the same source always gives the same file. */
function zip(dir) {
  const parts = []
  const index = []
  let at = 0
  for (const file of files(dir)) {
    const name = Buffer.from(relative(dir, file).replaceAll('\\', '/'))
    const data = readFileSync(file)
    const packed = deflateRawSync(data, { level: 9 })
    const meta = Buffer.alloc(26)
    meta.writeUInt16LE(20, 0)
    meta.writeUInt16LE(0x0800, 2)
    meta.writeUInt16LE(8, 4)
    meta.writeUInt16LE(0, 6)
    meta.writeUInt16LE(0x5a21, 8)
    meta.writeUInt32LE(crc32(data), 10)
    meta.writeUInt32LE(packed.length, 14)
    meta.writeUInt32LE(data.length, 18)
    meta.writeUInt16LE(name.length, 22)
    const head = Buffer.concat([Buffer.from('PK\x03\x04', 'latin1'), meta, name])
    const entry = Buffer.alloc(14)
    entry.writeUInt32LE(at, 10)
    index.push(Buffer.concat([Buffer.from('PK\x01\x02\x14\x00', 'latin1'), meta, entry, name]))
    parts.push(head, packed)
    at += head.length + packed.length
  }
  const list = Buffer.concat(index)
  const end = Buffer.alloc(22)
  end.write('PK\x05\x06', 0, 'latin1')
  end.writeUInt16LE(index.length, 8)
  end.writeUInt16LE(index.length, 10)
  end.writeUInt32LE(list.length, 12)
  end.writeUInt32LE(at, 16)
  return Buffer.concat([...parts, list, end])
}

rmSync(dist, { recursive: true, force: true })
for (const kind of ['chrome', 'firefox']) {
  const out = join(dist, kind)
  mkdirSync(out, { recursive: true })
  cpSync(source, out, { recursive: true })
  if (kind === 'firefox') cpSync(join(here, 'firefox-manifest.json'), join(out, 'manifest.json'))
  const name = `ghost-bot-browser-control-${kind}-${version}.zip`
  writeFileSync(join(dist, name), zip(out))
  console.log(name)
}
