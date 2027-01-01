/** The id of the iPhone to read from, out of `xcrun devicectl list devices --json-output <file>`: one on a cable first. */
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

export function pickIphone(list) {
  const phones = (list.result?.devices ?? []).filter((d) => d.hardwareProperties?.deviceType === 'iPhone' &&
    d.hardwareProperties?.reality !== 'virtual' && d.connectionProperties?.pairingState !== 'unpaired')
  return (phones.find((d) => d.connectionProperties?.transportType === 'wired') ?? phones[0])?.identifier ?? ''
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) console.log(pickIphone(JSON.parse(readFileSync(process.argv[2], 'utf8'))))
