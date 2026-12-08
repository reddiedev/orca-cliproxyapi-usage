// CLIProxyAPI management client: lists Claude accounts and reads their Anthropic quota through the
// proxy, which calls Anthropic with each account's own token.

/** `until-key-changes`: the server refused the key; sending it again risks an IP ban. */
export type Pause = 'none' | 'until-key-changes'

export class ClientError extends Error {
  constructor(
    message: string,
    readonly pause: Pause = 'none'
  ) {
    super(message)
    this.name = 'ClientError'
  }
}

export type FetchLike = (
  url: string,
  init: { method: 'GET' | 'POST'; headers: Record<string, string>; body?: string; signal: AbortSignal; redirect: 'error' }
) => Promise<{ status: number; ok: boolean; text(): Promise<string> }>

const TIMEOUT_MS = 20_000
const MAX_BODY_CHARS = 8 * 1024 * 1024
const LOOPBACK = /^(localhost|127(?:\.\d{1,3}){3}|\[::1\])$/i

/** Plain http is accepted only for this computer, so the key never crosses a network unencrypted. */
export function normalizeBaseUrl(value: unknown): string {
  const text = typeof value === 'string' ? value.trim() : ''
  let url: URL
  try {
    url = new URL(text)
  } catch {
    throw new ClientError('Set the CLIProxyAPI URL in the plugin settings.')
  }
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && LOOPBACK.test(url.hostname))) {
    throw new ClientError('The CLIProxyAPI URL must use https://. Plain http:// is allowed only for localhost.')
  }
  const path = url.pathname.replace(/\/+$/, '').replace(/\/(v1|v0\/management|v8\/management)$/, '')
  return `${url.origin}${path}`
}

/** A 404 is returned as `null`. */
async function request(
  baseUrl: string,
  path: string,
  key: string,
  fetch: FetchLike,
  post?: unknown
): Promise<unknown | null> {
  let response: Awaited<ReturnType<FetchLike>>
  let text: string
  try {
    response = await fetch(`${baseUrl}${path}`, {
      method: post === undefined ? 'GET' : 'POST',
      headers: {
        Authorization: `Bearer ${key}`,
        Accept: 'application/json',
        ...(post === undefined ? {} : { 'Content-Type': 'application/json' })
      },
      body: post === undefined ? undefined : JSON.stringify(post),
      signal: AbortSignal.timeout(TIMEOUT_MS),
      redirect: 'error'
    })
    text = await response.text()
  } catch (error) {
    throw new ClientError(`Cannot reach ${baseUrl}: ${error instanceof Error ? error.message : String(error)}`)
  }
  if (text.length > MAX_BODY_CHARS) throw new ClientError('The server answer is too large.')
  if (response.status === 404) return null
  if (response.status === 401) throw new ClientError('The server refused the management key.', 'until-key-changes')
  if (!response.ok) throw new ClientError(`HTTP ${response.status} from ${baseUrl}: ${text.trim().slice(0, 200)}`)
  try {
    return JSON.parse(text)
  } catch {
    throw new ClientError('The server answer is not JSON.')
  }
}

/** First path that does not 404: servers before the v8 layout only know the v0 paths. */
async function requestFirst(paths: string[], baseUrl: string, key: string, fetch: FetchLike, post?: unknown) {
  for (const path of paths) {
    const body = await request(baseUrl, path, key, fetch, post)
    if (body !== null) return body
  }
  return null
}

export type ClaudeAccount = { authIndex: string; email: string | null }

export async function listClaudeAccounts(baseUrl: string, key: string, fetch: FetchLike): Promise<ClaudeAccount[]> {
  const body = await requestFirst(['/v8/management/credentials', '/v0/management/auth-files'], baseUrl, key, fetch)
  if (body === null) throw new ClientError(`No credentials endpoint at ${baseUrl}. Check the URL and the CLIProxyAPI version.`)
  const files = Array.isArray(body) ? body : (body as { files?: unknown }).files
  if (!Array.isArray(files)) throw new ClientError('The auth-files answer has no list of files.')
  const accounts: ClaudeAccount[] = []
  for (const f of files as Record<string, unknown>[]) {
    const type = typeof f?.type === 'string' ? f.type : typeof f?.provider === 'string' ? f.provider : ''
    const index = f?.auth_index ?? f?.authIndex
    if (type.toLowerCase() !== 'claude' || typeof index !== 'string' || !index) continue
    accounts.push({ authIndex: index, email: typeof f.email === 'string' && f.email ? f.email : null })
  }
  return accounts
}

const USAGE_URL = 'https://api.anthropic.com/api/oauth/usage'
const USAGE_HEADERS = {
  Authorization: 'Bearer $TOKEN$',
  Accept: 'application/json',
  'anthropic-beta': 'oauth-2025-04-20',
  'User-Agent': 'claude-cli/2.1.280 (external, cli)'
}

/** The proxy swaps `$TOKEN$` for the account's own token; the management key never reaches Anthropic. */
export async function fetchClaudeUsage(baseUrl: string, key: string, authIndex: string, fetch: FetchLike): Promise<unknown> {
  const answer = (await requestFirst(['/v8/management/requests/api-call', '/v0/management/api-call'], baseUrl, key, fetch, {
    auth_index: authIndex,
    method: 'GET',
    url: USAGE_URL,
    header: USAGE_HEADERS
  })) as { status_code?: number; body?: unknown } | null
  if (answer === null) throw new ClientError(`No api-call endpoint at ${baseUrl}. Check the CLIProxyAPI version.`)
  const status = Number(answer.status_code ?? 0)
  if (status < 200 || status >= 300) {
    const detail = typeof answer.body === 'string' ? answer.body : JSON.stringify(answer.body ?? '')
    throw new ClientError(`Anthropic answered HTTP ${status || '?'}: ${detail.slice(0, 160)}`)
  }
  if (typeof answer.body !== 'string') return answer.body
  try {
    return JSON.parse(answer.body)
  } catch {
    throw new ClientError('Anthropic answered with something that is not JSON.')
  }
}
