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

  test('drops invalid event fields without losing otherwise valid quota values or inventing countdowns', () => {
    const invalid = [
      null, undefined, 0, '0', '1700000000000', '', ' ', 'syn_dummy_timestamp_marker',
      '2026', '2026-12-02', '12/02/2026', 'Wed, 02 Dec 2026 22:39:16 GMT',
      '2026-12-02T22:39:16', '2026-12-02T22:39Z', '2026-12-02 22:39:16Z',
      '2026-12-02T22:39:16.Z', '2026-12-02T22:39:16.000Z\n', ' 2026-12-02T22:39:16Z',
      '2026-12-02T22:39:16Z syn_dummy_timestamp_marker',
      '2026-02-29T22:39:16Z', '1900-02-29T22:39:16Z', '2026-04-31T22:39:16Z',
      '2026-00-02T22:39:16Z', '2026-13-02T22:39:16Z', '2026-12-00T22:39:16Z',
      '2026-12-32T22:39:16Z', '2026-12-02T24:00:00Z', '2026-12-02T22:60:00Z',
      '2026-12-02T22:39:61Z', '2026-12-02T22:39:16+24:00', '2026-12-02T22:39:16-01:60',
      '2026-12-02T22:39:16+0100', {}, ['2026-12-02T22:39:16Z']
    ]
    for (const event of invalid) {
      for (const source of ['planWeeklyLimit', 'weeklyTokenLimit']) {
        const snapshot = parseSyntheticQuotas({
          [source]: { percentRemaining: 77.2, nextRegenAt: event },
          search: { hourly: { limit: 250, requests: 3, renewsAt: event } },
          freeToolCalls: { limit: 100, requests: 20, renewsAt: event }
        }, NOW)
        assert.equal(snapshot.weekly!.percentRemaining, 77.2)
        assert.equal(snapshot.searchHourly!.percentRemaining, 98.8)
        assert.equal(snapshot.weekly!.nextRegenAt, null)
        assert.equal(snapshot.searchHourly!.renewsAt, null)
        assert.equal(snapshot.freeToolCalls!.renewsAt, null)
        assert.equal(JSON.stringify(snapshot).includes('syn_dummy_timestamp_marker'), false)
        const presentation = formatStatusBarPresentation({
          configured: true, keySource: 'secret', status: 'ok', snapshot,
          error: null, errorKind: null, lastCheckedAt: NOW, settings: DEFAULT_SETTINGS
        }, NOW)
        assert.equal(presentation.text, 'Synthetic Wk 77% | Search 99%')
        assert.equal(/regen|reset|now/.test(presentation.tooltip), false)
        if (typeof event === 'string') assert.equal(formatCountdown(event, NOW), null)
      }
    }
  })

  test('retains valid zoned API instants with offsets, fractional precision and real calendar dates', () => {
    for (const [event, normalized, countdown] of [
      ['2026-12-02T22:39:16Z', '2026-12-02T22:39:16Z', '3m'],
      ['2026-12-02T22:39:16.1Z', '2026-12-02T22:39:16.1Z', '3m'],
      ['2026-12-02T22:39:16.123456789Z', '2026-12-02T22:39:16.123456789Z', '3m'],
      ['2026-12-03T04:09:16.288+05:30', '2026-12-03T04:09:16.288+05:30', '3m'],
      ['2026-12-02T18:36:00.123456-05:00', '2026-12-02T18:36:00.123456-05:00', '1h'],
      ['2026-12-02t22:39:16.000z', '2026-12-02T22:39:16.000Z', '3m'],
      ['2026-12-02T22:36:30+00:00', '2026-12-02T22:36:30+00:00', '<1m'],
      ['2025-09-21T14:36:14.288Z', '2025-09-21T14:36:14.288Z', 'now'],
      ['2000-02-29T12:00:00Z', '2000-02-29T12:00:00Z', 'now'],
      ['2024-02-29T12:00:00Z', '2024-02-29T12:00:00Z', 'now']
    ]) {
      const snapshot = parseSyntheticQuotas({
        planWeeklyLimit: { percentRemaining: 77.2, nextRegenAt: event },
        search: { hourly: { limit: 250, requests: 3, renewsAt: event } },
        freeToolCalls: { limit: 100, requests: 20, renewsAt: event }
      }, NOW)
      assert.equal(snapshot.weekly!.nextRegenAt, normalized)
      assert.equal(snapshot.searchHourly!.renewsAt, normalized)
      assert.equal(snapshot.freeToolCalls!.renewsAt, normalized)
      assert.equal(formatCountdown(snapshot.weekly!.nextRegenAt, NOW), countdown)
    }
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
    assert.equal(bar.text, 'Synthetic Wk 77% · 3m | Search 99% · 1h')
    assert.equal(bar.tone, 'neutral')
    assert.equal(bar.icon, 'gauge')
    assert.equal(/[▰▱]|regen|reset|remaining|left/.test(bar.text), false)
    assert.equal(/5h|5-hour|five-hour/i.test(bar.text), false)
    assert.equal(/5h|5-hour|five-hour/i.test(bar.tooltip), false)
    assert.match(bar.tooltip, /Weekly: 77\.2% remaining · regen \+2% in 3m \(may be partial\)/)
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

    assert.equal(make('both'), 'Synthetic Wk 77% · 3m | Search 99% · 1h')
    assert.equal(make('weekly'), 'Synthetic Wk 77% · 3m')
    assert.equal(make('search'), 'Synthetic Search 99% · 1h')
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
        { ...state(searchOnly), settings: { ...DEFAULT_SETTINGS, displayMode: 'weekly' } },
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

  const readyState = (raw: unknown): QuotaState => ({
    configured: true,
    keySource: 'secret',
    status: 'ok',
    snapshot: parseSyntheticQuotas(raw, NOW),
    error: null,
    errorKind: null,
    lastCheckedAt: NOW,
    settings: DEFAULT_SETTINGS
  })

  test('shows remaining percentages without bars, including clamped limits', () => {
    for (const percent of [0, 0.1, 50, 100]) {
      const state = readyState({ planWeeklyLimit: { percentRemaining: percent } })
      assert.equal(formatStatusBarPresentation(state, NOW).text, `Synthetic Wk ${percent}%`)
    }
    const overLimit = readyState({
      planWeeklyLimit: { percentRemaining: 150 },
      search: { hourly: { limit: 250, requests: 300 } }
    })
    assert.equal(
      formatStatusBarPresentation(overLimit, NOW).text,
      'Synthetic Wk 100% | Search 0%'
    )
  })

  test('a zero search limit shows zero remaining and stays finite, including when requests are zero', () => {
    for (const requests of [0, 10]) {
      const state = readyState({ search: { hourly: { limit: 0, requests } } })
      const presentation = formatStatusBarPresentation(state, NOW)
      assert.equal(presentation.text, 'Synthetic Search 0%')
      assert.equal(presentation.tone, 'danger')
      assert.equal(state.snapshot!.searchHourly!.percentRemaining, 0)
    }
  })

  test('omits missing and invalid times without deriving them from polling or retired limits', () => {
    const state = readyState({
      planWeeklyLimit: { percentRemaining: 50, nextRegenAt: 'invalid' },
      search: { hourly: { limit: 100, requests: 50 } },
      subscription: { limit: 500, requests: 1, renewsAt: '2026-12-03T03:36:00.000Z' }
    })
    assert.equal(
      formatStatusBarPresentation(state, NOW).text,
      'Synthetic Wk 50% | Search 50%'
    )
    assert.equal(
      formatStatusBarPresentation({
        ...state,
        settings: { ...DEFAULT_SETTINGS, pollIntervalSeconds: 3600 }
      }, NOW).text,
      formatStatusBarPresentation(state, NOW).text
    )
    const freeOnly = readyState({ freeToolCalls: { limit: 100, requests: 10 } })
    assert.equal(formatStatusBarPresentation(freeOnly, NOW).text, 'Synthetic OK')
  })

  test('countdowns advance from API event times without assuming quotas replenish', () => {
    const state = readyState({
      planWeeklyLimit: { percentRemaining: 50, nextRegenAt: '2026-12-02T22:39:16.000Z' },
      search: { hourly: { limit: 100, requests: 50, renewsAt: '2026-12-02T22:36:30.000Z' } }
    })
    assert.equal(
      formatStatusBarPresentation(state, NOW).text,
      'Synthetic Wk 50% · 3m | Search 50% · <1m'
    )
    assert.equal(
      formatStatusBarPresentation(state, NOW + 60_000).text,
      'Synthetic Wk 50% · 2m | Search 50% · now'
    )
    assert.equal(
      formatStatusBarPresentation(state, NOW + 4 * 60_000).text,
      'Synthetic Wk 50% · now | Search 50% · now'
    )
  })

  test('uses the leading time unit in the footer and finer detail in the tooltip', () => {
    const state = readyState({
      planWeeklyLimit: { percentRemaining: 0.1, nextRegenAt: '2026-12-05T01:36:00.000Z' },
      search: { hourly: { limit: 100, requests: 1, renewsAt: '2026-12-03T00:41:00.000Z' } }
    })
    const presentation = formatStatusBarPresentation(state, NOW)
    assert.equal(presentation.text, 'Synthetic Wk 0.1% · 2d | Search 99% · 2h')
    assert.match(presentation.tooltip, /regen in 2d 3h/)
    assert.match(presentation.tooltip, /may be partial/)
    assert.match(presentation.tooltip, /resets in 2h 5m/)
  })

  test('keeps cached percentages with a stale warning and replaces them on authentication failure', () => {
    const state = readyState({ planWeeklyLimit: { percentRemaining: 50 } })
    const stale = formatStatusBarPresentation({
      ...state, status: 'error', errorKind: 'network', error: 'Offline'
    }, NOW)
    assert.equal(stale.text, 'Synthetic Wk 50% !')
    assert.equal(stale.tone, 'warning')
    assert.match(stale.tooltip, /Last refresh failed: Offline/)
    const auth = formatStatusBarPresentation({
      ...state, status: 'error', errorKind: 'auth', error: 'Invalid key'
    }, NOW)
    assert.equal(auth.text, 'Synthetic: Invalid key')
    assert.equal(formatStatusBarPresentation({ ...state, status: 'loading', snapshot: null }, NOW).text, 'Synthetic …')
  })

  test('bounds every uncached error tooltip while retaining its action guidance', () => {
    for (const errorKind of ['auth', 'rate_limit', 'network', 'http', null] as const) {
      const state: QuotaState = {
        ...readyState({ planWeeklyLimit: { percentRemaining: 50 } }),
        snapshot: null,
        status: 'error',
        errorKind,
        error: 'Long diagnostic '.repeat(30)
      }
      const presentation = formatStatusBarPresentation(state, NOW)
      assert.ok(presentation.tooltip.length <= 256)
      assert.match(presentation.tooltip, errorKind === 'auth' ? /update your API key\.$/ : /Click to retry\.$/)
    }
  })

  test('protects quota timing and stale status before overflowing optional counters', () => {
    const state = readyState({
      planWeeklyLimit: {
        percentRemaining: 77.2,
        nextRegenAt: '2026-12-05T01:36:00.000Z',
        nextRegenPercent: 2,
        remainingCredits: 1e300,
        maxCredits: Number.MAX_VALUE
      },
      search: { hourly: { limit: 2.5e250, requests: 3e248, renewsAt: '2026-12-03T00:41:00.000Z' } },
      freeToolCalls: { limit: Number.MAX_VALUE, requests: 1e300 }
    })
    for (const stale of [false, true]) {
      const presentation = formatStatusBarPresentation({
        ...state,
        status: stale ? 'error' : 'ok',
        errorKind: stale ? 'http' : null,
        error: stale ? 'Synthetic API returned HTTP 503' : null
      }, NOW)
      assert.equal(presentation.text, `Synthetic Wk 77% · 2d | Search 99% · 2h${stale ? ' !' : ''}`)
      assert.ok(presentation.tooltip.length <= 256)
      assert.match(presentation.tooltip, /Weekly: 77\.2% remaining.*regen \+2% in 2d 3h \(may be partial\)/)
      assert.match(presentation.tooltip, /Search:.*98\.8% left.*resets in 2h 5m/)
      if (stale) assert.match(presentation.tooltip, /Last refresh failed: Synthetic API returned HTTP 503/)
      assert.match(presentation.tooltip, /Click to refresh$/)
      assert.equal(presentation.tooltip.includes('credits'), false)
    }
  })

  test('retains optional credits and free calls when they fit after required information', () => {
    const presentation = formatStatusBarPresentation(readyState({
      planWeeklyLimit: { percentRemaining: 50, remainingCredits: 500, maxCredits: 1000 },
      freeToolCalls: { limit: 100, requests: 20 }
    }), NOW)
    assert.match(presentation.tooltip, /Weekly: 50% remaining/)
    assert.match(presentation.tooltip, /500 \/ 1,000 credits/)
    assert.match(presentation.tooltip, /Free tool calls: 20 \/ 100 used/)
    assert.ok(presentation.tooltip.length <= 256)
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
