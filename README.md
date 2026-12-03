# orca-synthetic-usage-footer

An Orca plugin that polls the [Synthetic](https://synthetic.new) quota endpoint (`GET https://api.synthetic.new/v2/quotas`) and displays your live weekly and search usage limits in Orca, alongside a detailed right-sidebar panel.

Quota checks to `/v2/quotas` do not count against your Synthetic usage limits.

Source: [github.com/hubjeune/orca-synthetic-usage-footer](https://github.com/hubjeune/orca-synthetic-usage-footer)

## Features

- **Footer status bar indicator**: Shows percentages of quota **remaining** with short event countdowns (e.g. `Synthetic Wk 77% · 3m | Search 99% · 1h`), with automatic warning/danger tone highlighting as limits get low. Weekly-only and search-only modes show `Synthetic Wk 77% · 3m` and `Synthetic Search 99% · 1h`.
- **Hover tooltip**: Explains remaining percentages, the weekly regeneration (which may be partial), and the hourly search reset, with fuller countdowns and free tool calls when present.
- **Click to refresh**: Clicking the status bar item (or running **Refresh orca-synthetic-usage-footer** from the command palette) fetches fresh quotas immediately.
- **Right-sidebar panel**: View progress bars for the weekly and search limits and save your Synthetic API key securely in your OS keyring via Orca's encrypted `secrets` store.
- **Configurable settings**: Customize the footer bar format (`both`, `weekly`, `search`), polling interval, warning/danger thresholds, and API base URL in **Settings → Plugins → orca-synthetic-usage-footer**.

Tooltips stay within Orca's 256-character limit in every state. Quota percentages, regeneration/reset timing, the partial-regeneration note and a concise stale-data reason take priority; credit counts, request counts and free-tool-call details appear when space permits. Request failures use safe authentication, timeout, network, HTTP or invalid-response messages instead of forwarding exception text or response bodies to the UI or logs.

The retired Synthetic five-hour limit is no longer parsed, displayed, or configurable.

## Where the limits appear

The plugin contributes a status bar item to Orca's footer and a detailed panel in Orca's right sidebar. Orca 1.4.287 (public plugin API 1.10) does not expose its built-in provider usage footer or usage popover to plugins. The built-in usage area only renders Orca's own provider fetchers, so the Synthetic weekly and search limits cannot be merged into that native list yet. The plugin uses the supported `contributes.statusBarItems` and `contributes.panels` integration points instead of private APIs.

The status item API accepts plain text, icon, tone, tooltip and visibility. The footer keeps just weekly/search labels, remaining percentages and short countdowns; progress bars and the words `regen`/`reset` are omitted from this compact text. Percentages always show **remaining** quota independently of Orca's native used/remaining preference, which this plugin API does not expose. The tooltip makes that meaning explicit.

The weekly countdown uses the API-provided `nextRegenAt` (a replenishment, not necessarily a full reset); search uses its API-provided `renewsAt` reset. These are quota events, not the next polling time. Countdown units follow the native providers' compact `m`, `h`, `d` convention. The footer uses only the leading unit (e.g. `1h`); the tooltip retains finer detail (e.g. `1h 5m`), labels the event and shows the weekly replenishment amount when provided. Durations of 100 days or more display `>99d`, keeping the text compact and within the host's 64-character limit, including the stale `!` marker. Times display with `<1m` for a future event less than a minute away and `now` for an elapsed timestamp. Missing or invalid timestamps and their adjacent dot are omitted. The footer redraws every minute without fetching; elapsed times never cause the plugin to assume the quota has replenished. A zero search limit displays `0%` without dividing by zero. The existing display modes still choose both limits, weekly only, or search only, with a fallback to the available limit.

Event timestamps use full calendar dates and times with seconds and an explicit `Z` or `±HH:mm` offset, as in the [Synthetic quota example](https://dev.synthetic.new/docs/synthetic/quotas). Optional fractional seconds and valid offsets retain their precision; invalid calendar/clock values, numeric date spellings such as `"0"` and arbitrary strings become absent fields before live or cached snapshots enter state. Otherwise valid quota values remain available without a fabricated countdown.

Orca 1.4.287 does not support a plugin-specific footer right-click menu, a worker action to open a plugin panel, or a panel declaration that omits its activity-bar entry. The existing gauge entry therefore remains the route to the panel. Removing its `icon` property would show Orca's default puzzle icon instead. See [the footer menu contract report](reports/item-5-footer-menu.md) for installed schema/renderer evidence and the host capabilities needed to replace that entry safely.

## Install

Install directly in Orca from GitHub:

```sh
orca plugin install hubjeune/orca-synthetic-usage-footer
```

Or load this folder locally as a development plugin:

```sh
orca plugin dev load .
```

Orca prints the capabilities and an `--approve <fingerprint>` command — re-run with that flag to approve and start the plugin.

Then open the **orca-synthetic-usage-footer** panel in Orca's right sidebar (gauge icon) and paste your Synthetic API key. It is stored encrypted in your OS keyring via Orca secrets and the status bar updates immediately.

The manifest ID remains `synthetic-usage` (local development key: `local.synthetic-usage`) so existing API keys, settings and stored data are retained across the rename.

## Development

```sh
orca plugin types .      # Refresh .orca/types/ TypeScript definitions
orca plugin validate .   # Validate manifest and host API usage
orca plugin check .      # Render panel check scenarios against a mock host
orca plugin test .       # Run unit, worker, and panel tests
orca plugin dev watch .  # Watch and hot-reload in Orca
```
