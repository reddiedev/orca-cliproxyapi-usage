// Mock data for `orca-ide plugin check` and `orca-ide plugin shot . --scenario <name>`. Not real accounts.
import { defineCheck } from 'orca/testing'

const H = 3600_000
const now = Date.now()
const win = (percent: number, hours: number) => ({ percent, resetsAt: now + hours * H })
const base = { configured: true, status: 'ok', message: null, keyringAvailable: true, updatedAt: now - 60_000 }

export default defineCheck({
  quota: {
    requests: {
      'cpa.state': () => ({
        ...base,
        accounts: [
          { label: 'alice', email: 'alice@reddietest.dev', fiveHour: win(17, 3.5), sevenDay: win(37, 30), error: null },
          { label: 'bob', email: 'bob@reddietest.dev', fiveHour: win(62, 1.2), sevenDay: win(48, 96), error: null },
          { label: 'carol', email: 'carol@reddietest.dev', fiveHour: win(94, 0.4), sevenDay: win(81, 52), error: null },
          { label: 'dave', email: 'dave@reddietest.dev', fiveHour: null, sevenDay: null, error: 'Anthropic answered HTTP 429: rate limited' }
        ]
      })
    }
  }
})
