import { assert, describe, test } from 'orca/testing'
import {
  DEFAULT_SETTINGS,
  computeQuotaTone,
  formatCountdown,
  formatStatusBarPresentation,
  parseSettings,
  parseSyntheticQuotas,
  type QuotaState
} from './quota'

const NOW = Date.parse('2026-12-02T22:36:00.000Z')

describe('parseSyntheticQuotas', () => {
  test('parses live v2 response with subscription, planWeeklyLimit, and search.hourly', () => {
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
    assert.ok(snapshot.fiveHour)
    assert.equal(snapshot.fiveHour.source, 'subscription')
    assert.equal(snapshot.fiveHour.used, 125)
    assert.equal(snapshot.fiveHour.remaining, 375)
    assert.equal(snapshot.fiveHour.limit, 500)
    assert.equal(snapshot.fiveHour.percentRemaining, 75)
    assert.equal(snapshot.fiveHour.limited, false)

    assert.ok(snapshot.weekly)
    assert.equal(snapshot.weekly.source, 'planWeeklyLimit')
    assert.equal(snapshot.weekly.percentRemaining, 77.2296)
    assert.equal(snapshot.weekly.nextRegenPercent, 2)

    assert.ok(snapshot.searchHourly)
    assert.equal(snapshot.searchHourly.used, 10)
    assert.equal(snapshot.searchHourly.remaining, 240)
    assert.equal(snapshot.searchHourly.limit, 250)
  })

  test('parses legacy rollingFiveHourLimit, weeklyTokenLimit, and freeToolCalls', () => {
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

    assert.ok(snapshot.fiveHour)
    assert.equal(snapshot.fiveHour.source, 'rollingFiveHourLimit')
    assert.equal(snapshot.fiveHour.used, 455)
    assert.equal(snapshot.fiveHour.remaining, 45)
    assert.equal(snapshot.fiveHour.limited, true)

    assert.ok(snapshot.weekly)
    assert.equal(snapshot.weekly.source, 'weeklyTokenLimit')
    assert.equal(snapshot.weekly.remainingCredits, 8450)
    assert.equal(snapshot.weekly.maxCredits, 10000)

    assert.ok(snapshot.freeToolCalls)
    assert.equal(snapshot.freeToolCalls.used, 20)
    assert.equal(snapshot.freeToolCalls.remaining, 80)
  })

  test('throws on unrecognized payloads', () => {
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

  test('renders both 5h and weekly percentages in default displayMode', () => {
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
    assert.equal(bar.text, 'Synthetic 5h 100% · Wk 77%')
    assert.equal(bar.tone, 'neutral')
    assert.equal(bar.icon, 'gauge')
    assert.match(bar.tooltip, /5h Window: 0 \/ 500 used \(100% left\) · renews in 5h/)
    assert.match(bar.tooltip, /Weekly: 77\.2% remaining \(\+2% in 3m\)/)
    assert.match(bar.tooltip, /Search \(hourly\): 3 \/ 250 used/)
  })

  test('supports requests, weekly, and fiveHour display modes', () => {
    const make = (displayMode: 'both' | 'weekly' | 'fiveHour' | 'requests'): string =>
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

    assert.equal(make('weekly'), 'Synthetic Wk 77%')
    assert.equal(make('fiveHour'), 'Synthetic 5h 100%')
    assert.equal(make('requests'), 'Synthetic 0/500 · Wk 77%')
  })

  test('applies warning and danger tones based on thresholds', () => {
    const warnSnap = parseSyntheticQuotas(
      {
        subscription: { limit: 500, requests: 400 },
        planWeeklyLimit: { percentRemaining: 80 }
      },
      NOW
    )
    assert.equal(computeQuotaTone(warnSnap, DEFAULT_SETTINGS), 'warning')

    const dangerSnap = parseSyntheticQuotas(
      {
        subscription: { limit: 500, requests: 0 },
        planWeeklyLimit: { percentRemaining: 8 }
      },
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
