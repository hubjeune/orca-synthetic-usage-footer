import { afterEach, beforeEach, assert, mockHost, mountWorker, test } from 'orca/testing'
import * as main from './worker'

const originalFetch = globalThis.fetch
const originalDateNow = Date.now
const NOW = Date.parse('2026-12-02T22:36:00.000Z')

function getEnv(): Record<string, string | undefined> | undefined {
  return (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env
}

let savedEnvKey: string | undefined

beforeEach(() => {
  Date.now = () => NOW
})

afterEach(() => {
  main.deactivate()
  Date.now = originalDateNow
  globalThis.fetch = originalFetch
  const env = getEnv()
  if (env) {
    if (savedEnvKey === undefined) {
      delete env.SYNTHETIC_API_KEY
    } else {
      env.SYNTHETIC_API_KEY = savedEnvKey
    }
  }
})

function stubFetch(handler: (url: string, init?: RequestInit) => Response | Promise<Response>): void {
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
    return handler(url, init)
  }) as typeof fetch
}

test('shows unconfigured prompt in status bar when no API key is set', async () => {
  const env = getEnv()
  savedEnvKey = env?.SYNTHETIC_API_KEY
  if (env) delete env.SYNTHETIC_API_KEY

  const host = mockHost()
  const worker = await mountWorker(main, { host })

  const updates = host.callsOf('statusBar.update') as { id: string; text: string; tone: string }[]
  assert.ok(updates.length >= 1)
  const latest = updates[updates.length - 1]
  assert.equal(latest.id, 'quota')
  assert.equal(latest.text, 'Synthetic: Set API key')
  assert.equal(latest.tone, 'neutral')

  const state = await worker.request('quota.getState')
  assert.equal(state.configured, false)
  assert.equal(state.status, 'unconfigured')

  const cmdOut = await worker.command('synthetic.refresh')
  assert.match(String(cmdOut), /API key not configured/)
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
})

