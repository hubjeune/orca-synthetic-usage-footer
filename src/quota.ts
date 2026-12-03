export type DisplayMode = 'both' | 'weekly' | 'search'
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

const VALID_DISPLAY_MODES: readonly DisplayMode[] = ['both', 'weekly', 'search']
const LEGACY_DISPLAY_MODES: Record<string, DisplayMode> = {
  fiveHour: 'both',
  requests: 'both'
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function asFiniteNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function asNonEmptyString(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null
}

/** Full zoned API date-times, e.g. https://dev.synthetic.new/docs/synthetic/quotas.
 * Keep valid offsets and fractional precision; reject legacy Date.parse spellings
 * and calendar/clock overflow before JavaScript can normalize them. */
export function normalizeEventTimestamp(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const match = /^(\d{4})-(\d{2})-(\d{2})[Tt](\d{2}):(\d{2}):(\d{2})(?:\.\d+)?([Zz]|[+-]\d{2}:\d{2})$/.exec(value)
  if (!match || match[0] !== value) return null
  const [, yearText, monthText, dayText, hourText, minuteText, secondText, zone] = match
  const year = Number(yearText)
  const month = Number(monthText)
  const day = Number(dayText)
  const leapYear = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0)
  const daysInMonth = [31, leapYear ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
  if (month < 1 || month > 12 || day < 1 || day > daysInMonth[month - 1] ||
      Number(hourText) > 23 || Number(minuteText) > 59 || Number(secondText) > 59) return null
  if (zone.toUpperCase() !== 'Z' && (Number(zone.slice(1, 3)) > 23 || Number(zone.slice(4)) > 59)) return null
  const timestamp = value.toUpperCase()
  return Number.isFinite(Date.parse(timestamp)) ? timestamp : null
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
      : typeof rawMode === 'string' && rawMode in LEGACY_DISPLAY_MODES
        ? LEGACY_DISPLAY_MODES[rawMode]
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
    renewsAt: normalizeEventTimestamp(obj.renewsAt)
  }
}

