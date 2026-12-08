import { assert, mockHost, mount, test } from 'orca/testing'
import * as panel from './panel'
import type { AccountQuota } from './quota'

type State = {
  configured: boolean
  status: 'unconfigured' | 'ok' | 'auth' | 'error'
  message: string | null
  keyringAvailable: boolean
  accounts: AccountQuota[]
  updatedAt: number | null
}
const state = (over: Partial<State> = {}): State => ({
  configured: false,
  status: 'unconfigured',
  message: null,
  keyringAvailable: true,
  accounts: [],
  updatedAt: null,
  ...over
})

test('typing a key and pressing Save sends it to the worker', async () => {
  const sent: string[] = []
  const host = mockHost({
    requests: {
      'cpa.state': () => state(),
      'cpa.setKey': ({ key }: { key: string }) => (sent.push(key), { saved: true })
    }
  })
  const view = await mount(panel, { host })
  await view.type({ role: 'textbox' }, 'my-secret')
  await view.press({ text: 'Save key' })
  assert.deepEqual(sent, ['my-secret'])
})

test('warns when the OS keyring is unavailable', async () => {
  const host = mockHost({ requests: { 'cpa.state': () => state({ keyringAvailable: false }) } })
  const view = await mount(panel, { host })
  assert.ok(view.find({ text: /keyring/i }))
})

test('shows the worker message when the key is refused', async () => {
  const host = mockHost({
    requests: { 'cpa.state': () => state({ configured: true, status: 'auth', message: 'The server refused the management key.' }) }
  })
  const view = await mount(panel, { host })
  assert.ok(view.find({ text: /refused the management key/ }))
})

const soon = Date.now() + 3 * 3600_000
const ark: AccountQuota = {
  label: 'acme',
  email: 'alice@acme.io',
  fiveHour: { percent: 17, resetsAt: soon },
  sevenDay: { percent: 37, resetsAt: soon + 24 * 3600_000 },
  error: null
}
const ok = { configured: true, status: 'ok' as const, updatedAt: Date.now() }

test('draws each account with its 5h and weekly percent used as progress bars', async () => {
  const host = mockHost({
    requests: { 'cpa.state': () => state({ ...ok, accounts: [ark, { ...ark, label: 'globex', email: 'alice@globex.dev', fiveHour: { percent: 25, resetsAt: soon }, sevenDay: { percent: 8, resetsAt: null } }] }) }
  })
  const view = await mount(panel, { host })
  const tree = JSON.stringify(view.tree())
  for (const email of ['alice@acme.io', 'alice@globex.dev']) assert.ok(tree.includes(email), email)
  for (const value of [17, 37, 25, 8]) assert.match(tree, new RegExp(`"type":"Progress"[^}]*"value":${value}\\b`))
  assert.ok(view.find({ text: '17%' }))
  assert.ok(view.find({ text: '37%' }))
})

test('an account that failed shows its error instead of bars', async () => {
  const bad: AccountQuota = { ...ark, fiveHour: null, sevenDay: null, error: 'Anthropic answered HTTP 429: slow down' }
  const host = mockHost({ requests: { 'cpa.state': () => state({ ...ok, accounts: [bad] }) } })
  const view = await mount(panel, { host })
  assert.ok(view.find({ text: /HTTP 429/ }))
})

test('Refresh asks the worker to poll now', async () => {
  let refreshed = 0
  const host = mockHost({
    requests: { 'cpa.state': () => state({ ...ok, accounts: [ark] }), 'cpa.refresh': () => (refreshed++, { refreshed: true }) }
  })
  const view = await mount(panel, { host })
  await view.press({ text: 'Refresh' })
  assert.equal(refreshed, 1)
})
