// Values that belong to one PC (the hub's Tailscale address the iPhone app checks for updates) live in app.local.json,
// which is not in git, so a build for another person's computer never carries this one's address.
const fs = require('fs')
const path = require('path')

module.exports = ({ config }) => {
  const file = path.join(__dirname, 'app.local.json')
  const local = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {}
  // A friend's own build sets its own bundle id here (ios.bundleIdentifier): Apple gives each id to one team only.
  return { ...config, ...local, ios: { ...config.ios, ...(local.ios || {}) }, updates: { ...config.updates, ...(local.updates || {}) } }
}