import { afterEach, beforeEach, assert, mockHost, mountWorker, test } from 'orca/testing'
import type { OrcaWorkerApi } from 'orca/worker'
import { parseSyntheticQuotas, type QuotaSnapshot } from './quota'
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

async function mountWithRecordedLogger(host: ReturnType<typeof mockHost>) {
  const logArguments: unknown[][] = []
  const worker = await mountWorker({
    ...main,
    default: (orca: OrcaWorkerApi) => main.default({
      ...orca,
      log: (...args: unknown[]) => {
        logArguments.push(args)
        orca.log(String(args[0]))
      }
    })
  }, { host })
  return { worker, logArguments }
}

const DUMMY_ERROR_CONTENT = 'syn_dummy_private_marker'

const invalidEventsResponse = {
  planWeeklyLimit: { percentRemaining: 77.2, nextRegenAt: DUMMY_ERROR_CONTENT },
  search: { hourly: { limit: 250, requests: 3, renewsAt: '0' } },
  freeToolCalls: { limit: 100, requests: 20, renewsAt: '2026-02-29T22:39:16Z' }
}

function assertNoInvalidEvents(snapshot: QuotaSnapshot | null): void {
  assert.ok(snapshot)
  assert.equal(snapshot.weekly!.percentRemaining, 77.2)
  assert.equal(snapshot.searchHourly!.percentRemaining, 98.8)
  assert.equal(snapshot.weekly!.nextRegenAt, null)
  assert.equal(snapshot.searchHourly!.renewsAt, null)
  assert.equal(snapshot.freeToolCalls!.renewsAt, null)
}

test('removes invalid event data before successful quotas are cached or published', async () => {
  const env = getEnv()
  savedEnvKey = env?.SYNTHETIC_API_KEY
  if (env) delete env.SYNTHETIC_API_KEY
  stubFetch(() => new Response(JSON.stringify(invalidEventsResponse), { status: 200 }))
  const host = mockHost({ secrets: { apiKey: DUMMY_ERROR_CONTENT } })
  const { worker, logArguments } = await mountWithRecordedLogger(host)
  const activated = await worker.request('quota.getState')
  const summary = await worker.command('synthetic.refresh')
  const refreshed = await worker.request('quota.refresh')
  assert.equal(activated.status, 'ok')
  assert.equal(refreshed.status, 'ok')
  assertNoInvalidEvents(activated.snapshot)
  assertNoInvalidEvents(refreshed.snapshot)
  const writes = host.callsOf('storage.set') as { key: string; value: QuotaSnapshot }[]
  assert.equal(writes.length, 3)
  for (const write of writes) assertNoInvalidEvents(write.value)
  for (const post of worker.posts) {
    const snapshot = (post.payload as { snapshot: QuotaSnapshot | null }).snapshot
    if (snapshot) assertNoInvalidEvents(snapshot)
  }
  const updates = host.callsOf('statusBar.update') as { text: string; tooltip: string }[]
  assert.equal(updates[updates.length - 1].text, 'Synthetic Wk 77% | Search 99%')
  assert.equal(/regen|reset|now/.test(String(summary)), false)
  assert.equal(/regen|reset|now/.test(updates[updates.length - 1].tooltip), false)
  assert.equal(JSON.stringify({ activated, refreshed, summary, writes, posts: worker.posts, updates, logArguments })
    .includes(DUMMY_ERROR_CONTENT), false)
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
})

