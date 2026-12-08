import { assert, test } from 'orca/testing'
import { accountLabels, barText, parseUsage, tooltip, type AccountQuota } from './quota'

const HOUR = 3600_000
const now = Date.parse('2026-12-09T03:00:00Z')
const usage = {
  five_hour: { utilization: 87, resets_at: '2026-12-09T07:00:00Z' },
  seven_day: { utilization: 64.4, resets_at: '2026-12-12T08:00:00Z' }
}
const acct = (over: Partial<AccountQuota> = {}): AccountQuota => ({
  label: 'acme',
  email: 'alice@acme.io',
  fiveHour: { percent: 87, resetsAt: now + 4 * HOUR },
  sevenDay: { percent: 64, resetsAt: now + 3 * 24 * HOUR + 5 * HOUR },
  error: null,
  ...over
})

test('parses both windows and rounds the percent', () => {
  assert.deepEqual(parseUsage(usage), {
    fiveHour: { percent: 87, resetsAt: Date.parse('2026-12-09T07:00:00Z') },
    sevenDay: { percent: 64, resetsAt: Date.parse('2026-12-12T08:00:00Z') }
  })
})

test('a missing or malformed window is null and never throws', () => {
  assert.deepEqual(parseUsage({ five_hour: { utilization: 'x' } }), { fiveHour: null, sevenDay: null })
  assert.deepEqual(parseUsage(null), { fiveHour: null, sevenDay: null })
  assert.deepEqual(parseUsage('nope'), { fiveHour: null, sevenDay: null })
})

test('clamps percent to 0..100 and tolerates a missing reset time', () => {
  const w = parseUsage({ five_hour: { utilization: 140 }, seven_day: { utilization: -3, resets_at: null } })
  assert.deepEqual(w, { fiveHour: { percent: 100, resetsAt: null }, sevenDay: { percent: 0, resetsAt: null } })
})

test('labels use the local part, or the domain when local parts collide', () => {
  assert.deepEqual(accountLabels(['a@x.io', 'b@y.dev']), ['a', 'b'])
  assert.deepEqual(accountLabels(['alice@acme.io', 'alice@globex.dev']), ['acme', 'globex'])
  assert.deepEqual(accountLabels([null, 'a@x.io']), ['account 1', 'a'])
})

test('bar text shows every account, a failed one as ?', () => {
  const second = acct({ label: 'globex', fiveHour: { percent: 75, resetsAt: null }, sevenDay: { percent: 92, resetsAt: null } })
  assert.equal(barText([acct(), second]), 'CPA acme 87% 5h · 64% wk | globex 75% 5h · 92% wk')
  assert.equal(barText([acct(), acct({ label: 'globex', fiveHour: null, sevenDay: null, error: 'boom' })]), 'CPA acme 87% 5h · 64% wk | globex ?')
  assert.equal(barText([]), 'CPA')
})

test('tooltip lists each account with percent used and time to reset', () => {
  const text = tooltip([acct()], now)
  assert.match(text, /acme \(alice@acme\.io\)/)
  assert.match(text, /5h: 87% used · resets in 4h/)
  assert.match(text, /Week: 64% used · resets in 3d 5h/)
  assert.match(tooltip([acct({ error: 'HTTP 429' })], now), /HTTP 429/)
})
