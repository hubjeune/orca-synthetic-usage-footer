import type { Disposable, OrcaWorkerApi } from 'orca/worker'
import './protocol'
import {
  DEFAULT_SETTINGS,
  formatStatusBarPresentation,
  formatSummaryMessage,
  parseSettings,
  parseSyntheticQuotas,
  type KeySource,
  type PluginSettings,
  type QuotaSnapshot,
  type QuotaState
} from './quota'

const STATUS_BAR_ID = 'quota'
const SECRET_API_KEY = 'apiKey'
const STORAGE_LAST_SNAPSHOT = 'lastSnapshot'
const REQUEST_TIMEOUT_MS = 15_000
const FOOTER_TICK_MS = 60_000

// Only locally constructed failures may cross the worker's error boundary.
// Fetch/header/JSON exceptions can contain the Authorization value or response body.
class QuotaFetchError extends Error {
  constructor(readonly errorKind: NonNullable<QuotaState['errorKind']>, message: string) {
    super(message)
  }
}

function readEnvApiKey(): string | null {
  const proc = (
    globalThis as { process?: { env?: Record<string, string | undefined> } }
  ).process
  const raw = proc?.env?.SYNTHETIC_API_KEY
  if (typeof raw !== 'string') return null
  const trimmed = raw.trim()
  return trimmed.length > 0 ? trimmed : null
}

function isStoredSnapshot(value: unknown): value is QuotaSnapshot {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const candidate = value as Record<string, unknown>
  return typeof candidate.fetchedAt === 'number' && Number.isFinite(candidate.fetchedAt)
}

function makeInitialState(settings: PluginSettings): QuotaState {
  return {
    configured: false,
    keySource: 'none',
    status: 'unconfigured',
    snapshot: null,
    error: null,
    errorKind: null,
    lastCheckedAt: null,
    settings
  }
}

type WorkerRuntime = {
  dispose(): void
}

let activeRuntime: WorkerRuntime | null = null

