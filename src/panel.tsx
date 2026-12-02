import {
  atom,
  Badge,
  Button,
  Callout,
  Card,
  Collapsible,
  EmptyState,
  Heading,
  IconButton,
  Input,
  KeyValue,
  Link,
  plugin,
  Progress,
  read,
  RelativeTime,
  Row,
  Separator,
  set,
  Spinner,
  Stack,
  Text,
  type KeyValueItem,
  type PanelContext,
  type Tone
} from 'orca'
import './protocol'
import {
  computeQuotaTone,
  formatCountdown,
  formatDetailedPercent,
  type FiveHourQuota,
  type QuotaState,
  type WeeklyQuota
} from './quota'

const quotaState = atom<QuotaState | null>(null)
const apiKeyDraft = atom('apiKeyDraft', '')
const busy = atom(false)
const actionError = atom<string | null>(null)
const actionNotice = atom<string | null>(null)

function percentTone(percent: number, warn: number, danger: number, limited = false): Tone {
  if (limited || percent <= danger) return 'danger'
  if (percent <= warn) return 'warning'
  return 'success'
}

function statusBadge(state: QuotaState): { label: string; tone: Tone } {
  if (!state.configured) return { label: 'Setup needed', tone: 'neutral' }
  if (state.status === 'loading' && !state.snapshot) return { label: 'Loading', tone: 'neutral' }
  if (state.status === 'error' && state.errorKind === 'auth') {
    return { label: 'Invalid key', tone: 'danger' }
  }
  if (state.status === 'error' && !state.snapshot) return { label: 'Error', tone: 'danger' }
  if (state.snapshot) {
    const tone = computeQuotaTone(state.snapshot, state.settings)
    if (tone === 'danger') return { label: 'Critical', tone: 'danger' }
    if (tone === 'warning') return { label: 'Low', tone: 'warning' }
    return { label: 'Healthy', tone: 'success' }
  }
  return { label: 'Ready', tone: 'neutral' }
}

async function refreshQuotas(): Promise<void> {
  set(busy, true)
  set(actionError, null)
  set(actionNotice, null)
  try {
    const next = await plugin.request('quota.refresh')
    set(quotaState, next)
  } catch (error) {
    set(actionError, error instanceof Error ? error.message : String(error))
  } finally {
    set(busy, false)
  }
}

async function saveApiKey(rawKey?: string): Promise<void> {
  const key = (rawKey ?? read(apiKeyDraft)).trim()
  if (!key) {
    set(actionError, 'Enter your Synthetic API key before saving.')
    return
  }
  set(busy, true)
  set(actionError, null)
  set(actionNotice, null)
  try {
    const next = await plugin.request('auth.setApiKey', { apiKey: key })
    set(quotaState, next)
    set(apiKeyDraft, '')
    set(actionNotice, 'API key saved securely in Orca secrets.')
  } catch (error) {
    set(actionError, error instanceof Error ? error.message : String(error))
  } finally {
    set(busy, false)
  }
}

async function clearApiKey(): Promise<void> {
  set(busy, true)
  set(actionError, null)
  set(actionNotice, null)
  try {
    const next = await plugin.request('auth.clearApiKey')
    set(quotaState, next)
    set(actionNotice, 'Saved API key removed.')
  } catch (error) {
    set(actionError, error instanceof Error ? error.message : String(error))
  } finally {
    set(busy, false)
  }
}

export function setup(ctx: PanelContext): void {
  ctx.subscriptions.push(
    plugin.on('quota.updated', (next) => {
      set(quotaState, next)
    })
  )

  void plugin
    .request('quota.getState')
    .then((initial) => {
      if (!ctx.signal.aborted) {
        set(quotaState, initial)
      }
    })
    .catch((error) => {
      if (!ctx.signal.aborted) {
        set(actionError, error instanceof Error ? error.message : String(error))
      }
    })
}

