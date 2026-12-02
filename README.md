# Synthetic Usage for Orca

An Orca plugin that polls the [Synthetic](https://synthetic.new) quota endpoint (`GET https://api.synthetic.new/v2/quotas`) and displays your live usage limits in Orca's footer status bar, alongside a detailed right-sidebar panel.

Quota checks to `/v2/quotas` do not count against your Synthetic usage limits.

## Features

- **Footer status bar indicator**: Shows your 5-hour window and weekly remaining quota at a glance (e.g. `Synthetic 5h 100% · Wk 77%`), with automatic warning/danger tone highlighting as limits get low.
- **Hover tooltip**: Displays full breakdown of your 5-hour window, weekly remaining quota & next regen countdown, hourly search quota, and free tool calls (when present).
- **Click to refresh**: Clicking the footer bar item (or running **Refresh Synthetic Usage** from the command palette) fetches fresh quotas immediately.
- **Right-sidebar panel**: View progress bars for each limit and save your Synthetic API key securely in your OS keyring via Orca's encrypted `secrets` store.
- **Configurable settings**: Customize footer bar format (`both`, `weekly`, `fiveHour`, `requests`), polling interval, warning/danger thresholds, and API base URL in **Settings → Plugins → Synthetic Usage**.

## Install

Install directly in Orca from GitHub:

```sh
orca plugin install hubjeune/synthetic-provider
```

Or load this folder locally as a development plugin:

```sh
orca plugin dev load .
```

Orca prints the capabilities and an `--approve <fingerprint>` command — re-run with that flag to approve and start the plugin.

Then open the **Synthetic Usage** panel in Orca's right sidebar (gauge icon) and paste your Synthetic API key. It is stored encrypted in your OS keyring via Orca secrets and the footer bar updates immediately.

## Development

```sh
orca plugin types .      # Refresh .orca/types/ TypeScript definitions
orca plugin validate .   # Validate manifest and host API usage
orca plugin check .      # Render panel check scenarios against a mock host
orca plugin test .       # Run unit, worker, and panel tests
orca plugin dev watch .  # Watch and hot-reload in Orca
```
