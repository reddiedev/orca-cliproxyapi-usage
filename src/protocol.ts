// The panel <-> worker contract: src/panel.tsx and src/worker.ts both read it.
import type { AccountQuota } from './quota'

export {}

declare module 'orca' {
  interface PluginRequests {
    'cpa.state': {
      output: {
        configured: boolean
        status: 'unconfigured' | 'ok' | 'auth' | 'error'
        message: string | null
        keyringAvailable: boolean
        accounts: AccountQuota[]
        updatedAt: number | null
      }
    }
    'cpa.refresh': { output: { refreshed: boolean } }
    'cpa.setKey': { input: { key: string }; output: { saved: boolean } }
  }
  interface PluginPanelEvents {
    'cpa.changed': { status: 'unconfigured' | 'ok' | 'auth' | 'error' }
  }
}
