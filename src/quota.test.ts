import { assert, describe, test } from 'orca/testing'
import {
  DEFAULT_SETTINGS,
  computeQuotaTone,
  formatCountdown,
  formatStatusBarPresentation,
  formatSummaryMessage,
  parseSettings,
  parseSyntheticQuotas,
  type QuotaState
} from './quota'

const NOW = Date.parse('2026-12-02T22:36:00.000Z')

function hasFiveHour(value: object): boolean {
  return Object.prototype.hasOwnProperty.call(value, 'fiveHour')
}

describe('parseSyntheticQuotas', () => {
  test('parses live v2 response with planWeeklyLimit and search.hourly', () => {
    const snapshot = parseSyntheticQuotas(
      {
        subscription: {
          limit: 500,
          requests: 125,
          renewsAt: '2026-12-03T03:36:00.000Z'
        },
        search: {
          hourly: {
            limit: 250,
            requests: 10,
            renewsAt: '2026-12-02T23:36:00.000Z'
          }
        },
        planWeeklyLimit: {
          nextRegenAt: '2026-12-02T22:39:16.000Z',
          percentRemaining: 77.2296,
          nextRegenPercent: 2
        }
      },
      NOW
    )

    assert.equal(snapshot.fetchedAt, NOW)
    assert.equal(hasFiveHour(snapshot), false)

    assert.ok(snapshot.weekly)
    assert.equal(snapshot.weekly.source, 'planWeeklyLimit')
    assert.equal(snapshot.weekly.percentRemaining, 77.2296)
    assert.equal(snapshot.weekly.nextRegenPercent, 2)

    assert.ok(snapshot.searchHourly)
    assert.equal(snapshot.searchHourly.used, 10)
    assert.equal(snapshot.searchHourly.remaining, 240)
    assert.equal(snapshot.searchHourly.limit, 250)
    assert.equal(snapshot.searchHourly.percentRemaining, 96)
  })

  test('parses weeklyTokenLimit and freeToolCalls while ignoring the retired five-hour fields', () => {
    const snapshot = parseSyntheticQuotas(
      {
        rollingFiveHourLimit: {
          remaining: 45,
          max: 500,
          limited: true,
          nextTickAt: '2026-12-02T23:00:00.000Z',
          tickPercent: 10
        },
        weeklyTokenLimit: {
          percentRemaining: 84.5,
          maxCredits: 10000,
          remainingCredits: 8450,
          nextRegenAt: '2026-12-05T00:00:00.000Z'
        },
        freeToolCalls: {
          limit: 100,
          requests: 20,
          renewsAt: '2026-12-03T00:00:00.000Z'
        }
      },
      NOW
    )

    assert.equal(hasFiveHour(snapshot), false)
    assert.ok(snapshot.weekly)
    assert.equal(snapshot.weekly.source, 'weeklyTokenLimit')
    assert.equal(snapshot.weekly.remainingCredits, 8450)
    assert.equal(snapshot.weekly.maxCredits, 10000)

    assert.ok(snapshot.freeToolCalls)
    assert.equal(snapshot.freeToolCalls.used, 20)
    assert.equal(snapshot.freeToolCalls.remaining, 80)
  })

  test('throws when a response only carries the retired five-hour limit', () => {
    assert.throws(
      () => parseSyntheticQuotas({ subscription: { limit: 500, requests: 1 } }, NOW),
      /no recognized quota fields/
    )
    assert.throws(
      () => parseSyntheticQuotas({ rollingFiveHourLimit: { remaining: 1, max: 500 } }, NOW),
      /no recognized quota fields/
    )
    assert.throws(() => parseSyntheticQuotas({}), /no recognized quota fields/)
    assert.throws(() => parseSyntheticQuotas(null), /Unexpected response/)
  })
})

