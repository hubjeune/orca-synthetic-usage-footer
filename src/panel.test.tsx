import { assert, mockHost, mount, test } from 'orca/testing'
import * as panel from './panel'
import { DEFAULT_SETTINGS, type QuotaState } from './quota'

const NOW = Date.parse('2026-12-02T22:36:00.000Z')

const sampleOkState: QuotaState = {
  configured: true,
  keySource: 'secret',
  status: 'ok',
  snapshot: {
    fetchedAt: NOW,
    fiveHour: {
      source: 'subscription',
      used: 25,
      remaining: 475,
      limit: 500,
      percentRemaining: 95,
      limited: false,
      renewsAt: '2026-12-03T03:36:00.000Z',
      tickPercent: null
    },
    weekly: {
      source: 'planWeeklyLimit',
      percentRemaining: 77.2,
      nextRegenAt: '2026-12-02T22:39:16.000Z',
      nextRegenPercent: 2,
      remainingCredits: null,
      maxCredits: null
    },
    searchHourly: {
      used: 4,
      remaining: 246,
      limit: 250,
      percentRemaining: 98.4,
      renewsAt: '2026-12-02T23:36:00.000Z'
    },
    freeToolCalls: null
  },
  error: null,
  errorKind: null,
  lastCheckedAt: NOW,
  settings: DEFAULT_SETTINGS
}

test('guides user to enter an API key when unconfigured and saves it', async () => {
  let savedKey = ''
  const unconfigured: QuotaState = {
    configured: false,
    keySource: 'none',
    status: 'unconfigured',
    snapshot: null,
    error: null,
    errorKind: null,
    lastCheckedAt: null,
    settings: DEFAULT_SETTINGS
  }

  const host = mockHost({
    requests: {
      'quota.getState': () => unconfigured,
      'auth.setApiKey': ({ apiKey }) => {
        savedKey = apiKey
        return sampleOkState
      }
    }
  })

  const view = await mount(panel, { host })
  assert.ok(view.find({ text: /No Synthetic API key/ }))

  await view.type({ label: 'Synthetic API key' }, 'syn_my_secret_key')
  await view.press({ text: 'Save API Key' })

  assert.equal(savedKey, 'syn_my_secret_key')
  assert.ok(view.find({ text: /77\.2% remaining/ }))
  assert.ok(view.find({ text: /95% remaining/ }))
  assert.deepEqual(view.errors, [])
  assert.deepEqual(view.refusals, [])
  await view.unmount()
})

test('renders quotas and updates on refresh and worker push events', async () => {
  let refreshed = false
  const host = mockHost({
    requests: {
      'quota.getState': () => sampleOkState,
      'quota.refresh': () => {
        refreshed = true
        return {
          ...sampleOkState,
          snapshot: {
            ...sampleOkState.snapshot!,
            weekly: {
              ...sampleOkState.snapshot!.weekly!,
              percentRemaining: 64.5
            }
          }
        }
      }
    }
  })

  const view = await mount(panel, { host })
  assert.ok(view.find({ text: /77\.2% remaining/ }))

  await view.press({ label: 'Refresh Synthetic usage' })
  assert.equal(refreshed, true)
  assert.ok(view.find({ text: /64\.5% remaining/ }))

  await view.post('quota.updated', {
    ...sampleOkState,
    snapshot: {
      ...sampleOkState.snapshot!,
      weekly: {
        ...sampleOkState.snapshot!.weekly!,
        percentRemaining: 50
      }
    }
  })
  assert.ok(view.find({ text: /50% remaining/ }))
  assert.deepEqual(view.errors, [])
  assert.deepEqual(view.refusals, [])
  await view.unmount()
})
