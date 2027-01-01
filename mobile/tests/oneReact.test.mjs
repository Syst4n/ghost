import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

const mobile = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const { resolver } = createRequire(import.meta.url)('../metro.config.js')
/** Where Metro is told to look from, for `name` imported by `file`. */
const lookedUpFrom = (file, name) => resolver.resolveRequest({ originModulePath: file, resolveRequest: (context) => context.originModulePath }, name, 'ios')

test('a package imported by a shared file comes from this app, so there is one React', () => {
  const shared = path.resolve(mobile, '../app/src/lib/approvalStore.ts')
  assert.equal(lookedUpFrom(shared, 'zustand'), path.join(mobile, 'package.json'))
  assert.equal(lookedUpFrom(shared, 'react/jsx-runtime'), path.join(mobile, 'package.json'))
  assert.equal(lookedUpFrom(shared, './approvals'), shared)
  const own = path.join(mobile, 'src/lib/approvals.ts')
  assert.equal(lookedUpFrom(own, 'react'), own)
})