test('normalizes legacy cached events before a failed refresh exposes them to panels', async () => {
  const env = getEnv()
  savedEnvKey = env?.SYNTHETIC_API_KEY
  if (env) delete env.SYNTHETIC_API_KEY
  const cached: QuotaSnapshot = {
    fetchedAt: NOW - 60_000,
    weekly: {
      source: 'weeklyTokenLimit', percentRemaining: 77.2, nextRegenAt: DUMMY_ERROR_CONTENT,
      nextRegenPercent: 2, remainingCredits: 7720, maxCredits: 10000
    },
    searchHourly: { used: 3, remaining: 247, limit: 250, percentRemaining: 98.8, renewsAt: '0' },
    freeToolCalls: { used: 20, remaining: 80, limit: 100, percentRemaining: 80, renewsAt: '2026-02-29T22:39:16Z' }
  }
  let failing = true
  stubFetch(() => failing
    ? new Response(DUMMY_ERROR_CONTENT, { status: 503 })
    : new Response(JSON.stringify(invalidEventsResponse), { status: 200 }))
  const host = mockHost({ secrets: { apiKey: DUMMY_ERROR_CONTENT }, storage: { lastSnapshot: cached } })
  const { worker, logArguments } = await mountWithRecordedLogger(host)
  const activated = await worker.request('quota.getState')
  const summary = await worker.command('synthetic.refresh')
  const refreshed = await worker.request('quota.refresh')
  assert.equal(activated.status, 'error')
  assert.equal(activated.snapshot!.fetchedAt, NOW - 60_000)
  assert.equal(activated.snapshot!.weekly!.source, 'weeklyTokenLimit')
  assertNoInvalidEvents(activated.snapshot)
  assertNoInvalidEvents(refreshed.snapshot)
  const updates = host.callsOf('statusBar.update') as { text: string; tooltip: string }[]
  assert.equal(updates[0].text, 'Synthetic Wk 77% | Search 99%')
  assert.equal(updates[updates.length - 1].text, 'Synthetic Wk 77% | Search 99% !')
  assert.equal(/regen|reset|now/.test(updates[updates.length - 1].tooltip), false)
  failing = false
  const recovered = await worker.request('quota.refresh')
  assert.equal(recovered.status, 'ok')
  assertNoInvalidEvents(recovered.snapshot)
  const writes = host.callsOf('storage.set') as { value: QuotaSnapshot }[]
  assert.equal(writes.length, 1)
  assertNoInvalidEvents(writes[0].value)
  for (const post of worker.posts) assertNoInvalidEvents((post.payload as { snapshot: QuotaSnapshot }).snapshot)
  assert.equal(JSON.stringify({ activated, refreshed, recovered, summary, writes, posts: worker.posts, updates, logArguments })
    .includes(DUMMY_ERROR_CONTENT), false)
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
})

test('preserves valid offset and fractional event instants from live responses and caches', async () => {
  const env = getEnv()
  savedEnvKey = env?.SYNTHETIC_API_KEY
  if (env) delete env.SYNTHETIC_API_KEY
  const raw = {
    planWeeklyLimit: { percentRemaining: 77.2, nextRegenAt: '2026-12-03T04:09:16.288+05:30', nextRegenPercent: 2 },
    search: { hourly: { limit: 250, requests: 3, renewsAt: '2026-12-02T18:36:00.123456789-05:00' } }
  }
  for (const fromCache of [false, true]) {
    const cached = parseSyntheticQuotas(raw, NOW - 60_000)
    stubFetch(() => fromCache ? new Response('Unavailable', { status: 503 }) : new Response(JSON.stringify(raw)))
    const host = mockHost({
      secrets: { apiKey: 'syn_dummy_valid_events' },
      storage: fromCache ? { lastSnapshot: cached } : {}
    })
    const worker = await mountWorker(main, { host })
    const state = await worker.request('quota.getState')
    assert.equal(state.snapshot!.weekly!.nextRegenAt, raw.planWeeklyLimit.nextRegenAt)
    assert.equal(state.snapshot!.searchHourly!.renewsAt, raw.search.hourly.renewsAt)
    const updates = host.callsOf('statusBar.update') as { text: string; tooltip: string }[]
    const latest = updates[updates.length - 1]
    assert.equal(latest.text, `Synthetic Wk 77% · 3m | Search 99% · 1h${fromCache ? ' !' : ''}`)
    assert.match(latest.tooltip, /regen \+2% in 3m \(may be partial\)/)
    assert.match(latest.tooltip, /98\.8% left.*resets in 1h/)
    assert.deepEqual(worker.refusals, [])
    await worker.deactivate()
  }
})

