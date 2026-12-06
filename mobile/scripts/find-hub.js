#!/usr/bin/env node
// Finds the Ghost Bot hub this iPhone app should take its updates from, and writes it to app.local.json (not in git).
//
// The app's update address is built into the app, so a build without it can never update over the air. On 23 Nov 2026
// the address moved out of app.json (no personal details in GitHub), and a Mac build without app.local.json got a
// placeholder: every update after that failed with "Update didn't finish" (Owner, 24 Nov). Now the build looks for the
// hub itself: GROOVE_UPDATE_URL if set, else every computer on your Tailscale network (this Mac included) is asked for
// the hub's update address, and the first one that answers is used. No hub found: the build stops instead of shipping
// an app that can't update.
const fs = require('fs')
const path = require('path')
const { execFileSync } = require('child_process')

const root = path.join(__dirname, '..')
const localFile = path.join(root, 'app.local.json')
const app = JSON.parse(fs.readFileSync(path.join(root, 'app.json'), 'utf8')).expo
const runtime = app.runtimeVersion

function readLocal() {
  try { return JSON.parse(fs.readFileSync(localFile, 'utf8')) } catch { return {} }
}

// curl, not Node's fetch: curl trusts the computer's own certificates like the iPhone does, while Node's built-in
// list can lack the newest Let's Encrypt roots that Tailscale's certificates chain to (UNABLE_TO_GET_ISSUER_CERT).
async function answers(url) {
  try {
    execFileSync('curl', ['-sf', '-o', process.platform === 'win32' ? 'NUL' : '/dev/null', '-m', '8',
      '-H', 'expo-platform: ios', '-H', `expo-runtime-version: ${runtime}`, '-H', 'expo-protocol-version: 1', url],
    { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
}

function tailnetNames() {
  const bins = ['tailscale', '/Applications/Tailscale.app/Contents/MacOS/Tailscale', '/usr/local/bin/tailscale', '/opt/homebrew/bin/tailscale', 'C:\\Program Files\\Tailscale\\tailscale.exe']
  for (const bin of bins) {
    try {
      const status = JSON.parse(execFileSync(bin, ['status', '--json'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }))
      const peers = Object.values(status.Peer || {}).filter((p) => p.Online && p.OS !== 'iOS' && p.OS !== 'android')
      return [status.Self, ...peers].map((p) => (p && p.DNSName || '').replace(/\.$/, '')).filter(Boolean)
    } catch { /* try the next place Tailscale lives */ }
  }
  return []
}

async function main() {
  const local = readLocal()
  const candidates = [
    process.env.GROOVE_UPDATE_URL,
    local.updates && local.updates.url,
    ...tailnetNames().map((name) => `https://${name}:8443/api/phone-update/manifest`),
  ].filter((u) => u && !u.includes('YOUR-PC'))
  for (const url of [...new Set(candidates)]) {
    if (await answers(url)) {
      fs.writeFileSync(localFile, JSON.stringify({ ...local, updates: { ...(local.updates || {}), url } }, null, 2) + '\n')
      console.log(`Updates will come from ${url}`)
      return
    }
  }
  console.error('Could not find your Ghost Bot hub on Tailscale, so the app would never get updates.\n' +
    'Turn on Tailscale on this Mac and on the PC that runs the hub, then run this again.\n' +
    'Or set it yourself: GROOVE_UPDATE_URL=https://<pc>.<tailnet>.ts.net:8443/api/phone-update/manifest npm run iphone')
  process.exit(1)
}

main()