function parseWeekly(raw: Record<string, unknown>): WeeklyQuota | null {
  if (isRecord(raw.planWeeklyLimit)) {
    const w = raw.planWeeklyLimit
    const pct = asFiniteNumber(w.percentRemaining)
    if (pct !== null) {
      return {
        source: 'planWeeklyLimit',
        percentRemaining: clampPercent(pct),
        nextRegenAt: normalizeEventTimestamp(w.nextRegenAt),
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
        nextRegenAt: normalizeEventTimestamp(w.nextRegenAt),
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

  const weekly = parseWeekly(raw)
  const searchHourly = isRecord(raw.search) ? parseCounter(raw.search.hourly) : null
  const freeToolCalls = parseCounter(raw.freeToolCalls)

  if (!weekly && !searchHourly && !freeToolCalls) {
    throw new Error('Synthetic quotas response contained no recognized quota fields')
  }

  return {
    fetchedAt: now,
    weekly,
    searchHourly,
    freeToolCalls
  }
}

/** Rebuild legacy persisted snapshots through the same boundary as live quotas. */
export function parseCachedSnapshot(value: unknown): QuotaSnapshot | null {
  if (!isRecord(value)) return null
  const fetchedAt = asFiniteNumber(value.fetchedAt)
  if (fetchedAt === null) return null
  const weekly = isRecord(value.weekly) ? value.weekly : null
  const counter = (raw: unknown): unknown => isRecord(raw)
    ? { limit: raw.limit, requests: raw.used, renewsAt: raw.renewsAt }
    : null
  try {
    return parseSyntheticQuotas({
      planWeeklyLimit: weekly?.source === 'planWeeklyLimit' ? weekly : null,
      weeklyTokenLimit: weekly?.source === 'weeklyTokenLimit' ? weekly : null,
      search: { hourly: counter(value.searchHourly) },
      freeToolCalls: counter(value.freeToolCalls)
    }, fetchedAt)
  } catch {
    return null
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
  const timestamp = normalizeEventTimestamp(isoTimestamp)
  if (!timestamp) return null
  const targetMs = Date.parse(timestamp)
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
  if (snapshot.weekly) {
    percentages.push(snapshot.weekly.percentRemaining)
  }
  if (snapshot.searchHourly) {
    percentages.push(snapshot.searchHourly.percentRemaining)
  }
  if (percentages.length === 0) return 'neutral'

  const lowest = Math.min(...percentages)
  if (lowest <= settings.dangerThresholdPercent) return 'danger'
  if (lowest <= settings.warningThresholdPercent) return 'warning'
  return 'neutral'
}

function formatFooterQuota(
  label: string,
  percentRemaining: number,
  timestamp: string | null,
  now: number
): string {
  const countdown = formatCountdown(timestamp, now)
  // The host caps the entire status text at 64 characters. Use the leading
  // duration unit here; the tooltip keeps the full countdown. Bound very distant
  // dates too, so both limits plus a stale marker always fit the host contract.
  let compactTime = countdown?.split(' ')[0] ?? null
  if (compactTime?.endsWith('d') && Number.parseInt(compactTime, 10) > 99) compactTime = '>99d'
  const time = compactTime ? ` · ${compactTime}` : ''
  return `${label} ${formatCompactPercent(percentRemaining)}${time}`
}

function formatPrimaryText(snapshot: QuotaSnapshot, mode: DisplayMode, now: number): string {
  const { weekly, searchHourly } = snapshot
  const weeklyText = weekly
    ? formatFooterQuota('Wk', weekly.percentRemaining, weekly.nextRegenAt, now)
    : null
  const searchText = searchHourly
    ? formatFooterQuota('Search', searchHourly.percentRemaining, searchHourly.renewsAt, now)
    : null

  if (mode === 'weekly' && weeklyText) {
    return `Synthetic ${weeklyText}`
  }
  if (mode === 'search' && searchText) {
    return `Synthetic ${searchText}`
  }

  // Default ('both') or fallback if the chosen quota isn't present on this plan.
  const parts: string[] = []
  if (weeklyText) {
    parts.push(weeklyText)
  }
  if (searchText) {
    parts.push(searchText)
  }
  return parts.length > 0 ? `Synthetic ${parts.join(' | ')}` : 'Synthetic OK'
}

const TOOLTIP_MAX_LENGTH = 256

function limitText(text: string, maxLength: number): string {
  return text.length <= maxLength ? text : `${text.slice(0, maxLength - 1)}…`
}

function formatErrorTooltip(message: string, guidance: string): string {
  return `${limitText(message, TOOLTIP_MAX_LENGTH - guidance.length - 1)}\n${guidance}`
}

function formatTooltipLines(
  snapshot: QuotaSnapshot,
  now: number,
  staleError: string | null
): string {
  const lines: string[] = ['Synthetic Usage Limits']
  const upgrades: { index: number; text: string }[] = []
  const optional: string[] = []

  if (snapshot.weekly) {
    const wk = snapshot.weekly
    const regenTime = formatCountdown(wk.nextRegenAt, now)
    let regenSuffix = ''
    if (regenTime) {
      regenSuffix = ` · regen ${regenTime === 'now' ? 'now' : `in ${regenTime}`} (may be partial)`
    }
    const weekly = `Weekly: ${formatDetailedPercent(wk.percentRemaining)} remaining${regenSuffix}`
    if (regenTime && wk.nextRegenPercent !== null) {
      upgrades.push({ index: lines.length, text: weekly.replace(' · regen ', ` · regen +${wk.nextRegenPercent}% `) })
    }
    lines.push(weekly)
    if (wk.remainingCredits !== null && wk.maxCredits !== null) {
      optional.push(`Weekly: ${Math.round(wk.remainingCredits).toLocaleString('en-US')} / ${Math.round(wk.maxCredits).toLocaleString('en-US')} credits`)
    }
  }

  if (snapshot.searchHourly) {
    const s = snapshot.searchHourly
    const renew = formatCountdown(s.renewsAt, now)
    const renewSuffix = renew ? ` · resets ${renew === 'now' ? 'now' : `in ${renew}`}` : ''
    const percent = `${formatDetailedPercent(s.percentRemaining)} left`
    upgrades.push({
      index: lines.length,
      text: `Search: ${Math.round(s.used)} / ${Math.round(s.limit)} used (${percent})${renewSuffix}`
    })
    lines.push(`Search: ${percent}${renewSuffix}`)
  }

  if (snapshot.freeToolCalls) {
    const f = snapshot.freeToolCalls
    optional.push(`Free tool calls: ${Math.round(f.used)} / ${Math.round(f.limit)} used`)
  }

  if (staleError) {
    // Worker failures are fixed safe messages; reserve a concise reason even if
    // a caller supplies a longer one, before considering optional quota counters.
    lines.push(`Last refresh failed: ${limitText(staleError, 64)}`)
  }

  lines.push('Click to refresh')
  // Percentages, event timing/partial regeneration, stale status and the action
  // already have their space. Never slice them away to accommodate large numbers.
  for (const { index, text } of upgrades) {
    const previous = lines[index]
    lines[index] = text
    if (lines.join('\n').length > TOOLTIP_MAX_LENGTH) lines[index] = previous
  }
  for (const detail of optional) {
    const candidate = [...lines.slice(0, -1), detail, lines[lines.length - 1]]
    if (candidate.join('\n').length <= TOOLTIP_MAX_LENGTH) lines.splice(lines.length - 1, 0, detail)
  }
  return lines.join('\n')
}

function makeStatusBarPresentation(
  state: QuotaState,
  now = Date.now()
): StatusBarPresentation {
  if (!state.configured) {
    return {
      text: 'Synthetic: Set API key',
      icon: 'gauge',
      tone: 'neutral',
      tooltip:
        'Synthetic API key not configured.\nOpen the orca-synthetic-usage-footer panel in the right sidebar to save your key.',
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
      tooltip: formatErrorTooltip(state.error ?? 'Authentication failed.', 'Open the orca-synthetic-usage-footer panel to update your API key.'),
      visible: true
    }
  }

  if (state.snapshot) {
    const baseText = formatPrimaryText(state.snapshot, state.settings.displayMode, now)
    const baseTone = computeQuotaTone(state.snapshot, state.settings)
    const hasError = state.status === 'error' && state.error !== null
    const tone: StatusTone = hasError && baseTone === 'neutral' ? 'warning' : baseTone
    const icon: StatusIcon =
      tone === 'danger' ? 'error' : tone === 'warning' ? 'warning' : 'gauge'
    return {
      text: hasError ? `${baseText} !` : baseText,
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
    tooltip: formatErrorTooltip(state.error ?? 'Failed to fetch Synthetic quotas.', 'Click to retry.'),
    visible: true
  }
}

export function formatStatusBarPresentation(state: QuotaState, now = Date.now()): StatusBarPresentation {
  const presentation = makeStatusBarPresentation(state, now)
  // Enforce Orca's limit at the public boundary for every state, not just snapshots.
  return { ...presentation, tooltip: limitText(presentation.tooltip, TOOLTIP_MAX_LENGTH) }
}

export function formatSummaryMessage(state: QuotaState, now = Date.now()): string {
  if (!state.configured) {
    return 'Synthetic API key not configured. Open the orca-synthetic-usage-footer panel in the right sidebar to add your key.'
  }
  if (state.status === 'error') {
    return `Synthetic quota refresh failed: ${state.error ?? 'Unknown error'}`
  }
  if (!state.snapshot) {
    return 'Synthetic quota is loading…'
  }
  const parts: string[] = []
  if (state.snapshot.weekly) {
    const wk = state.snapshot.weekly
    const regen = formatCountdown(wk.nextRegenAt, now)
    parts.push(
      `Weekly: ${formatDetailedPercent(wk.percentRemaining)} left${regen ? ` (regen in ${regen})` : ''}`
    )
  }
  if (state.snapshot.searchHourly) {
    const search = state.snapshot.searchHourly
    const reset = formatCountdown(search.renewsAt, now)
    parts.push(
      `Search: ${Math.round(search.used)}/${Math.round(search.limit)} (${formatDetailedPercent(search.percentRemaining)} left)${reset ? ` (resets in ${reset})` : ''}`
    )
  }
  return parts.length > 0 ? `Synthetic — ${parts.join(' · ')}` : 'Synthetic quota refreshed.'
}
