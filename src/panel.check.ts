import { defineCheck } from 'orca/testing'
import { DEFAULT_SETTINGS, type QuotaState } from './quota'

const NOW = Date.parse('2026-12-02T22:36:00.000Z')

const healthyState: QuotaState = {
  configured: true,
  keySource: 'secret',
  status: 'ok',
  snapshot: {
    fetchedAt: NOW,
    weekly: {
      source: 'planWeeklyLimit',
      percentRemaining: 77.2,
      nextRegenAt: '2026-12-02T22:39:16.000Z',
      nextRegenPercent: 2,
      remainingCredits: null,
      maxCredits: null
    },
    searchHourly: {
      used: 5,
      remaining: 245,
      limit: 250,
      percentRemaining: 98,
      renewsAt: '2026-12-02T23:36:00.000Z'
    },
    freeToolCalls: null
  },
  error: null,
  errorKind: null,
  lastCheckedAt: NOW,
  settings: DEFAULT_SETTINGS
}

const lowQuotaState: QuotaState = {
  ...healthyState,
  snapshot: {
    ...healthyState.snapshot!,
    weekly: {
      ...healthyState.snapshot!.weekly!,
      percentRemaining: 18.4
    },
    searchHourly: {
      ...healthyState.snapshot!.searchHourly!,
      used: 230,
      remaining: 20,
      percentRemaining: 8
    }
  }
}

const authErrorState: QuotaState = {
  configured: true,
  keySource: 'secret',
  status: 'error',
  snapshot: null,
  error: 'Invalid Synthetic API key (HTTP 401)',
  errorKind: 'auth',
  lastCheckedAt: NOW,
  settings: DEFAULT_SETTINGS
}

const unconfiguredState: QuotaState = {
  configured: false,
  keySource: 'none',
  status: 'unconfigured',
  snapshot: null,
  error: null,
  errorKind: null,
  lastCheckedAt: null,
  settings: DEFAULT_SETTINGS
}

export default defineCheck({
  unconfigured: {
    requests: {
      'quota.getState': unconfiguredState
    }
  },
  healthy: {
    requests: {
      'quota.getState': healthyState
    }
  },
  lowQuota: {
    requests: {
      'quota.getState': lowQuotaState
    }
  },
  authError: {
    requests: {
      'quota.getState': authErrorState
    }
  }
})