function WeeklyCard({ weekly, warn, danger }: { weekly: WeeklyQuota; warn: number; danger: number }) {
  const pct = Math.round(weekly.percentRemaining)
  const tone = percentTone(weekly.percentRemaining, warn, danger)
  const regen = formatCountdown(weekly.nextRegenAt)
  const regenLabel =
    regen !== null
      ? weekly.nextRegenPercent !== null
        ? `+${weekly.nextRegenPercent}% ${regen === 'now' ? 'now' : `in ${regen}`}`
        : regen === 'now'
          ? 'Regenerating now'
          : `Regenerates in ${regen}`
      : null

  const items: KeyValueItem[] = []
  if (weekly.remainingCredits !== null && weekly.maxCredits !== null) {
    items.push({
      label: 'Credits',
      value: `${Math.round(weekly.remainingCredits).toLocaleString('en-US')} / ${Math.round(weekly.maxCredits).toLocaleString('en-US')}`
    })
  }
  if (regenLabel) {
    items.push({ label: 'Next regen', value: regenLabel })
  }

  return (
    <Card title="Weekly Limit">
      <Stack gap="sm">
        <Row justify="between" align="center">
          <Text weight="semibold">{formatDetailedPercent(weekly.percentRemaining)} remaining</Text>
          <Badge tone={tone}>{pct}%</Badge>
        </Row>
        <Progress label="Weekly limit remaining" labelHidden value={pct} />
        {items.length > 0 ? <KeyValue label="Weekly details" items={items} /> : null}
      </Stack>
    </Card>
  )
}

function FiveHourCard({
  fiveHour,
  warn,
  danger
}: {
  fiveHour: FiveHourQuota
  warn: number
  danger: number
}) {
  const pct = Math.round(fiveHour.percentRemaining)
  const tone = percentTone(fiveHour.percentRemaining, warn, danger, fiveHour.limited)
  const renew = formatCountdown(fiveHour.renewsAt)
  const items: KeyValueItem[] = [
    {
      label: 'Used',
      value: `${Math.round(fiveHour.used)} / ${Math.round(fiveHour.limit)} requests`
    },
    {
      label: 'Remaining',
      value: `${Math.round(fiveHour.remaining)} requests`,
      tone
    }
  ]
  if (renew) {
    items.push({
      label: fiveHour.source === 'rollingFiveHourLimit' ? 'Next tick' : 'Renews',
      value: renew === 'now' ? 'now' : `in ${renew}`
    })
  }

  return (
    <Card title="5-Hour Window">
      <Stack gap="sm">
        <Row justify="between" align="center">
          <Text weight="semibold">
            {fiveHour.limited
              ? 'Rate limited'
              : `${formatDetailedPercent(fiveHour.percentRemaining)} remaining`}
          </Text>
          <Badge tone={tone}>{fiveHour.limited ? 'Limited' : `${pct}%`}</Badge>
        </Row>
        <Progress label="5-hour window remaining" labelHidden value={pct} />
        <KeyValue label="5-hour window details" items={items} />
      </Stack>
    </Card>
  )
}

function ApiKeySection({ configured, keySource }: { configured: boolean; keySource: QuotaState['keySource'] }) {
  const draft = read(apiKeyDraft)
  const isBusy = read(busy)

  const form = (
    <Stack gap="sm">
      <Input
        label="Synthetic API key"
        type="password"
        value={draft}
        placeholder="syn_..."
        disabled={isBusy}
        onChange={(value) => set(apiKeyDraft, value)}
        onSubmit={(value) => void saveApiKey(value)}
      />
      <Row gap="xs" wrap>
        <Button
          variant="solid"
          tone="accent"
          size="sm"
          disabled={isBusy || draft.trim().length === 0}
          onPress={() => void saveApiKey()}
        >
          Save API Key
        </Button>
        {keySource === 'secret' ? (
          <Button
            variant="ghost"
            tone="danger"
            size="sm"
            disabled={isBusy}
            onPress={() => void clearApiKey()}
          >
            Remove Key
          </Button>
        ) : null}
      </Row>
      <Text muted size="xs">
        Stored encrypted in your OS keyring via Orca secrets. Manage keys at{' '}
        <Link href="https://synthetic.new/billing">synthetic.new/billing</Link>.
      </Text>
    </Stack>
  )

  if (!configured) {
    return (
      <Card
        title="Connect Synthetic"
        description="Paste your Synthetic API key to show live usage limits in Orca's footer bar."
      >
        {form}
      </Card>
    )
  }

  return (
    <Collapsible
      title="API Key"
      description={
        keySource === 'env'
          ? 'Loaded from SYNTHETIC_API_KEY environment variable'
          : 'Saved in Orca encrypted secrets'
      }
      defaultOpen={false}
    >
      {form}
    </Collapsible>
  )
}

