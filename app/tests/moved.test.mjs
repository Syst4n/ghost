import { test } from 'node:test'
import assert from 'node:assert/strict'
import { movedKeys, onMoved, tellMoved } from '../src/lib/moved.ts'

test('a handed-over thread names the chat it left and the new one', () => {
  assert.deepEqual(movedKeys({ profile: 'chef', thread: 'a1', to: 'buyer~b2' }), { from: 'chef~a1', to: 'buyer~b2' })
  assert.deepEqual(movedKeys({ profile: 'chef', thread: null, to: 'buyer~b2' }), { from: 'chef', to: 'buyer~b2' })
  assert.equal(movedKeys({ profile: 'chef', thread: 'a1', to: 'buyer' }), undefined)
})

test('screens hear a move until they stop listening', () => {
  const heard = []
  const stop = onMoved((m) => heard.push(m.to))
  tellMoved({ from: 'chef', to: 'buyer~1' })
  stop()
  tellMoved({ from: 'chef', to: 'buyer~2' })
  assert.deepEqual(heard, ['buyer~1'])
})
