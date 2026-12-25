import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
registerHooks({ resolve: (s, c, next) => next(s.startsWith('./') && !/\.\w+$/.test(s) ? `${s}.ts` : s, c) })
const { fromDraft, needsCheck, newAnswers, scheduleLine, testLines, toDraft } = await import('../src/lib/botMaker.ts')

const card = { name: 'Plants', role: 'Plant care', group: 'Home', owns: ['watering plants', 'plant food'], never: ['recipes (Chef)'], hands_to: { chef: 'food' },
  examples: ['water the fern', 'is the cactus dry'], persona: 'You care for plants.', schedule: [{ title: 'Water', cron: '0 9 * * 1', what: 'say what to water' }, { title: 'Food', cron: '0 9 1 * *', what: 'plant food' }] }

// An untouched card comes back the same, and needs no second test.
assert.deepEqual(fromDraft(card, toDraft(card)), card)
assert.equal(needsCheck(card, fromDraft(card, toDraft(card))), false)

// Edited lines, bullets and empty lines; a schedule switched off is left out.
const edited = fromDraft(card, { ...toDraft(card), owns: '- watering plants\n\n • repotting ', on: [true, false] })
assert.deepEqual(edited.owns, ['watering plants', 'repotting'])
assert.deepEqual(edited.schedule.map((s) => s.title), ['Water'])
assert.equal(needsCheck(card, edited), true)
assert.equal(needsCheck(card, { ...card, persona: 'x', never: [] }), false)

// Answers that match the guesses cost no second model call.
const qs = [{ ask: 'Indoor?', options: ['Yes', 'No'], guess: 'Yes' }, { ask: 'Garden?', options: ['Yes', 'No'], guess: 'No' }]
assert.equal(newAnswers(qs, []), null)
assert.equal(newAnswers(qs, ['Yes', 'No']), null)
assert.deepEqual(newAnswers(qs, ['No']), [{ ask: 'Indoor?', answer: 'No' }, { ask: 'Garden?', answer: 'No' }])

// The test in words.
assert.deepEqual(testLines({ reaches: 8, of: 10, takes: [], dropped: [] }), [])
assert.match(testLines({ reaches: 8, of: 10, takes: [{ bot: 'chef', name: 'Chef', text: 'grow basil' }], dropped: [] })[0], /“grow basil” \(Chef\)/)
assert.equal(testLines({ reaches: 2, of: 10, takes: [], dropped: [{ bot: 'chef', name: 'Chef', text: 'basil' }] }).length, 2)
assert.match(testLines(null)[0], /could not run/)
assert.equal(scheduleLine(card.schedule[0]).startsWith('Water · '), true)
assert.doesNotMatch(scheduleLine(card.schedule[0]), /\*/)
console.log('ok')
