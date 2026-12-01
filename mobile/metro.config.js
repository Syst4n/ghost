// Metro for the iPhone app. The web/PC app's pure TypeScript (chat reducer, demo data, shared types,
// mascot shapes) lives in ../app/src and is imported through the @shared alias, so Metro has to watch it.
const path = require('path')
const { getDefaultConfig } = require('expo/metro-config')

const config = getDefaultConfig(__dirname)
const shared = path.resolve(__dirname, '../app/src')
config.watchFolders = [...(config.watchFolders ?? []), shared]
// The shared files import no packages; if one ever does, it resolves from this app's node_modules.
config.resolver.nodeModulesPaths = [path.resolve(__dirname, 'node_modules')]
module.exports = config