test('polls /v2/quotas with saved secret and updates status bar + panels', async () => {
  const env = getEnv()
  savedEnvKey = env?.SYNTHETIC_API_KEY
  if (env) delete env.SYNTHETIC_API_KEY

  let seenAuth = ''
  let seenUrl = ''
  stubFetch((url, init) => {
    seenUrl = url
    const headers = init?.headers as Record<string, string> | undefined
    seenAuth = headers?.Authorization ?? ''
    return new Response(
      JSON.stringify({
        subscription: {
          limit: 500,
          requests: 50,
          renewsAt: '2026-12-03T03:36:00.000Z'
        },
        search: {
          hourly: {
            limit: 250,
            requests: 0,
            renewsAt: '2026-12-02T23:36:00.000Z'
          }
        },
        planWeeklyLimit: {
          nextRegenAt: '2026-12-02T22:39:16.000Z',
          percentRemaining: 77.2296,
          nextRegenPercent: 2
        }
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    )
  })

  const host = mockHost({
    secrets: { apiKey: 'syn_test_secret_123' },
    settings: { displayMode: 'both', pollIntervalSeconds: 60 }
  })
  const worker = await mountWorker(main, { host })

  assert.equal(seenUrl, 'https://api.synthetic.new/v2/quotas')
  assert.equal(seenAuth, 'Bearer syn_test_secret_123')

  const updates = host.callsOf('statusBar.update') as {
    id: string
    text: string
    tone: string
    tooltip: string
  }[]
  const latest = updates[updates.length - 1]
  assert.equal(latest.id, 'quota')
  assert.equal(latest.text, 'Synthetic Wk 77% · 3m | Search 100% · 1h')
  assert.equal(latest.tone, 'neutral')
  assert.match(latest.tooltip, /Weekly: 77\.2% remaining/)
  assert.match(latest.tooltip, /Search: 0 \/ 250 used \(100% left\)/)
  assert.equal(/5h|5-hour|five-hour/i.test(latest.tooltip), false)
  assert.deepEqual(Object.keys(latest).sort(), ['icon', 'id', 'text', 'tone', 'tooltip', 'visible'])
  assert.equal(JSON.stringify(latest).includes('syn_test_secret_123'), false)

  assert.ok(worker.posts.some((p) => p.event === 'quota.updated'))
  assert.ok(host.data().storage.lastSnapshot)

  const cmdOut = await worker.command('synthetic.refresh')
  assert.match(String(cmdOut), /Weekly: 77\.2%/)
  assert.match(String(cmdOut), /Search: 0\/250 \(100% left\)/)
  assert.equal(/5h|5-hour|five-hour/i.test(String(cmdOut)), false)

  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
})

test('saves and clears API key through panel requests', async () => {
  const env = getEnv()
  savedEnvKey = env?.SYNTHETIC_API_KEY
  if (env) delete env.SYNTHETIC_API_KEY

  stubFetch(() =>
    new Response(
      JSON.stringify({
        subscription: { limit: 500, requests: 450 },
        planWeeklyLimit: { percentRemaining: 12 }
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    )
  )

  const host = mockHost()
  const worker = await mountWorker(main, { host })

  const saved = await worker.request('auth.setApiKey', { apiKey: '  syn_live_key  ' })
  assert.equal(saved.configured, true)
  assert.equal(saved.status, 'ok')
  assert.equal(host.data().secrets.apiKey, 'syn_live_key')

  const updatesAfterSave = host.callsOf('statusBar.update') as { text: string; tone: string }[]
  const afterSave = updatesAfterSave[updatesAfterSave.length - 1]
  assert.equal(afterSave.text, 'Synthetic Wk 12%')
  assert.equal(afterSave.tone, 'warning')

  const cleared = await worker.request('auth.clearApiKey')
  assert.equal(cleared.configured, false)
  assert.equal(cleared.status, 'unconfigured')
  assert.equal(host.data().secrets.apiKey, undefined)

  const updatesAfterClear = host.callsOf('statusBar.update') as { text: string }[]
  assert.equal(updatesAfterClear[updatesAfterClear.length - 1].text, 'Synthetic: Set API key')

  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
})

test('marks status bar as danger on 401 authentication failure', async () => {
  const env = getEnv()
  savedEnvKey = env?.SYNTHETIC_API_KEY
  if (env) delete env.SYNTHETIC_API_KEY

  stubFetch(() => new Response('Unauthorized', { status: 401 }))

  const host = mockHost({ secrets: { apiKey: 'syn_bad_key' } })
  const worker = await mountWorker(main, { host })

  const updates = host.callsOf('statusBar.update') as { text: string; tone: string; icon: string }[]
  const latest = updates[updates.length - 1]
  assert.equal(latest.text, 'Synthetic: Invalid key')
  assert.equal(latest.tone, 'danger')
  assert.equal(latest.icon, 'error')

  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
})

test('the longest stale footer fits the real host text limit', async () => {
  const env = getEnv()
  savedEnvKey = env?.SYNTHETIC_API_KEY
  if (env) delete env.SYNTHETIC_API_KEY

  let fetchCount = 0
  stubFetch(() => {
    fetchCount++
    if (fetchCount > 1) return new Response('Unavailable', { status: 503 })
    return new Response(JSON.stringify({
      planWeeklyLimit: { percentRemaining: 100, nextRegenAt: '9999-12-31T23:59:59.000Z' },
      search: { hourly: { limit: 100, requests: 0, renewsAt: '9999-12-31T23:59:59.000Z' } }
    }), { status: 200 })
  })

  const host = mockHost({ secrets: { apiKey: 'syn_length_test' } })
  const worker = await mountWorker(main, { host })
  await worker.request('quota.refresh')
  const updates = host.callsOf('statusBar.update') as { text: string; tooltip: string }[]
  const latest = updates[updates.length - 1]
  assert.equal(latest.text, 'Synthetic Wk 100% · >99d | Search 100% · >99d !')
  assert.ok(latest.text.length <= 64)
  assert.match(latest.tooltip, /Last refresh failed: Synthetic API returned HTTP 503/)
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
})

test('expanded tooltip details stay within the host limit when a cached refresh fails', async () => {
  const env = getEnv()
  savedEnvKey = env?.SYNTHETIC_API_KEY
  if (env) delete env.SYNTHETIC_API_KEY

  let fetchCount = 0
  stubFetch(() => {
    if (++fetchCount > 1) return new Response('Unavailable', { status: 503 })
    return new Response(JSON.stringify({
      planWeeklyLimit: {
        percentRemaining: 77.2,
        nextRegenAt: '2026-12-02T22:39:16.000Z',
        nextRegenPercent: 2,
        remainingCredits: 7720,
        maxCredits: 10000
      },
      search: { hourly: { limit: 250, requests: 3, renewsAt: '2026-12-02T23:36:00.000Z' } },
      freeToolCalls: { limit: 100, requests: 20 }
    }), { status: 200 })
  })

  const host = mockHost({ secrets: { apiKey: 'syn_tooltip_test' } })
  const worker = await mountWorker(main, { host })
  await worker.request('quota.refresh')
  const updates = host.callsOf('statusBar.update') as { text: string; tooltip: string }[]
  const latest = updates[updates.length - 1]
  assert.equal(latest.text, 'Synthetic Wk 77% · 3m | Search 99% · 1h !')
  assert.ok(latest.tooltip.length <= 256)
  assert.match(latest.tooltip, /77\.2% remaining.*regen \+2% in 3m \(may be partial\)/)
  assert.match(latest.tooltip, /98\.8% left.*resets in 1h/)
  assert.match(latest.tooltip, /Last refresh failed:/)
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
})

test('ticks footer countdowns without fetching, preserves stale quotas, and disposes both timers', async () => {
  const env = getEnv()
  savedEnvKey = env?.SYNTHETIC_API_KEY
  if (env) delete env.SYNTHETIC_API_KEY

  const originalSetInterval = globalThis.setInterval
  const originalClearInterval = globalThis.clearInterval
  type Timer = { callback: () => void; intervalMs: number; unref(): void }
  const timers = new Set<Timer>()
  globalThis.setInterval = ((callback: () => void, intervalMs: number) => {
    const timer: Timer = { callback, intervalMs, unref() {} }
    timers.add(timer)
    return timer
  }) as unknown as typeof setInterval
  globalThis.clearInterval = ((timer: Timer) => {
    timers.delete(timer)
  }) as unknown as typeof clearInterval

  let fetchCount = 0
  stubFetch(() => {
    fetchCount++
    if (fetchCount > 1) throw new Error('Offline')
    return new Response(JSON.stringify({
      planWeeklyLimit: { percentRemaining: 50, nextRegenAt: '2026-12-02T22:39:16.000Z' },
      search: { hourly: { limit: 100, requests: 50, renewsAt: '2026-12-02T23:36:00.000Z' } }
    }), { status: 200 })
  })

  try {
    const host = mockHost({
      secrets: { apiKey: 'syn_timer_test' },
      settings: { pollIntervalSeconds: 3600 }
    })
    const worker = await mountWorker(main, { host })
    const latest = () => {
      const updates = host.callsOf('statusBar.update') as { text: string; tone: string; tooltip: string }[]
      return updates[updates.length - 1]
    }
    assert.equal(fetchCount, 1)
    assert.match(latest().text, /50% · 3m.*50% · 1h/)
    assert.deepEqual([...timers].map((timer) => timer.intervalMs).sort((a, b) => a - b), [60_000, 3_600_000])
    const footerTimer = [...timers].find((timer) => timer.intervalMs === 60_000)!

    Date.now = () => NOW + 60_000
    footerTimer.callback()
    await Promise.resolve()
    assert.equal(fetchCount, 1)
    assert.match(latest().text, /50% · 2m.*50% · 59m/)

    await worker.request('quota.refresh')
    assert.equal(fetchCount, 2)
    assert.match(latest().text, /50%.*!$/)
    Date.now = () => NOW + 4 * 60_000
    footerTimer.callback()
    await Promise.resolve()
    assert.equal(fetchCount, 2)
    assert.equal(latest().text, 'Synthetic Wk 50% · now | Search 50% · 56m !')
    assert.match(latest().tooltip, /Last refresh failed: Offline/)

    await worker.request('auth.clearApiKey')
    assert.equal(latest().text, 'Synthetic: Set API key')
    const updateCount = host.callsOf('statusBar.update').length
    footerTimer.callback()
    await Promise.resolve()
    assert.equal(host.callsOf('statusBar.update').length, updateCount)
    assert.equal(JSON.stringify(host.callsOf('statusBar.update')).includes('syn_timer_test'), false)

    await worker.deactivate()
    assert.equal(timers.size, 0)
    footerTimer.callback()
    await Promise.resolve()
    assert.equal(host.callsOf('statusBar.update').length, updateCount)
    assert.deepEqual(worker.refusals, [])
  } finally {
    main.deactivate()
    globalThis.setInterval = originalSetInterval
    globalThis.clearInterval = originalClearInterval
  }
})