for (const scenario of [
  {
    name: 'native header validation',
    apiKey: `${DUMMY_ERROR_CONTENT}\r\nbad-header`,
    fetch: (url: string, init?: RequestInit) => {
      new Request(url, init)
      return new Response('{}')
    },
    kind: 'auth',
    message: 'Invalid Synthetic API key format'
  },
  {
    name: 'long network exception on a cold activation and retries',
    apiKey: DUMMY_ERROR_CONTENT,
    fetch: () => { throw new TypeError(`${DUMMY_ERROR_CONTENT} ${'private diagnostic '.repeat(30)}`) },
    kind: 'network',
    message: 'Network error reaching Synthetic'
  },
  {
    name: 'foreign exception with a forged error kind',
    apiKey: DUMMY_ERROR_CONTENT,
    fetch: () => { throw { errorKind: 'auth', message: DUMMY_ERROR_CONTENT, cause: DUMMY_ERROR_CONTENT } },
    kind: 'network',
    message: 'Network error reaching Synthetic'
  },
  {
    name: 'JSON parsing of unsafe response content',
    apiKey: DUMMY_ERROR_CONTENT,
    fetch: () => new Response(`{"private":"${DUMMY_ERROR_CONTENT}"`, { status: 200 }),
    kind: 'http',
    message: 'Invalid response from Synthetic quotas API'
  },
  {
    name: 'unexpected quota response',
    apiKey: DUMMY_ERROR_CONTENT,
    fetch: () => new Response(JSON.stringify({ private: DUMMY_ERROR_CONTENT }), { status: 200 }),
    kind: 'http',
    message: 'Invalid response from Synthetic quotas API'
  },
  ...[401, 403, 429, 503].map((status) => ({
    name: `HTTP ${status} with unsafe response content`,
    apiKey: DUMMY_ERROR_CONTENT,
    fetch: () => new Response(DUMMY_ERROR_CONTENT, { status }),
    kind: status === 401 || status === 403 ? 'auth' : status === 429 ? 'rate_limit' : 'http',
    message: status === 401 || status === 403
      ? `Invalid Synthetic API key (HTTP ${status})`
      : status === 429 ? 'Synthetic API rate limited (HTTP 429)' : `Synthetic API returned HTTP ${status}`
  }))
]) {
  test(`publishes only safe errors for ${scenario.name}`, async () => {
    const env = getEnv()
    savedEnvKey = env?.SYNTHETIC_API_KEY
    if (env) delete env.SYNTHETIC_API_KEY

    let attempts = 0
    stubFetch((url, init) => {
      attempts++
      return scenario.fetch(url, init)
    })
    const host = mockHost({ secrets: { apiKey: scenario.apiKey } })
    const { worker, logArguments } = await mountWithRecordedLogger(host)
    const activated = await worker.request('quota.getState')
    const summary = await worker.command('synthetic.refresh')
    const refreshed = await worker.request('quota.refresh')
    for (const state of [activated, refreshed]) {
      assert.equal(state.status, 'error')
      assert.equal(state.snapshot, null)
      assert.equal(state.errorKind, scenario.kind)
      assert.equal(state.error, scenario.message)
    }
    assert.equal(summary, `Synthetic quota refresh failed: ${scenario.message}`)
    if (scenario.kind !== 'auth' || !scenario.name.includes('header')) assert.equal(attempts, 3)
    const expectedLog = `Synthetic quota refresh failed (${scenario.kind}): ${scenario.message}`
    assert.ok(logArguments.length >= 3)
    for (const args of logArguments) assert.deepEqual(args, [expectedLog])
    const updates = host.callsOf('statusBar.update') as { tooltip: string }[]
    assert.ok(updates.length >= 4)
    for (const update of updates) assert.ok(update.tooltip.length <= 256)
    for (const post of worker.posts) {
      const state = post.payload as { error: string | null }
      if (state.error !== null) assert.equal(state.error, scenario.message)
    }
    const outward = JSON.stringify({ activated, refreshed, summary, posts: worker.posts, updates, logArguments })
    assert.equal(outward.includes(DUMMY_ERROR_CONTENT), false)
    assert.deepEqual(worker.refusals, [])
    await worker.deactivate()
  })
}

