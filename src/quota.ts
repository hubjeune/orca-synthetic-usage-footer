export type DisplayMode = 'both' | 'weekly' | 'fiveHour' | 'requests'
export type StatusTone = 'neutral' | 'accent' | 'success' | 'warning' | 'danger'
export type StatusIcon = 'gauge' | 'warning' | 'error'
export type KeySource = 'secret' | 'env' | 'none'
export type QuotaStatus = 'unconfigured' | 'loading' | 'ok' | 'error'

export type PluginSettings = {
  displayMode: DisplayMode
  pollIntervalSeconds: number
  warningThresholdPercent: number
  dangerThresholdPercent: number
  apiBaseUrl: string
}

export type FiveHourQuota = {
  source: 'subscription' | 'rollingFiveHourLimit'
  used: number
  remaining: number
  limit: number
  percentRemaining: number
  limited: boolean
  renewsAt: string | null
  tickPercent: number | null
}

export type WeeklyQuota = {
  source: 'planWeeklyLimit' | 'weeklyTokenLimit'
  percentRemaining: number
  nextRegenAt: string | null
  nextRegenPercent: number | null
  remainingCredits: number | null
  maxCredits: number | null
}

export type CounterQuota = {
  used: number
  remaining: number
  limit: number
  percentRemaining: number
  renewsAt: string | null
}

export type QuotaSnapshot = {
  fetchedAt: number
  fiveHour: FiveHourQuota | null
  weekly: WeeklyQuota | null
  searchHourly: CounterQuota | null
  freeToolCalls: CounterQuota | null
}

export type QuotaState = {
  configured: boolean
  keySource: KeySource
  status: QuotaStatus
  snapshot: QuotaSnapshot | null
  error: string | null
  errorKind: 'auth' | 'rate_limit' | 'network' | 'http' | null
  lastCheckedAt: number | null
  settings: PluginSettings
}

export type StatusBarPresentation = {
  text: string
  icon: StatusIcon
  tone: StatusTone
  tooltip: string
  visible: boolean
}

export const DEFAULT_SETTINGS: PluginSettings = {
  displayMode: 'both',
  pollIntervalSeconds: 60,
  warningThresholdPercent: 25,
  dangerThresholdPercent: 10,
  apiBaseUrl: 'https://api.synthetic.new'
}

const VALID_DISPLAY_MODES: readonly DisplayMode[] = ['both', 'weekly', 'fiveHour', 'requests']

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function asFiniteNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function asNonEmptyString(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null
}

function clampPercent(value: number): number {
  if (!Number.isFinite(value)) return 0
  return Math.max(0, Math.min(100, value))
}

export function normalizeBaseUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, '')
  if (!trimmed) return DEFAULT_SETTINGS.apiBaseUrl
  try {
    const parsed = new URL(trimmed)
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return DEFAULT_SETTINGS.apiBaseUrl
    }
    return parsed.toString().replace(/\/+$/, '')
  } catch {
    return DEFAULT_SETTINGS.apiBaseUrl
  }
}

export function parseSettings(raw: Record<string, unknown> | undefined): PluginSettings {
  const source = raw ?? {}
  const rawMode = source.displayMode
  const displayMode: DisplayMode =
    typeof rawMode === 'string' && VALID_DISPLAY_MODES.includes(rawMode as DisplayMode)
      ? (rawMode as DisplayMode)
      : DEFAULT_SETTINGS.displayMode

  const rawPoll = asFiniteNumber(source.pollIntervalSeconds)
  const pollIntervalSeconds =
    rawPoll !== null
      ? Math.max(15, Math.min(3600, Math.round(rawPoll)))
      : DEFAULT_SETTINGS.pollIntervalSeconds

  const rawWarn = asFiniteNumber(source.warningThresholdPercent)
  const warningThresholdPercent =
    rawWarn !== null
      ? Math.max(1, Math.min(99, Math.round(rawWarn)))
      : DEFAULT_SETTINGS.warningThresholdPercent

  const rawDanger = asFiniteNumber(source.dangerThresholdPercent)
  const dangerThresholdPercent =
    rawDanger !== null
      ? Math.max(0, Math.min(99, Math.round(rawDanger)))
      : DEFAULT_SETTINGS.dangerThresholdPercent

  const rawUrl = asNonEmptyString(source.apiBaseUrl)
  const apiBaseUrl = rawUrl ? normalizeBaseUrl(rawUrl) : DEFAULT_SETTINGS.apiBaseUrl

  return {
    displayMode,
    pollIntervalSeconds,
    warningThresholdPercent,
    dangerThresholdPercent: Math.min(dangerThresholdPercent, warningThresholdPercent),
    apiBaseUrl
  }
}

