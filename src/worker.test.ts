import { createServer } from 'node:http'
import { assert, mockHost, mountWorker, test } from 'orca/testing'
import * as main from './worker'

type Bar = { text?: string; tone?: string; tooltip?: string }
type Answer = [number, string]
type Route = (req: { method: string; path: string; body: Record<string, unknown> }) => Answer

const FILES = {
  files: [
    { auth_index: 'a1', type: 'claude', email: 'alice@acme.io' },
    { auth_index: 'a2', type: 'claude', email: 'alice@globex.dev' }
  ]
}
const usage = (five: number, week: number) => ({
  five_hour: { utilization: five, resets_at: '2099-01-01T00:00:00Z' },
  seven_day: { utilization: week, resets_at: '2099-01-02T00:00:00Z' }
})
const apiCall = (body: unknown, status = 200): Answer => [200, JSON.stringify({ status_code: status, body: JSON.stringify(body) })]
/** The healthy proxy: two accounts, quota per account. */
const healthy: Route = ({ path, body }) => {
  if (path === '/v8/management/credentials') return [200, JSON.stringify(FILES)]
  if (path === '/v8/management/requests/api-call') return body.auth_index === 'a1' ? apiCall(usage(87, 64)) : apiCall(usage(75, 92))
  return [404, '']
}

type Ctx = {
  hits: string[]
  bar: () => Bar
  refresh: () => Promise<unknown>
  setKey: (key: string) => Promise<unknown>
  request: (name: 'cpa.state' | 'cpa.refresh') => Promise<unknown>
}

/** Runs `body` against a real loopback server; always closes the server and the worker. */
async function withWorker(route: () => Route, keyOrigin: 'own' | 'other' | null, body: (c: Ctx) => Promise<void>) {
  const hits: string[] = []
  const server = createServer((req, res) => {
    let raw = ''
    req.on('data', (chunk) => (raw += chunk ?? ''))
    req.on('end', () => {
      hits.push(req.url ?? '')
      const [status, text] = route()({ method: req.method ?? 'GET', path: req.url ?? '', body: raw ? JSON.parse(raw) : {} })
      res.writeHead(status).end(text)
    })
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const baseUrl = `http://127.0.0.1:${(server.address() as { port: number }).port}`
  const origin = keyOrigin === 'other' ? 'http://127.0.0.1:1' : baseUrl
  const secrets: Record<string, string> = keyOrigin ? { managementKey: JSON.stringify({ origin, key: 'secret' }) } : {}
  const host = mockHost({ settings: { baseUrl }, secrets })
  const worker = await mountWorker(main, { host })
  try {
    await body({
      hits,
      bar: () => host.calls.filter((c) => c.method === 'statusBar.update').at(-1)?.params as Bar,
      refresh: () => worker.command('cpa.refresh'),
      setKey: (key) => worker.request('cpa.setKey', { key }),
      request: (name) => worker.request(name)
    })
  } finally {
    await worker.deactivate().catch(() => {})
    server.close()
    server.closeAllConnections()
  }
}

test('without a key it asks for one and makes no request', () =>
  withWorker(() => healthy, null, async (c) => {
    await c.refresh()
    assert.match(c.bar().tooltip ?? '', /management key/i)
    assert.equal(c.hits.length, 0)
  }))

test('shows each account with its 5h and weekly percent used', () =>
  withWorker(() => healthy, 'own', async (c) => {
    await c.refresh()
    assert.equal(c.bar().text, 'CPA acme 87% 5h · 64% wk | globex 75% 5h · 92% wk')
    assert.equal(c.bar().tone, 'neutral')
    assert.match(c.bar().tooltip ?? '', /alice@globex\.dev/)
  }))

test('one account failing upstream does not blank the others', () =>
  withWorker(
    () => (r) => (r.path.endsWith('api-call') && r.body.auth_index === 'a2' ? apiCall('slow down', 429) : healthy(r)),
    'own',
    async (c) => {
      await c.refresh()
      assert.equal(c.bar().text, 'CPA acme 87% 5h · 64% wk | globex ?')
      assert.equal(c.bar().tone, 'warning')
      assert.match(c.bar().tooltip ?? '', /429/)
    }
  ))

test('a refused key turns danger and is not sent again', () =>
  withWorker(() => () => [401, 'no'], 'own', async (c) => {
    await c.refresh()
    await c.refresh()
    assert.equal(c.bar().tone, 'danger')
    assert.equal(c.hits.length, 1)
  }))

test('a server error warns, then recovers on the next poll', () => {
  let ok = false
  return withWorker(() => (r) => (ok ? healthy(r) : [500, 'boom']), 'own', async (c) => {
    await c.refresh()
    assert.equal(c.bar().tone, 'warning')
    ok = true
    await c.refresh()
    assert.equal(c.bar().tone, 'neutral')
    assert.match(c.bar().text ?? '', /^CPA acme 87% 5h/)
  })
})

test('saving a new key clears the refused state and polls again', () => {
  let accept = false
  return withWorker(() => (r) => (accept ? healthy(r) : [401, 'no']), 'own', async (c) => {
    await c.refresh()
    assert.equal(c.bar().tone, 'danger')
    accept = true
    await c.setKey('new-key')
    assert.equal(c.bar().tone, 'neutral')
    assert.match(c.bar().text ?? '', /87% 5h/)
  })
})

test('no Claude accounts says so instead of showing nothing', () =>
  withWorker(() => () => [200, JSON.stringify({ files: [{ auth_index: 'g', type: 'gemini' }] })], 'own', async (c) => {
    await c.refresh()
    assert.match(c.bar().tooltip ?? '', /No Claude accounts/)
  }))

test('a key saved for another origin is never sent', () =>
  withWorker(() => healthy, 'other', async (c) => {
    await c.refresh()
    assert.equal(c.hits.length, 0)
  }))

test('the panel can read every account and ask for a refresh', () =>
  withWorker(() => healthy, 'own', async (c) => {
    await c.refresh()
    const state = (await c.request('cpa.state')) as { accounts: { label: string; fiveHour: { percent: number } }[]; updatedAt: number | null }
    assert.deepEqual(state.accounts.map((a) => [a.label, a.fiveHour.percent]), [['acme', 87], ['globex', 75]])
    assert.ok(state.updatedAt)
    const before = c.hits.length
    await c.request('cpa.refresh')
    assert.ok(c.hits.length > before)
  }))
