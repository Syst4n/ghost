import test from 'node:test'
import assert from 'node:assert/strict'
import { layerMove } from '../src/lib/layerMove.ts'

const chef = { kind: 'chat', profile: 'chef' }
const buyer = { kind: 'chat', profile: 'buyer' }
const search = { kind: 'search' }

test('a chat comes in from the side when nothing is open', () => {
  assert.equal(layerMove(null, chef, false), 'enter')
  assert.equal(layerMove(null, chef, true), 'enter')
})

test('another bot tapped while a chat is leaving comes in as a new chat', () => {
  assert.equal(layerMove(chef, buyer, true), 'enter')
  assert.equal(layerMove(search, chef, true), 'enter')
  assert.equal(layerMove(chef, search, true), 'enter')
})

test('the same bot tapped while its chat is leaving turns the chat round', () => {
  assert.equal(layerMove(chef, { ...chef, find: 'egg' }, true), 'return')
  assert.equal(layerMove(search, search, true), 'return')
})

test('a chat opened over one that stays open takes its place', () => {
  assert.equal(layerMove(chef, buyer, false), 'swap')
  assert.equal(layerMove(search, chef, false), 'swap')
})