function parseCounter(obj: unknown): CounterQuota | null {
  if (!isRecord(obj)) return null
  const limit = asFiniteNumber(obj.limit)
  const requests = asFiniteNumber(obj.requests)
  if (limit === null || requests === null) return null
  const safeLimit = Math.max(0, limit)
  const safeUsed = Math.max(0, requests)
  const remaining = Math.max(0, safeLimit - safeUsed)
  const percentRemaining = safeLimit > 0 ? clampPercent((remaining / safeLimit) * 100) : 0
  return {
    used: safeUsed,
    remaining,
    limit: safeLimit,
    percentRemaining,
    renewsAt: asNonEmptyString(obj.renewsAt)
  }
}

function parseFiveHour(raw: Record<string, unknown>): FiveHourQuota | null {
  if (isRecord(raw.rollingFiveHourLimit)) {
    const r = raw.rollingFiveHourLimit
    const max = asFiniteNumber(r.max)
    const remaining = asFiniteNumber(r.remaining)
    if (max !== null && remaining !== null) {
      const safeMax = Math.max(0, max)
      const safeRemaining = Math.max(0, Math.min(safeMax, remaining))
      const used = Math.max(0, safeMax - safeRemaining)
      const percentRemaining = safeMax > 0 ? clampPercent((safeRemaining / safeMax) * 100) : 0
      const limited = r.limited === true || (safeMax > 0 && safeRemaining <= 0)
      return {
        source: 'rollingFiveHourLimit',
        used,
        remaining: safeRemaining,
        limit: safeMax,
        percentRemaining,
        limited,
        renewsAt: asNonEmptyString(r.nextTickAt) ?? asNonEmptyString(r.renewsAt),
        tickPercent: asFiniteNumber(r.tickPercent)
      }
    }
  }

  const sub = parseCounter(raw.subscription)
  if (sub) {
    return {
      source: 'subscription',
      used: sub.used,
      remaining: sub.remaining,
      limit: sub.limit,
      percentRemaining: sub.percentRemaining,
      limited: sub.limit > 0 && sub.remaining <= 0,
      renewsAt: sub.renewsAt,
      tickPercent: null
    }
  }

  return null
}

function parseWeekly(raw: Record<string, unknown>): WeeklyQuota | null {
  if (isRecord(raw.planWeeklyLimit)) {
    const w = raw.planWeeklyLimit
    const pct = asFiniteNumber(w.percentRemaining)
    if (pct !== null) {
      return {
        source: 'planWeeklyLimit',
        percentRemaining: clampPercent(pct),
        nextRegenAt: asNonEmptyString(w.nextRegenAt),
        nextRegenPercent: asFiniteNumber(w.nextRegenPercent),
        remainingCredits: asFiniteNumber(w.remainingCredits),
        maxCredits: asFiniteNumber(w.maxCredits)
      }
    }
  }

  if (isRecord(raw.weeklyTokenLimit)) {
    const w = raw.weeklyTokenLimit
    const maxCredits = asFiniteNumber(w.maxCredits)
    const remainingCredits = asFiniteNumber(w.remainingCredits)
    let pct = asFiniteNumber(w.percentRemaining)
    if (pct === null && maxCredits !== null && maxCredits > 0 && remainingCredits !== null) {
      pct = (remainingCredits / maxCredits) * 100
    }
    if (pct !== null) {
      return {
        source: 'weeklyTokenLimit',
        percentRemaining: clampPercent(pct),
        nextRegenAt: asNonEmptyString(w.nextRegenAt),
        nextRegenPercent: asFiniteNumber(w.nextRegenPercent),
        remainingCredits,
        maxCredits
      }
    }
  }

  return null
}

export function parseSyntheticQuotas(raw: unknown, now = Date.now()): QuotaSnapshot {
  if (!isRecord(raw)) {
    throw new Error('Unexpected response from Synthetic quotas API')
  }

  const fiveHour = parseFiveHour(raw)
  const weekly = parseWeekly(raw)
  const searchHourly = isRecord(raw.search) ? parseCounter(raw.search.hourly) : null
  const freeToolCalls = parseCounter(raw.freeToolCalls)

  if (!fiveHour && !weekly && !searchHourly && !freeToolCalls) {
    throw new Error('Synthetic quotas response contained no recognized quota fields')
  }

  return {
    fetchedAt: now,
    fiveHour,
    weekly,
    searchHourly,
    freeToolCalls
  }
}

export function formatCompactPercent(percent: number): string {
  const clamped = clampPercent(percent)
  if (clamped > 0 && clamped < 1) {
    return `${clamped.toFixed(1)}%`
  }
  return `${Math.round(clamped)}%`
}

