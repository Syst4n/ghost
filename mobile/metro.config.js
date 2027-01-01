// Metro for the iPhone app. The web/PC app's pure TypeScript (chat reducer, demo data, shared types,
// mascot shapes) lives in ../app/src and is imported through the @shared alias, so Metro has to watch it.
const path = require('path')
const { getDefaultConfig } = require('expo/metro-config')

const config = getDefaultConfig(__dirname)
const shared = path.resolve(__dirname, '../app/src')
config.watchFolders = [...(config.watchFolders ?? []), shared]
config.resolver.nodeModulesPaths = [path.resolve(__dirname, 'node_modules')]
// A package a shared file imports (zustand) always comes from this app. Looked up from the file's own folder it can be
// found in app/node_modules, and with it a second React: the app then closes as soon as it opens (30 Dec 2026).
const here = path.join(__dirname, 'package.json')
config.resolver.resolveRequest = (context, name, platform) => {
  const fromShared = context.originModulePath.startsWith(shared + path.sep)
  const isPackage = !name.startsWith('.') && !path.isAbsolute(name)
  return context.resolveRequest(fromShared && isPackage ? { ...context, originModulePath: here } : context, name, platform)
}
module.exports = config
