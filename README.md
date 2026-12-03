# orca-synthetic-usage-footer

Shows your [Synthetic](https://synthetic.new) weekly and search quota remaining in Orca's footer, with countdowns and a **Synthetic usage** sidebar panel.

## Install

```sh
orca plugin install hubjeune/orca-synthetic-usage-footer
```

Follow Orca's printed `--approve <fingerprint>` command to approve the plugin. Open **Synthetic usage** in the right sidebar (gauge icon) and add your API key. Orca stores it encrypted.

Click the footer item to refresh. Configure display mode, polling interval and warning thresholds under **Settings → Plugins → orca-synthetic-usage-footer**.

## Development

```sh
orca plugin dev load .
orca plugin check .
orca plugin test .
orca plugin dev watch .
```