export function formatDetailedPercent(percent: number): string {
  const clamped = clampPercent(percent)
  if (Number.isInteger(clamped) || Math.abs(clamped - Math.round(clamped)) < 0.05) {
    return `${Math.round(clamped)}%`
  }
  return `${clamped.toFixed(1)}%`
}

export function formatCountdown(isoTimestamp: string | null, now = Date.now()): string | null {
  if (!isoTimestamp) return null
  const targetMs = Date.parse(isoTimestamp)
  if (!Number.isFinite(targetMs)) return null
  const diffMs = targetMs - now
  if (diffMs <= 0) return 'now'
  const totalMinutes = Math.floor(diffMs / 60_000)
  if (totalMinutes < 1) return '<1m'
  const days = Math.floor(totalMinutes / (60 * 24))
  const hours = Math.floor((totalMinutes % (60 * 24)) / 60)
  const minutes = totalMinutes % 60
  if (days > 0) {
    return hours > 0 ? `${days}d ${hours}h` : `${days}d`
  }
  if (hours > 0) {
    return minutes > 0 ? `${hours}h ${minutes}m` : `${hours}h`
  }
  return `${minutes}m`
}

export function computeQuotaTone(snapshot: QuotaSnapshot, settings: PluginSettings): StatusTone {
  const percentages: number[] = []
  if (snapshot.fiveHour) {
    if (snapshot.fiveHour.limited) return 'danger'
    percentages.push(snapshot.fiveHour.percentRemaining)
  }
  if (snapshot.weekly) {
    percentages.push(snapshot.weekly.percentRemaining)
  }
  if (percentages.length === 0 && snapshot.searchHourly) {
    percentages.push(snapshot.searchHourly.percentRemaining)
  }
  if (percentages.length === 0) return 'neutral'

  const lowest = Math.min(...percentages)
  if (lowest <= settings.dangerThresholdPercent) return 'danger'
  if (lowest <= settings.warningThresholdPercent) return 'warning'
  return 'neutral'
}

function formatPrimaryText(snapshot: QuotaSnapshot, mode: DisplayMode): string {
  const { fiveHour, weekly, searchHourly } = snapshot

  if (mode === 'weekly' && weekly) {
    return `Synthetic Wk ${formatCompactPercent(weekly.percentRemaining)}`
  }
  if (mode === 'fiveHour' && fiveHour) {
    return `Synthetic 5h ${formatCompactPercent(fiveHour.percentRemaining)}`
  }
  if (mode === 'requests') {
    const parts: string[] = []
    if (fiveHour) {
      parts.push(`${Math.round(fiveHour.used)}/${Math.round(fiveHour.limit)}`)
    }
    if (weekly) {
      parts.push(`Wk ${formatCompactPercent(weekly.percentRemaining)}`)
    }
    if (parts.length > 0) return `Synthetic ${parts.join(' · ')}`
  }

  // Default ('both') or fallback if the chosen quota isn't present on this plan
  const parts: string[] = []
  if (fiveHour) {
    parts.push(`5h ${formatCompactPercent(fiveHour.percentRemaining)}`)
  }
  if (weekly) {
    parts.push(`Wk ${formatCompactPercent(weekly.percentRemaining)}`)
  }
  if (parts.length === 0 && searchHourly) {
    parts.push(`Search ${formatCompactPercent(searchHourly.percentRemaining)}`)
  }
  return parts.length > 0 ? `Synthetic ${parts.join(' · ')}` : 'Synthetic OK'
}

