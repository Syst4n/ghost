import test from 'node:test'
import assert from 'node:assert/strict'
import { emptyFieldHeight } from '../src/lib/fieldHeight.ts'

test('an empty message box is one line, whatever stood in it before', () => {
  assert.equal(emptyFieldHeight('', 1), 36)
  assert.equal(emptyFieldHeight('', 0.8), 36)
})
test('larger system text keeps its line whole', () => assert.equal(emptyFieldHeight('', 1.5), 47))
test('with text in it the field grows by itself', () => assert.equal(emptyFieldHeight('a\nb', 1), undefined))
