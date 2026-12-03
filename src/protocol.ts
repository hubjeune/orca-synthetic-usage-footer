import type { QuotaState } from './quota'

export {}

declare module 'orca' {
  interface PluginRequests {
    /** Current Synthetic usage state held by the worker. */
    'quota.getState': { output: QuotaState }
    /** Fetch fresh quotas from Synthetic right now and update the footer bar. */
    'quota.refresh': { output: QuotaState }
    /** Save the Synthetic API key in Orca's encrypted secrets and refresh immediately. */
    'auth.setApiKey': { input: { apiKey: string }; output: QuotaState }
    /** Remove the saved Synthetic API key from Orca's encrypted secrets. */
    'auth.clearApiKey': { output: QuotaState }
  }

  interface PluginPanelEvents {
    /** Pushed to open panels whenever quota state changes. */
    'quota.updated': QuotaState
  }
}