describe('formatStatusBarPresentation & tones', () => {
  const baseSnapshot = parseSyntheticQuotas(
    {
      subscription: { limit: 500, requests: 0, renewsAt: '2026-12-03T03:36:00.000Z' },
      search: { hourly: { limit: 250, requests: 3, renewsAt: '2026-12-02T23:36:00.000Z' } },
      planWeeklyLimit: {
        nextRegenAt: '2026-12-02T22:39:16.000Z',
        percentRemaining: 77.2296,
        nextRegenPercent: 2
      }
    },
    NOW
  )

  test('renders weekly and search percentages in the default displayMode', () => {
    const state: QuotaState = {
      configured: true,
      keySource: 'secret',
      status: 'ok',
      snapshot: baseSnapshot,
      error: null,
      errorKind: null,
      lastCheckedAt: NOW,
      settings: DEFAULT_SETTINGS
    }
    const bar = formatStatusBarPresentation(state, NOW)
    assert.equal(bar.text, 'Synthetic Wk 77% · Search 99%')
    assert.equal(bar.tone, 'neutral')
    assert.equal(bar.icon, 'gauge')
    assert.equal(/5h|5-hour|five-hour/i.test(bar.text), false)
    assert.equal(/5h|5-hour|five-hour/i.test(bar.tooltip), false)
    assert.match(bar.tooltip, /Weekly: 77\.2% remaining \(\+2% in 3m\)/)
    assert.match(bar.tooltip, /Search: 3 \/ 250 used \(98\.8% left\) · resets in 1h/)
  })

  test('supports both, weekly, and search display modes', () => {
    const make = (displayMode: 'both' | 'weekly' | 'search'): string =>
      formatStatusBarPresentation(
        {
          configured: true,
          keySource: 'secret',
          status: 'ok',
          snapshot: baseSnapshot,
          error: null,
          errorKind: null,
          lastCheckedAt: NOW,
          settings: { ...DEFAULT_SETTINGS, displayMode }
        },
        NOW
      ).text

    assert.equal(make('both'), 'Synthetic Wk 77% · Search 99%')
    assert.equal(make('weekly'), 'Synthetic Wk 77%')
    assert.equal(make('search'), 'Synthetic Search 99%')
  })

  test('falls back when one of the selected limits is absent', () => {
    const weeklyOnly = parseSyntheticQuotas(
      { planWeeklyLimit: { percentRemaining: 42 } },
      NOW
    )
    const searchOnly = parseSyntheticQuotas(
      { search: { hourly: { limit: 250, requests: 125 } } },
      NOW
    )
    const state = (snapshot: typeof weeklyOnly): QuotaState => ({
      configured: true,
      keySource: 'secret',
      status: 'ok',
      snapshot,
      error: null,
      errorKind: null,
      lastCheckedAt: NOW,
      settings: { ...DEFAULT_SETTINGS, displayMode: 'search' }
    })

    assert.equal(formatStatusBarPresentation(state(weeklyOnly), NOW).text, 'Synthetic Wk 42%')
    assert.equal(
      formatStatusBarPresentation(
        { ...state(searchOnly), settings: DEFAULT_SETTINGS },
        NOW
      ).text,
      'Synthetic Search 50%'
    )
  })

  test('applies warning and danger tones based on weekly and search thresholds', () => {
    const warnSnap = parseSyntheticQuotas(
      {
        search: { hourly: { limit: 250, requests: 200 } },
        planWeeklyLimit: { percentRemaining: 80 }
      },
      NOW
    )
    assert.equal(computeQuotaTone(warnSnap, DEFAULT_SETTINGS), 'warning')

    const dangerFromSearch = parseSyntheticQuotas(
      {
        search: { hourly: { limit: 250, requests: 240 } },
        planWeeklyLimit: { percentRemaining: 90 }
      },
      NOW
    )
    assert.equal(computeQuotaTone(dangerFromSearch, DEFAULT_SETTINGS), 'danger')

    const dangerSnap = parseSyntheticQuotas(
      { planWeeklyLimit: { percentRemaining: 8 } },
      NOW
    )
    assert.equal(computeQuotaTone(dangerSnap, DEFAULT_SETTINGS), 'danger')
  })

  test('formats unconfigured and auth error states cleanly', () => {
    const unconfigured = formatStatusBarPresentation(
      {
        configured: false,
        keySource: 'none',
        status: 'unconfigured',
        snapshot: null,
        error: null,
        errorKind: null,
        lastCheckedAt: null,
        settings: DEFAULT_SETTINGS
      },
      NOW
    )
    assert.equal(unconfigured.text, 'Synthetic: Set API key')
    assert.equal(unconfigured.tone, 'neutral')

    const authErr = formatStatusBarPresentation(
      {
        configured: true,
        keySource: 'secret',
        status: 'error',
        snapshot: baseSnapshot,
        error: 'Invalid Synthetic API key (HTTP 401)',
        errorKind: 'auth',
        lastCheckedAt: NOW,
        settings: DEFAULT_SETTINGS
      },
      NOW
    )
    assert.equal(authErr.text, 'Synthetic: Invalid key')
    assert.equal(authErr.tone, 'danger')
    assert.equal(authErr.icon, 'error')
  })

  test('maps retired display modes to the weekly and search default', () => {
    for (const legacy of ['fiveHour', 'requests']) {
      const parsed = parseSettings({ displayMode: legacy })
      assert.equal(parsed.displayMode, 'both')
    }
    const invalid = parseSettings({ displayMode: 'invalid' })
    assert.equal(invalid.displayMode, 'both')
  })

  test('summary message reports weekly and search without the retired five-hour limit', () => {
    const state: QuotaState = {
      configured: true,
      keySource: 'secret',
      status: 'ok',
      snapshot: baseSnapshot,
      error: null,
      errorKind: null,
      lastCheckedAt: NOW,
      settings: DEFAULT_SETTINGS
    }
    const summary = formatSummaryMessage(state, NOW)
    assert.match(summary, /Weekly: 77\.2% left \(regen in 3m\)/)
    assert.match(summary, /Search: 3\/250 \(98\.8% left\) \(resets in 1h\)/)
    assert.equal(/5h|5-hour|five-hour/i.test(summary), false)
  })

  test('formats countdown durations and clamps settings', () => {
    assert.equal(formatCountdown('2026-12-02T22:39:16.000Z', NOW), '3m')
    assert.equal(formatCountdown('2026-12-03T03:41:00.000Z', NOW), '5h 5m')
    assert.equal(formatCountdown('2026-12-02T22:35:00.000Z', NOW), 'now')

    const parsed = parseSettings({
      displayMode: 'invalid',
      pollIntervalSeconds: 2,
      warningThresholdPercent: 20,
      dangerThresholdPercent: 50,
      apiBaseUrl: 'https://api.synthetic.new///'
    })
    assert.equal(parsed.displayMode, 'both')
    assert.equal(parsed.pollIntervalSeconds, 15)
    assert.equal(parsed.dangerThresholdPercent, 20)
    assert.equal(parsed.apiBaseUrl, 'https://api.synthetic.new')
  })
})