export default function SyntheticUsagePanel() {
  const state = read(quotaState)
  const isBusy = read(busy)
  const localError = read(actionError)
  const notice = read(actionNotice)

  if (!state) {
    return (
      <Stack gap="md">
        <Row justify="between" align="center">
          <Heading level={2}>Synthetic Usage</Heading>
          <Spinner label="Loading Synthetic usage" labelHidden />
        </Row>
        <Text muted size="sm">
          Connecting to Synthetic Usage worker…
        </Text>
      </Stack>
    )
  }

  const badge = statusBadge(state)
  const snapshot = state.snapshot
  const warn = state.settings.warningThresholdPercent
  const danger = state.settings.dangerThresholdPercent

  const secondaryItems: KeyValueItem[] = []
  if (snapshot?.searchHourly) {
    const s = snapshot.searchHourly
    const reset = formatCountdown(s.renewsAt)
    secondaryItems.push({
      label: 'Search (hourly)',
      value: `${Math.round(s.used)} / ${Math.round(s.limit)}${reset ? ` · resets ${reset === 'now' ? 'now' : `in ${reset}`}` : ''}`
    })
  }
  if (snapshot?.freeToolCalls) {
    const f = snapshot.freeToolCalls
    secondaryItems.push({
      label: 'Free tool calls',
      value: `${Math.round(f.used)} / ${Math.round(f.limit)}`
    })
  }

  return (
    <Stack gap="md">
      <Row justify="between" align="center" gap="xs">
        <Row gap="xs" align="center">
          <Heading level={2}>Synthetic Usage</Heading>
          <Badge tone={badge.tone}>{badge.label}</Badge>
        </Row>
        <IconButton
          icon="refresh"
          label="Refresh Synthetic usage"
          variant="ghost"
          size="sm"
          disabled={isBusy}
          onPress={() => void refreshQuotas()}
        />
      </Row>

      {localError ? (
        <Callout tone="danger" title="Action failed" icon="error">
          <Text size="sm">{localError}</Text>
        </Callout>
      ) : null}

      {notice ? (
        <Callout tone="success" icon="check">
          <Text size="sm">{notice}</Text>
        </Callout>
      ) : null}

      {state.status === 'error' && state.error ? (
        <Callout
          tone={state.errorKind === 'network' || state.errorKind === 'rate_limit' ? 'warning' : 'danger'}
          title={state.errorKind === 'auth' ? 'Authentication error' : 'Refresh failed'}
          icon={state.errorKind === 'network' || state.errorKind === 'rate_limit' ? 'warning' : 'error'}
        >
          <Text size="sm">{state.error}</Text>
        </Callout>
      ) : null}

      {!state.configured ? (
        <EmptyState
          title="No Synthetic API key"
          description="Add your Synthetic API key below to display your 5-hour and weekly usage limits in Orca's footer bar."
          icon="gauge"
        />
      ) : null}

      {state.configured && !snapshot && state.status === 'loading' ? (
        <Row gap="sm" align="center">
          <Spinner label="Fetching Synthetic quotas" labelHidden />
          <Text muted size="sm">
            Fetching quotas from Synthetic…
          </Text>
        </Row>
      ) : null}

      {snapshot?.weekly ? <WeeklyCard weekly={snapshot.weekly} warn={warn} danger={danger} /> : null}

      {snapshot?.fiveHour ? (
        <FiveHourCard fiveHour={snapshot.fiveHour} warn={warn} danger={danger} />
      ) : null}

      {secondaryItems.length > 0 ? (
        <Card title="Additional Limits">
          <KeyValue label="Additional limits" items={secondaryItems} />
        </Card>
      ) : null}

      {state.lastCheckedAt ? (
        <Text muted size="xs">
          Updated <RelativeTime at={state.lastCheckedAt} format="short" /> · polling every{' '}
          {state.settings.pollIntervalSeconds}s
        </Text>
      ) : null}

      <Separator />

      <ApiKeySection configured={state.configured} keySource={state.keySource} />
    </Stack>
  )
}
