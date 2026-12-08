// Pure quota logic: Anthropic usage windows in, status bar text and tooltip out. No Orca or network.

export type Window = { percent: number; resetsAt: number | null }
export type AccountQuota = {
  label: string
  email: string | null
  fiveHour: Window | null
  sevenDay: Window | null
  error: string | null
}

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

function parseWindow(raw: unknown): Window | null {
  if (!raw || typeof raw !== 'object') return null
  const w = raw as Record<string, unknown>
  if (typeof w.utilization !== 'number' || !Number.isFinite(w.utilization)) return null
  const at = typeof w.resets_at === 'string' ? Date.parse(w.resets_at) : Number.NaN
  return {
    percent: Math.min(100, Math.max(0, Math.round(w.utilization))),
    resetsAt: Number.isFinite(at) ? at : null
  }
}

export function parseUsage(body: unknown): { fiveHour: Window | null; sevenDay: Window | null } {
  const b = body && typeof body === 'object' ? (body as Record<string, unknown>) : {}
  return { fiveHour: parseWindow(b.five_hour), sevenDay: parseWindow(b.seven_day) }
}

/** Local part of the email, or its domain's first label when local parts collide. */
export function accountLabels(emails: (string | null)[]): string[] {
  const local = emails.map((e) => e?.split('@')[0] ?? null)
  return emails.map((email, i) => {
    if (!email) return `account ${i + 1}`
    const clash = local.filter((l) => l === local[i]).length > 1
    return clash ? (email.split('@')[1]?.split('.')[0] ?? email) : (local[i] as string)
  })
}

const pct = (w: Window | null, unit: string) => (w ? `${w.percent}% ${unit}` : `? ${unit}`)

export function barText(accounts: AccountQuota[]): string {
  if (!accounts.length) return 'CPA'
  const parts = accounts.map((a) =>
    a.error || (!a.fiveHour && !a.sevenDay) ? `${a.label} ?` : `${a.label} ${pct(a.fiveHour, '5h')} · ${pct(a.sevenDay, 'wk')}`
  )
  return `CPA ${parts.join(' | ')}`
}

function resetIn(w: Window, now: number): string {
  if (w.resetsAt === null) return ''
  const left = Math.max(0, w.resetsAt - now)
  if (left >= DAY) return ` · resets in ${Math.floor(left / DAY)}d ${Math.floor((left % DAY) / HOUR)}h`
  return ` · resets in ${Math.floor(left / HOUR)}h ${Math.floor((left % HOUR) / MINUTE)}m`
}

const line = (name: string, w: Window | null, now: number) =>
  w ? `  ${name}: ${w.percent}% used${resetIn(w, now)}` : `  ${name}: no data`

export function tooltip(accounts: AccountQuota[], now: number): string {
  if (!accounts.length) return 'No Claude accounts found in CLIProxyAPI.'
  return accounts
    .map((a) => {
      const head = a.email ? `${a.label} (${a.email})` : a.label
      return a.error ? `${head}\n  ${a.error}` : [head, line('5h', a.fiveHour, now), line('Week', a.sevenDay, now)].join('\n')
    })
    .join('\n')
}