export default async function activate(orca: OrcaWorkerApi): Promise<void> {
  // Defensive cleanup if activated more than once in the same process (e.g. tests).
  activeRuntime?.dispose()

  const disposables: Disposable[] = []
  let disposed = false
  let pollTimer: ReturnType<typeof setInterval> | null = null
  let footerTimer: ReturnType<typeof setInterval> | null = null
  let activeFetchController: AbortController | null = null
  let inFlightRefresh: Promise<QuotaState> | null = null
  let statusBarUnavailableLogged = false

  const loadSettings = async (): Promise<PluginSettings> => {
    try {
      const raw = await orca.settings.get()
      return parseSettings(raw)
    } catch {
      return { ...DEFAULT_SETTINGS }
    }
  }

  let state: QuotaState = makeInitialState(await loadSettings())

  const resolveApiKey = async (): Promise<{ key: string | null; source: KeySource }> => {
    try {
      const saved = await orca.secrets.get(SECRET_API_KEY)
      if (typeof saved === 'string' && saved.trim().length > 0) {
        return { key: saved.trim(), source: 'secret' }
      }
    } catch {
      orca.log('Could not read the saved Synthetic API key.')
    }

    const envKey = readEnvApiKey()
    if (envKey) {
      return { key: envKey, source: 'env' }
    }

    return { key: null, source: 'none' }
  }

  const pushStatusBar = async (): Promise<void> => {
    if (disposed) return
    if (!orca.host.has('statusBar.update')) return
    const presentation = formatStatusBarPresentation(state)
    try {
      await orca.host.call('statusBar.update', {
        id: STATUS_BAR_ID,
        ...presentation
      })
    } catch {
      if (!statusBarUnavailableLogged) {
        statusBarUnavailableLogged = true
        orca.log('Could not update the Synthetic status bar.')
      }
    }
  }

  const broadcastState = async (): Promise<void> => {
    if (disposed) return
    await pushStatusBar()
    try {
      orca.panels.post('quota.updated', state)
    } catch {
      // No open panels or host shutting down.
    }
  }

  const fetchQuotas = async (apiKey: string, baseUrl: string, signal?: AbortSignal): Promise<QuotaSnapshot> => {
    const controller = new AbortController()
    activeFetchController = controller

    const onExternalAbort = (): void => controller.abort()
    if (signal) {
      if (signal.aborted) {
        controller.abort()
      } else {
        signal.addEventListener('abort', onExternalAbort, { once: true })
      }
    }

    const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS)
    try {
      const headers = { Authorization: `Bearer ${apiKey}`, Accept: 'application/json' }
      try {
        // Validate without forwarding the native exception, which can echo the key.
        new Headers(headers)
      } catch {
        throw new QuotaFetchError('auth', 'Invalid Synthetic API key format')
      }

      let response: Response
      try {
        response = await fetch(`${baseUrl}/v2/quotas`, {
          method: 'GET',
          headers,
          signal: controller.signal
        })
      } catch {
        throw new QuotaFetchError('network', controller.signal.aborted
          ? 'Request to Synthetic timed out'
          : 'Network error reaching Synthetic')
      }

      if (response.status === 401 || response.status === 403) {
        throw new QuotaFetchError('auth', `Invalid Synthetic API key (HTTP ${response.status})`)
      }

      if (response.status === 429) {
        throw new QuotaFetchError('rate_limit', 'Synthetic API rate limited (HTTP 429)')
      }

      if (!response.ok) {
        throw new QuotaFetchError('http', `Synthetic API returned HTTP ${response.status}`)
      }

      try {
        const payload: unknown = await response.json()
        return parseSyntheticQuotas(payload, Date.now())
      } catch {
        if (controller.signal.aborted) {
          throw new QuotaFetchError('network', 'Request to Synthetic timed out')
        }
        throw new QuotaFetchError('http', 'Invalid response from Synthetic quotas API')
      }
    } finally {
      clearTimeout(timeout)
      if (signal) {
        signal.removeEventListener('abort', onExternalAbort)
      }
      if (activeFetchController === controller) {
        activeFetchController = null
      }
    }
  }

  const refresh = async (signal?: AbortSignal): Promise<QuotaState> => {
    if (inFlightRefresh) return inFlightRefresh

    const run = async (): Promise<QuotaState> => {
      state = { ...state, settings: await loadSettings() }
      const { key, source } = await resolveApiKey()

      if (!key) {
        state = {
          ...state,
          configured: false,
          keySource: 'none',
          status: 'unconfigured',
          snapshot: null,
          error: null,
          errorKind: null
        }
        await broadcastState()
        return state
      }

      state = {
        ...state,
        configured: true,
        keySource: source,
        status: state.snapshot ? state.status : 'loading'
      }
      if (!state.snapshot) {
        await broadcastState()
      }

      const checkedAt = Date.now()
      try {
        const snapshot = await fetchQuotas(key, state.settings.apiBaseUrl, signal)
        if (disposed) return state
        state = {
          ...state,
          configured: true,
          keySource: source,
          status: 'ok',
          snapshot,
          error: null,
          errorKind: null,
          lastCheckedAt: checkedAt
        }
        try {
          await orca.storage.set(STORAGE_LAST_SNAPSHOT, snapshot)
        } catch {
          // Storage cache is best-effort.
        }
      } catch (error) {
        if (disposed) return state
        const failure = error instanceof QuotaFetchError
          ? error
          : new QuotaFetchError('http', 'Failed to fetch Synthetic quotas')
        const { message, errorKind } = failure
        orca.log(`Synthetic quota refresh failed (${errorKind}): ${message}`)
        state = {
          ...state,
          configured: true,
          keySource: source,
          status: 'error',
          error: message,
          errorKind,
          lastCheckedAt: checkedAt
        }
      }

      await broadcastState()
      return state
    }

    const promise = run().finally(() => {
      if (inFlightRefresh === promise) {
        inFlightRefresh = null
      }
    })
    inFlightRefresh = promise
    return promise
  }

  const schedulePolling = (): void => {
    if (pollTimer !== null) {
      clearInterval(pollTimer)
      pollTimer = null
    }
    if (disposed) return
    const intervalMs = state.settings.pollIntervalSeconds * 1000
    pollTimer = setInterval(() => {
      void refresh()
    }, intervalMs)
    // Don't prevent Node from exiting cleanly if the host tears down.
    if (typeof (pollTimer as { unref?: () => void }).unref === 'function') {
      ;(pollTimer as unknown as { unref: () => void }).unref()
    }
  }

  // Load any cached snapshot before first live fetch so UI appears immediately.
  try {
    const cached = await orca.storage.get(STORAGE_LAST_SNAPSHOT)
    const { key, source } = await resolveApiKey()
    if (key) {
      state = {
        ...state,
        configured: true,
        keySource: source,
        status: isStoredSnapshot(cached) ? 'ok' : 'loading',
        snapshot: isStoredSnapshot(cached) ? cached : null,
        lastCheckedAt: isStoredSnapshot(cached) ? cached.fetchedAt : null
      }
    }
  } catch {
    // Ignore storage read errors on cold start.
  }

  // Register panel request handlers.
  disposables.push(
    orca.panels.handle('quota.getState', async () => state),
    orca.panels.handle('quota.refresh', async (_input, { signal }) => refresh(signal)),
    orca.panels.handle('auth.setApiKey', async ({ apiKey }) => {
      const trimmed = typeof apiKey === 'string' ? apiKey.trim() : ''
      if (!trimmed) {
        const err = new Error('API key cannot be empty') as Error & { code: string }
        err.code = 'invalid_params'
        throw err
      }
      try {
        await orca.secrets.set(SECRET_API_KEY, trimmed)
      } catch {
        throw new Error('Could not save the Synthetic API key securely.')
      }
      state = {
        ...state,
        configured: true,
        keySource: 'secret',
        status: 'loading',
        snapshot: null,
        error: null,
        errorKind: null
      }
      try {
        await orca.storage.delete(STORAGE_LAST_SNAPSHOT)
      } catch {
        // Ignore cache clear failure.
      }
      return refresh()
    }),
    orca.panels.handle('auth.clearApiKey', async () => {
      try {
        await orca.secrets.delete(SECRET_API_KEY)
      } catch {
        throw new Error('Could not remove the saved Synthetic API key.')
      }
      try {
        await orca.storage.delete(STORAGE_LAST_SNAPSHOT)
      } catch {
        // Ignore cache clear failure.
      }
      const fallbackEnvKey = readEnvApiKey()
      if (fallbackEnvKey) {
        state = {
          ...state,
          configured: true,
          keySource: 'env',
          status: 'loading',
          snapshot: null,
          error: null,
          errorKind: null
        }
        return refresh()
      }
      state = {
        ...state,
        configured: false,
        keySource: 'none',
        status: 'unconfigured',
        snapshot: null,
        error: null,
        errorKind: null,
        lastCheckedAt: null
      }
      await broadcastState()
      return state
    })
  )

  // Register footer bar click / palette command.
  disposables.push(
    orca.commands.register('synthetic.refresh', async (_args, { signal }) => {
      const next = await refresh(signal)
      return formatSummaryMessage(next)
    })
  )

  // React to settings changes immediately.
  disposables.push(
    orca.settings.onDidChange(({ key }) => {
      void (async () => {
        const nextSettings = await loadSettings()
        const intervalChanged =
          nextSettings.pollIntervalSeconds !== state.settings.pollIntervalSeconds
        const urlChanged = nextSettings.apiBaseUrl !== state.settings.apiBaseUrl
        state = { ...state, settings: nextSettings }
        if (intervalChanged) {
          schedulePolling()
        }
        if (urlChanged || key === 'apiBaseUrl') {
          await refresh()
        } else {
          await broadcastState()
        }
      })()
    })
  )

  activeRuntime = {
    dispose() {
      disposed = true
      if (pollTimer !== null) {
        clearInterval(pollTimer)
        pollTimer = null
      }
      if (footerTimer !== null) {
        clearInterval(footerTimer)
        footerTimer = null
      }
      activeFetchController?.abort()
      activeFetchController = null
      for (const d of disposables) {
        d.dispose()
      }
      disposables.length = 0
    }
  }

  // Push initial status bar state, kick off first live refresh, and start polling.
  await pushStatusBar()
  if (disposed) return
  schedulePolling()
  // Keep API-provided reset/regen countdowns current even with a long polling
  // interval or a failed fetch. This only redraws the footer; it spends no quota.
  footerTimer = setInterval(() => {
    if (state.snapshot) void pushStatusBar()
  }, FOOTER_TICK_MS)
  if (typeof (footerTimer as { unref?: () => void }).unref === 'function') {
    ;(footerTimer as unknown as { unref: () => void }).unref()
  }
  await refresh()
}

export function deactivate(): void {
  activeRuntime?.dispose()
  activeRuntime = null
}
