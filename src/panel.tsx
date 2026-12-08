// Quota view: one card per Claude account, plus the management key field (the only place it is entered).
import {
  atom,
  Badge,
  Button,
  Callout,
  Card,
  Collapsible,
  Heading,
  Input,
  plugin,
  read,
  RelativeTime,
  Row,
  set,
  Stack,
  Text,
  Progress,
  type PanelContext
} from 'orca'
import type { AccountQuota, Window } from './quota'

type State = {
  configured: boolean
  status: 'unconfigured' | 'ok' | 'auth' | 'error'
  message: string | null
  keyringAvailable: boolean
  accounts: AccountQuota[]
  updatedAt: number | null
}

const info = atom<State | null>(null)
const draft = atom('draft', '')
const saving = atom(false)
const refreshing = atom(false)

const TONE = { unconfigured: 'neutral', ok: 'success', auth: 'danger', error: 'warning' } as const
const LABEL = { unconfigured: 'Not set up', ok: 'Connected', auth: 'Key refused', error: 'Error' } as const

async function load(): Promise<void> {
  set(info, await plugin.request('cpa.state'))
}

async function refresh(): Promise<void> {
  set(refreshing, true)
  try {
    await plugin.request('cpa.refresh')
  } finally {
    set(refreshing, false)
    await load()
  }
}

async function save(): Promise<void> {
  const key = read(draft)
  set(saving, true)
  try {
    await plugin.request('cpa.setKey', { key })
    set(draft, '')
  } finally {
    set(saving, false)
    await load()
  }
}

export function setup(ctx: PanelContext): void {
  ctx.subscriptions.push(plugin.on('cpa.changed', () => void load()))
  void load()
}

function WindowRow({ name, window }: { name: string; window: Window | null }) {
  if (!window) return <Text muted size="xs">{name}: no data</Text>
  return (
    <Stack gap="xs">
      <Row justify="between">
        <Text size="xs">
          {name}
          {window.resetsAt !== null && (
            <>
              {' · resets '}
              <RelativeTime at={window.resetsAt} muted />
            </>
          )}
        </Text>
        <Text size="xs" weight="semibold">{`${window.percent}%`}</Text>
      </Row>
      <Progress label={`${name} used`} labelHidden value={window.percent} />
    </Stack>
  )
}

function AccountCard({ account }: { account: AccountQuota }) {
  return (
    <Card title={account.email ?? account.label}>
      {account.error ? (
        <Callout tone="warning">{account.error}</Callout>
      ) : (
        <Stack gap="sm">
          <WindowRow name="5h" window={account.fiveHour} />
          <WindowRow name="Weekly" window={account.sevenDay} />
        </Stack>
      )}
    </Card>
  )
}

export default function Panel() {
  const state = read(info)
  const needsKey = !state?.configured || state.status === 'auth'
  return (
    <Stack gap="md">
      <Row justify="between">
        <Heading>Claude</Heading>
        <Row gap="xs">
          {state && <Badge tone={TONE[state.status]}>{LABEL[state.status]}</Badge>}
          <Button variant="ghost" size="xs" disabled={read(refreshing)} onPress={refresh}>
            Refresh
          </Button>
        </Row>
      </Row>
      {state?.updatedAt && (
        <Text muted size="xs">
          Updated <RelativeTime at={state.updatedAt} muted />
        </Text>
      )}
      {state?.message && <Text size="xs">{state.message}</Text>}
      {state?.accounts.map((a) => <AccountCard key={a.email ?? a.label} account={a} />)}
      {state && (
      <Collapsible title="Management key" defaultOpen={needsKey}>
        <Stack gap="sm">
          {state && !state.keyringAvailable && (
            <Text size="xs">No OS keyring is available, so Orca cannot store the management key.</Text>
          )}
          <Input
            label="Management key"
            labelHidden
            type="password"
            placeholder={state?.configured ? 'Saved. Type to replace' : 'Plaintext management key'}
            value={read(draft)}
            onChange={(v) => set(draft, v)}
            onSubmit={() => void save()}
          />
          <Button onPress={save} disabled={read(saving) || !read(draft).trim()}>
            Save key
          </Button>
          <Text muted size="xs">
            The key is sent only to the server URL set in this plugin's settings.
          </Text>
        </Stack>
      </Collapsible>
      )}
    </Stack>
  )
}
