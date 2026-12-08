// Reads each Claude account's 5-hour and weekly quota through CLIProxyAPI and keeps one status bar
// item current. Orca keeps this worker running while the plugin is enabled.
import type { JsonValue, OrcaWorkerApi } from 'orca/worker'
import { ClientError, fetchClaudeUsage, listClaudeAccounts, normalizeBaseUrl } from './client'
import { accountLabels, barText, parseUsage, tooltip, type AccountQuota } from './quota'

const KEY_SECRET = 'managementKey'

type Credentials = { origin: string; key: string; refused?: true }
type Status = 'unconfigured' | 'ok' | 'auth' | 'error'
type Tone = 'neutral' | 'warning' | 'danger'

const clamp = (v: JsonValue | undefined, fallback: number, min: number, max: number) =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, Math.round(v))) : fallback
const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e))

function parseCredentials(raw: string | null): Credentials | null {
  if (!raw) return null
  try {
    const v = JSON.parse(raw) as Partial<Credentials>
    return typeof v.origin === 'string' && typeof v.key === 'string' ? (v as Credentials) : null
  } catch {
    return null
  }
}

let stopTimer: (() => void) | null = null

export default async function activate(orca: OrcaWorkerApi): Promise<void> {
  let accounts: AccountQuota[] = []
  let updatedAt: number | null = null
  let status: Status = 'unconfigured'
  let message: string | null = null
  let running: Promise<void> | null = null
  let timer: ReturnType<typeof setTimeout> | null = null
  let stopped = false

  const show = (text: string, tone: Tone, tip: string) =>
    orca.host.call('statusBar.update', { id: 'usage', text, tone, tooltip: tip })

  const fail = async (next: Status, tone: Tone, text: string) => {
    status = next
    message = text
    await show('CPA', tone, text)
    orca.panels.post('cpa.changed', { status })
  }

  async function poll(): Promise<void> {
    let baseUrl: string
    try {
      baseUrl = normalizeBaseUrl(await orca.settings.get('baseUrl'))
    } catch (e) {
      return fail('error', 'warning', messageOf(e))
    }
    const creds = parseCredentials(await orca.secrets.get(KEY_SECRET))
    if (!creds) return fail('unconfigured', 'neutral', 'CLIProxyAPI: enter the management key in the CLIProxyAPI panel.')
    if (creds.origin !== baseUrl) {
      return fail('unconfigured', 'neutral', `The saved management key is for ${creds.origin}. Save it again for ${baseUrl}.`)
    }
    if (creds.refused) {
      return fail('auth', 'danger', 'The server refused the management key. Save a new key to resume.')
    }
    try {
      const found = await listClaudeAccounts(baseUrl, creds.key, fetch)
      const labels = accountLabels(found.map((a) => a.email))
      accounts = []
      for (const [i, account] of found.entries()) {
        const base = { label: labels[i], email: account.email }
        try {
          const windows = parseUsage(await fetchClaudeUsage(baseUrl, creds.key, account.authIndex, fetch))
          accounts.push({ ...base, ...windows, error: null })
        } catch (e) {
          if (e instanceof ClientError && e.pause === 'until-key-changes') throw e
          accounts.push({ ...base, fiveHour: null, sevenDay: null, error: messageOf(e) })
        }
      }
      status = 'ok'
      message = null
      updatedAt = Date.now()
      await show(barText(accounts), accounts.some((a) => a.error) ? 'warning' : 'neutral', tooltip(accounts, Date.now()))
      orca.panels.post('cpa.changed', { status })
    } catch (e) {
      if (e instanceof ClientError && e.pause === 'until-key-changes') {
        await orca.secrets.set(KEY_SECRET, JSON.stringify({ ...creds, refused: true }))
        return fail('auth', 'danger', e.message + ' Polling is paused until you save a new key.')
      }
      return fail('error', 'warning', messageOf(e))
    }
  }

  const refresh = (): Promise<void> => {
    running ??= poll().finally(() => {
      running = null
    })
    return running
  }

  async function schedule(): Promise<void> {
    if (stopped) return
    const seconds = clamp(await orca.settings.get('pollSeconds'), 300, 60, 3600)
    timer = setTimeout(async () => {
      await refresh().catch((e) => orca.log(messageOf(e)))
      void schedule()
    }, seconds * 1000)
  }

  const summaryText = async () => {
    await refresh()
    return tooltip(accounts, Date.now())
  }

  orca.commands.register('cpa.refresh', refresh)
  orca.commands.register('cpa.summary', summaryText)
  orca.panels.handle('cpa.state', async () => ({
    configured: parseCredentials(await orca.secrets.get(KEY_SECRET)) !== null,
    status,
    message,
    keyringAvailable: (await orca.host.call('secrets.protection', {})).status !== 'unavailable',
    accounts,
    updatedAt
  }))
  orca.panels.handle('cpa.refresh', async () => {
    await refresh()
    return { refreshed: true }
  })
  orca.panels.handle('cpa.setKey', async ({ key }) => {
    const trimmed = key.trim()
    if (!trimmed) return { saved: false }
    const origin = normalizeBaseUrl(await orca.settings.get('baseUrl'))
    await orca.secrets.set(KEY_SECRET, JSON.stringify({ origin, key: trimmed }))
    await refresh()
    return { saved: true }
  })
  orca.settings.onDidChange(() => void refresh().catch((e) => orca.log(messageOf(e))))

  stopTimer = () => {
    stopped = true
    if (timer) clearTimeout(timer)
  }
  await refresh()
  void schedule()
}

export function deactivate(): void {
  stopTimer?.()
  stopTimer = null
}
