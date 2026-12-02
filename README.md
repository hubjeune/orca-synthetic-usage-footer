# Synthetic Usage for Orca

An Orca plugin that polls the [Synthetic](https://synthetic.new) quota endpoint (`GET https://api.synthetic.new/v2/quotas`) and displays your live weekly and search usage limits in Orca, alongside a detailed right-sidebar panel.

Quota checks to `/v2/quotas` do not count against your Synthetic usage limits.

Source: [github.com/hubjeune/synthetic-usage](https://github.com/hubjeune/synthetic-usage)

## Features

- **Footer status bar indicator**: Shows your weekly and search remaining quota at a glance (e.g. `Synthetic Wk 77% · Search 99%`), with automatic warning/danger tone highlighting as limits get low.
- **Hover tooltip**: Displays the weekly remaining quota and next regen countdown, the hourly search quota and reset countdown, and free tool calls when present.
- **Click to refresh**: Clicking the status bar item (or running **Refresh Synthetic Usage** from the command palette) fetches fresh quotas immediately.
- **Right-sidebar panel**: View progress bars for the weekly and search limits and save your Synthetic API key securely in your OS keyring via Orca's encrypted `secrets` store.
- **Configurable settings**: Customize the footer bar format (`both`, `weekly`, `search`), polling interval, warning/danger thresholds, and API base URL in **Settings → Plugins → Synthetic Usage for Orca**.

The retired Synthetic five-hour limit is no longer parsed, displayed, or configurable.

## Where the limits appear

The plugin contributes a status bar item to Orca's footer and a detailed panel in Orca's right sidebar. Orca 1.4.287 (public plugin API 1.10) does not expose its built-in provider usage footer or usage popover to plugins. The built-in usage area only renders Orca's own provider fetchers, so the Synthetic weekly and search limits cannot be merged into that native list yet. The plugin uses the supported `contributes.statusBarItems` and `contributes.panels` integration points instead of private APIs.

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