function formatTooltipLines(
  snapshot: QuotaSnapshot,
  now: number,
  staleError: string | null
): string {
  const lines: string[] = ['Synthetic Usage Limits']

  if (snapshot.fiveHour) {
    const fh = snapshot.fiveHour
    const renew = formatCountdown(fh.renewsAt, now)
    const renewSuffix = renew ? ` · renews ${renew === 'now' ? 'now' : `in ${renew}`}` : ''
    const limitedSuffix = fh.limited ? ' [LIMITED]' : ''
    lines.push(
      `5h Window: ${Math.round(fh.used)} / ${Math.round(fh.limit)} used (${formatDetailedPercent(fh.percentRemaining)} left)${limitedSuffix}${renewSuffix}`
    )
  }

  if (snapshot.weekly) {
    const wk = snapshot.weekly
    const regenTime = formatCountdown(wk.nextRegenAt, now)
    let regenSuffix = ''
    if (regenTime) {
      const amount = wk.nextRegenPercent !== null ? `+${wk.nextRegenPercent}% ` : 'regen '
      regenSuffix = ` (${amount}${regenTime === 'now' ? 'now' : `in ${regenTime}`})`
    }
    const creditsSuffix =
      wk.remainingCredits !== null && wk.maxCredits !== null
        ? ` · ${Math.round(wk.remainingCredits).toLocaleString('en-US')} / ${Math.round(wk.maxCredits).toLocaleString('en-US')} credits`
        : ''
    lines.push(`Weekly: ${formatDetailedPercent(wk.percentRemaining)} remaining${creditsSuffix}${regenSuffix}`)
  }

  if (snapshot.searchHourly) {
    const s = snapshot.searchHourly
    const renew = formatCountdown(s.renewsAt, now)
    const renewSuffix = renew ? ` · resets ${renew === 'now' ? 'now' : `in ${renew}`}` : ''
    lines.push(`Search (hourly): ${Math.round(s.used)} / ${Math.round(s.limit)} used${renewSuffix}`)
  }

  if (snapshot.freeToolCalls) {
    const f = snapshot.freeToolCalls
    lines.push(`Free tool calls: ${Math.round(f.used)} / ${Math.round(f.limit)} used`)
  }

  if (staleError) {
    lines.push(`Last refresh failed: ${staleError}`)
  }

  lines.push('Click to refresh')
  return lines.join('\n')
}

export function formatStatusBarPresentation(
  state: QuotaState,
  now = Date.now()
): StatusBarPresentation {
  if (!state.configured) {
    return {
      text: 'Synthetic: Set API key',
      icon: 'gauge',
      tone: 'neutral',
      tooltip:
        'Synthetic API key not configured.\nOpen the Synthetic Usage panel in the right sidebar to save your key.',
      visible: true
    }
  }

  if (state.status === 'loading' && !state.snapshot) {
    return {
      text: 'Synthetic …',
      icon: 'gauge',
      tone: 'neutral',
      tooltip: 'Fetching Synthetic usage limits…',
      visible: true
    }
  }

  if (state.status === 'error' && state.errorKind === 'auth') {
    return {
      text: 'Synthetic: Invalid key',
      icon: 'error',
      tone: 'danger',
      tooltip: `${state.error ?? 'Authentication failed.'}\nOpen the Synthetic Usage panel to update your API key.`,
      visible: true
    }
  }

  if (state.snapshot) {
    const baseText = formatPrimaryText(state.snapshot, state.settings.displayMode)
    const baseTone = computeQuotaTone(state.snapshot, state.settings)
    const hasError = state.status === 'error' && state.error !== null
    const tone: StatusTone = hasError && baseTone === 'neutral' ? 'warning' : baseTone
    const icon: StatusIcon =
      tone === 'danger' ? 'error' : tone === 'warning' ? 'warning' : 'gauge'
    return {
      text: hasError ? `${baseText} (!)` : baseText,
      icon,
      tone,
      tooltip: formatTooltipLines(state.snapshot, now, hasError ? state.error : null),
      visible: true
    }
  }

  // Error with no cached snapshot
  const shortError =
    state.errorKind === 'rate_limit'
      ? 'Synthetic: Rate limited'
      : state.errorKind === 'network'
        ? 'Synthetic: Offline'
        : 'Synthetic: Error'

  return {
    text: shortError,
    icon: state.errorKind === 'network' || state.errorKind === 'rate_limit' ? 'warning' : 'error',
    tone: state.errorKind === 'network' || state.errorKind === 'rate_limit' ? 'warning' : 'danger',
    tooltip: `${state.error ?? 'Failed to fetch Synthetic quotas.'}\nClick to retry.`,
    visible: true
  }
}

export function formatSummaryMessage(state: QuotaState, now = Date.now()): string {
  if (!state.configured) {
    return 'Synthetic API key not configured. Open the Synthetic Usage panel in the right sidebar to add your key.'
  }
  if (state.status === 'error') {
    return `Synthetic quota refresh failed: ${state.error ?? 'Unknown error'}`
  }
  if (!state.snapshot) {
    return 'Synthetic quota is loading…'
  }
  const parts: string[] = []
  if (state.snapshot.fiveHour) {
    const fh = state.snapshot.fiveHour
    parts.push(`5h: ${Math.round(fh.used)}/${Math.round(fh.limit)} (${formatDetailedPercent(fh.percentRemaining)} left)`)
  }
  if (state.snapshot.weekly) {
    const wk = state.snapshot.weekly
    const regen = formatCountdown(wk.nextRegenAt, now)
    parts.push(
      `Weekly: ${formatDetailedPercent(wk.percentRemaining)} left${regen ? ` (regen in ${regen})` : ''}`
    )
  }
  return parts.length > 0 ? `Synthetic — ${parts.join(' · ')}` : 'Synthetic quota refreshed.'
}
