import { assert, test } from 'orca/testing'
import { ClientError, fetchClaudeUsage, listClaudeAccounts, normalizeBaseUrl, type FetchLike } from './client'

type Call = { url: string; method: string; headers: Record<string, string>; body?: string; redirect: string }
const fake = (...answers: [number, string][]) => {
  const calls: Call[] = []
  const fetch: FetchLike = async (url, init) => {
    calls.push({ url, method: init.method, headers: init.headers, body: init.body, redirect: init.redirect })
    const [status, body] = answers[Math.min(calls.length - 1, answers.length - 1)]
    return { status, ok: status >= 200 && status < 300, text: async () => body }
  }
  return { fetch, calls }
}
const isClientError = (e: unknown) => e instanceof ClientError
const BASE = 'http://127.0.0.1:8317'
const FILES = {
  files: [
    { auth_index: 'a1', type: 'claude', email: 'alice@acme.io' },
    { auth_index: 'g1', type: 'gemini', email: 'x@y.z' },
    { type: 'claude', email: 'noindex@y.z' },
    { auth_index: 'a2', type: 'Claude', email: null }
  ]
}

test('lists only Claude accounts that have an auth_index, sending the bearer key', async () => {
  const f = fake([200, JSON.stringify(FILES)])
  const accounts = await listClaudeAccounts(BASE, 'k1', f.fetch)
  assert.deepEqual(accounts, [
    { authIndex: 'a1', email: 'alice@acme.io' },
    { authIndex: 'a2', email: null }
  ])
  assert.equal(f.calls[0].url, `${BASE}/v8/management/credentials`)
  assert.equal(f.calls[0].headers.Authorization, 'Bearer k1')
  assert.equal(f.calls[0].redirect, 'error')
})

test('falls back to the v0 paths on a 404', async () => {
  const list = fake([404, ''], [200, JSON.stringify(FILES)])
  assert.equal((await listClaudeAccounts(BASE, 'k', list.fetch)).length, 2)
  assert.equal(list.calls[1].url, `${BASE}/v0/management/auth-files`)
  const call = fake([404, ''], [200, JSON.stringify({ status_code: 200, body: { five_hour: { utilization: 1 } } })])
  await fetchClaudeUsage(BASE, 'k', 'a1', call.fetch)
  assert.equal(call.calls[1].url, `${BASE}/v0/management/api-call`)
})

test('accepts a bare array of auth files', async () => {
  const f = fake([200, JSON.stringify(FILES.files)])
  assert.equal((await listClaudeAccounts(BASE, 'k', f.fetch)).length, 2)
})

test('asks the proxy to call the Anthropic usage endpoint with the account token placeholder', async () => {
  const usage = { five_hour: { utilization: 5 } }
  const f = fake([200, JSON.stringify({ status_code: 200, header: {}, body: JSON.stringify(usage) })])
  assert.deepEqual(await fetchClaudeUsage(BASE, 'k', 'a1', f.fetch), usage)
  const call = f.calls[0]
  assert.equal(call.method, 'POST')
  assert.equal(call.url, `${BASE}/v8/management/requests/api-call`)
  const sent = JSON.parse(call.body ?? '{}')
  assert.equal(sent.auth_index, 'a1')
  assert.equal(sent.method, 'GET')
  assert.equal(sent.url, 'https://api.anthropic.com/api/oauth/usage')
  assert.equal(sent.header.Authorization, 'Bearer $TOKEN$')
})

test('accepts an already-parsed upstream body', async () => {
  const usage = { seven_day: { utilization: 9 } }
  const f = fake([200, JSON.stringify({ status_code: 200, body: usage })])
  assert.deepEqual(await fetchClaudeUsage(BASE, 'k', 'a1', f.fetch), usage)
})

test('an upstream error status becomes a ClientError that names it', async () => {
  const f = fake([200, JSON.stringify({ status_code: 429, body: 'slow down' })])
  await assert.rejects(fetchClaudeUsage(BASE, 'k', 'a1', f.fetch), (e: unknown) => isClientError(e) && /429/.test((e as Error).message))
})

test('a 401 from the proxy stops after one request and says to wait for a new key', async () => {
  const f = fake([401, 'no'])
  await assert.rejects(listClaudeAccounts(BASE, 'bad', f.fetch), (e: unknown) => isClientError(e) && (e as ClientError).pause === 'until-key-changes')
  assert.equal(f.calls.length, 1)
})

test('a missing endpoint and a non-JSON answer are ClientErrors', async () => {
  await assert.rejects(listClaudeAccounts(BASE, 'k', fake([404, '']).fetch), isClientError)
  await assert.rejects(listClaudeAccounts(BASE, 'k', fake([200, '<html>']).fetch), isClientError)
})

test('normalizes pasted URLs', () => {
  assert.equal(normalizeBaseUrl('http://127.0.0.1:8317/v1/'), 'http://127.0.0.1:8317')
  assert.equal(normalizeBaseUrl('https://proxy.example.com/v8/management'), 'https://proxy.example.com')
})

test('refuses plain http for a remote host and empty values', () => {
  assert.throws(() => normalizeBaseUrl('http://example.com'), isClientError)
  assert.throws(() => normalizeBaseUrl(''), isClientError)
})