test('reports timeouts safely on activation and command retry', async () => {
  const env = getEnv()
  savedEnvKey = env?.SYNTHETIC_API_KEY
  if (env) delete env.SYNTHETIC_API_KEY
  const originalSetTimeout = globalThis.setTimeout
  globalThis.setTimeout = ((callback: () => void, delay?: number) =>
    originalSetTimeout(callback, delay === 15_000 ? 0 : delay)
  ) as typeof setTimeout
  stubFetch((_url, init) => new Promise<Response>((_resolve, reject) => {
    init?.signal?.addEventListener('abort', () => {
      reject(new DOMException(DUMMY_ERROR_CONTENT, 'AbortError'))
    }, { once: true })
  }))
  try {
    const host = mockHost({ secrets: { apiKey: DUMMY_ERROR_CONTENT } })
    const { worker, logArguments } = await mountWithRecordedLogger(host)
    const summary = await worker.command('synthetic.refresh')
    const state = await worker.request('quota.getState')
    assert.equal(state.errorKind, 'network')
    assert.equal(state.error, 'Request to Synthetic timed out')
    assert.equal(summary, 'Synthetic quota refresh failed: Request to Synthetic timed out')
    assert.deepEqual(logArguments, [
      ['Synthetic quota refresh failed (network): Request to Synthetic timed out'],
      ['Synthetic quota refresh failed (network): Request to Synthetic timed out']
    ])
    assert.equal(JSON.stringify({ state, summary, posts: worker.posts, logArguments }).includes(DUMMY_ERROR_CONTENT), false)
    assert.deepEqual(worker.refusals, [])
    await worker.deactivate()
  } finally {
    globalThis.setTimeout = originalSetTimeout
  }
})

test('does not forward secret-store or status-update exceptions to logs or panel callers', async () => {
  const env = getEnv()
  savedEnvKey = env?.SYNTHETIC_API_KEY
  if (env) delete env.SYNTHETIC_API_KEY
  const fail = () => { throw new Error(DUMMY_ERROR_CONTENT) }
  const host = mockHost({ results: {
    'secrets.get': fail,
    'secrets.set': fail,
    'secrets.delete': fail,
    'statusBar.update': fail
  } })
  const { worker, logArguments } = await mountWithRecordedLogger(host)
  await assert.rejects(worker.request('auth.setApiKey', { apiKey: DUMMY_ERROR_CONTENT }),
    (error) => error instanceof Error && error.message === 'Could not save the Synthetic API key securely.')
  await assert.rejects(worker.request('auth.clearApiKey'),
    (error) => error instanceof Error && error.message === 'Could not remove the saved Synthetic API key.')
  assert.ok(logArguments.length >= 1)
  for (const args of logArguments) {
    assert.equal(args.length, 1)
    assert.ok(args[0] === 'Could not read the saved Synthetic API key.' ||
      args[0] === 'Could not update the Synthetic status bar.')
  }
  assert.equal(JSON.stringify({ logArguments, posts: worker.posts }).includes(DUMMY_ERROR_CONTENT), false)
  await worker.deactivate()
})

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

test('preserves timing and a safe stale reason when optional quota values overflow the tooltip', async () => {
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
        remainingCredits: 1e300,
        maxCredits: Number.MAX_VALUE
      },
      search: { hourly: { limit: 2.5e250, requests: 3e248, renewsAt: '2026-12-02T23:36:00.000Z' } },
      freeToolCalls: { limit: Number.MAX_VALUE, requests: 1e300 }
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
  assert.match(latest.tooltip, /Last refresh failed: Synthetic API returned HTTP 503/)
  assert.match(latest.tooltip, /Click to refresh$/)
  assert.equal(latest.tooltip.includes('credits'), false)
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
    assert.match(latest().tooltip, /Last refresh failed: Network error reaching Synthetic/)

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
