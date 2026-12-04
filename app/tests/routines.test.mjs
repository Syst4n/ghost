import { describeWhen } from '../src/lib/routines.ts'
import assert from 'node:assert/strict'
import { test } from 'node:test'

test('schedules read as words', () => {
  for (const [from, to] of [
    ['0 9 12 * *', 'Monthly on the 12th at 9:00 AM'], ['0 9 22 * *', 'Monthly on the 22nd at 9:00 AM'],
    ['0 7 * * *', 'Every day at 7:00 AM'], ['0 20 * * 1-5', 'Monday to Friday at 8:00 PM'], ['0 9 * * 1', 'Every Monday at 9:00 AM'],
    ['30 8,18 * * *', 'Every day at 8:30 AM and 6:30 PM'], ['*/15 * * * *', 'Every 15 minutes'], ['0 */2 * * *', 'Every 2 hours'],
    ['every 1h', 'Every hour'], ['every 30m', 'Every 30 minutes'], ['0 9 3 3 *', 'Every year on 3 Mar at 9:00 AM'],
    ['once at 2026-12-01 09:00', 'Once on 1 Dec 2026 at 9:00 AM'], ['0 9 L * *', '0 9 L * *'], ['in 20 minutes', 'in 20 minutes'],
  ]) assert.equal(describeWhen(from), to, from)
})
