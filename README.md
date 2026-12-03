# Synthetic Usage for Orca

An Orca plugin that polls the [Synthetic](https://synthetic.new) quota endpoint (`GET https://api.synthetic.new/v2/quotas`) and displays your live weekly and search usage limits in Orca, alongside a detailed right-sidebar panel.

Quota checks to `/v2/quotas` do not count against your Synthetic usage limits.

Source: [github.com/hubjeune/synthetic-usage](https://github.com/hubjeune/synthetic-usage)

## Features

- **Footer status bar indicator**: Shows compact five-segment bars and percentages of quota **remaining**, with each limit's next regeneration/reset countdown (e.g. `Synthetic left Wk▰▰▰▰▱77% regen3m Search▰▰▰▰▰99% reset1h`), with automatic warning/danger tone highlighting as limits get low. Segments approximate the percentage; the number gives the finer value.
- **Hover tooltip**: Displays the weekly remaining quota and next regen countdown, the hourly search quota and reset countdown, and free tool calls when present.
- **Click to refresh**: Clicking the status bar item (or running **Refresh Synthetic Usage** from the command palette) fetches fresh quotas immediately.
- **Right-sidebar panel**: View progress bars for the weekly and search limits and save your Synthetic API key securely in your OS keyring via Orca's encrypted `secrets` store.
- **Configurable settings**: Customize the footer bar format (`both`, `weekly`, `search`), polling interval, warning/danger thresholds, and API base URL in **Settings → Plugins → Synthetic Usage for Orca**.

The retired Synthetic five-hour limit is no longer parsed, displayed, or configurable.

## Where the limits appear

The plugin contributes a status bar item to Orca's footer and a detailed panel in Orca's right sidebar. Orca 1.4.287 (public plugin API 1.10) does not expose its built-in provider usage footer or usage popover to plugins. The built-in usage area only renders Orca's own provider fetchers, so the Synthetic weekly and search limits cannot be merged into that native list yet. The plugin uses the supported `contributes.statusBarItems` and `contributes.panels` integration points instead of private APIs.

The status item API accepts plain text, icon, tone, tooltip and visibility, with no graphical progress or reset-time field. The footer therefore renders segmented text bars. The shared `left` label means their fill and percentage both show **remaining** quota, matching the native Codex, Claude and Antigravity bars in their remaining display mode. Synthetic keeps this explicit `left` label independently of Orca's native used/remaining preference, which this plugin API does not expose.

`regen` is the weekly quota's API-provided `nextRegenAt` (a replenishment, not necessarily a full reset); `reset` is search's API-provided `renewsAt`. These are quota events, not the next polling time. Countdown units follow the native providers' compact `m`, `h`, `d` convention. The footer uses only the leading unit (e.g. `1h`); the tooltip retains finer detail. Durations of 100 days or more display `>99d` to stay within the host's 64-character text limit, even with both bars and the stale `!` marker. Times display with `<1m` for a future event less than a minute away and `now` for an elapsed timestamp. Missing or invalid timestamps are omitted. The footer redraws every minute without fetching; elapsed times never cause the plugin to assume the quota has replenished. A zero search limit displays an empty bar and `0% left` without dividing by zero. The existing display modes still choose both limits, weekly only, or search only, with a fallback to the available limit.

## Install

Install directly in Orca from GitHub:

```sh
orca plugin install hubjeune/synthetic-usage
```

Or load this folder locally as a development plugin:

```sh
orca plugin dev load .
```

Orca prints the capabilities and an `--approve <fingerprint>` command — re-run with that flag to approve and start the plugin.

Then open the **Synthetic Usage** panel in Orca's right sidebar (gauge icon) and paste your Synthetic API key. It is stored encrypted in your OS keyring via Orca secrets and the status bar updates immediately.

## Development

```sh
orca plugin types .      # Refresh .orca/types/ TypeScript definitions
orca plugin validate .   # Validate manifest and host API usage
orca plugin check .      # Render panel check scenarios against a mock host
orca plugin test .       # Run unit, worker, and panel tests
orca plugin dev watch .  # Watch and hot-reload in Orca
```
