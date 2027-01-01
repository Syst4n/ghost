import test from 'node:test'
import assert from 'node:assert/strict'
import { groupSkills, skillCount, skillTitle } from '../src/lib/skills.ts'
import { logoSite, whoLine } from '../src/lib/connectors.ts'
import { EYE_ROOM, PATHS, SHAPES } from '../src/lib/avatarShapes.ts'

const skill = (name, extra = {}) => ({ name, description: '', source: 'bot', category: '', path: name, ...extra })

test('what a bot learned comes first, what came with Hermes by purpose', () => {
  const groups = groupSkills([skill('docx', { builtin: true, category: 'productivity' }), skill('arxiv', { builtin: true, category: 'research', on: false }),
    skill('odd', { builtin: true, category: 'x' }), skill('gaming-mode'), skill('humanizer', { source: 'shared' })], 'Ghost')
  assert.deepEqual(groups.map((g) => g.title), ["Ghost's own", 'Shared by every bot', 'Documents and daily work', 'Research', 'Other'])
  assert.equal(skillTitle('document-to-action-items'), 'Document to action items')
  assert.equal(skillCount(groups[3].skills), '1 skill, 1 off')
  assert.deepEqual(groupSkills([skill('gaming-mode'), skill('docx')], 'Ghost', 'gaming mode').flatMap((g) => g.skills.map((s) => s.name)), ['gaming-mode'])
})

test('a logo only for a known name or the server\'s own site', () => {
  assert.equal(logoSite('google-workspace'), 'google.com')
  assert.equal(logoSite('GitHub'), 'github.com')
  assert.equal(logoSite('my-clinic'), undefined)
  assert.equal(logoSite('my-clinic', 'clinic.example'), 'clinic.example')
})

test('the line names who uses a connector', () => {
  const row = (on) => ({ name: 'x', bots: on.map((v, i) => ({ profile: `b${i}`, signedIn: true, on: v })) })
  assert.equal(whoLine(row([true, false]), (p) => p), 'On for b0')
  assert.equal(whoLine(row([false]), (p) => p), 'Off for every bot')
  assert.equal(whoLine(row([true, true, true, true, false]), (p) => p), 'On for b0, b1 and 2 more')
})

test('every bot shape says how far its eyes may move', () => {
  assert.deepEqual(Object.keys(EYE_ROOM).sort(), [...SHAPES].sort())
  assert.equal(Object.keys(PATHS).length, 26)
})
