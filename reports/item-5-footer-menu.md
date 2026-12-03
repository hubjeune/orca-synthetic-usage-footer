# Item 5: compact footer and sidebar/menu contract

Checked 2026-12-03 in the isolated worktree `/Users/ehlejeune/orca/workspaces/synthetic-usage/synthetic-footer-menu`, branch `hubjeune/synthetic-footer-menu`, based on merged commit `4d4f54cf80276bec4b5d5bac4ea533136ac8b057`.

The separately authorized compact footer cleanup is implemented. The requested right-click menu and removal of the persistent panel entry remain blocked by the installed Orca contract. The existing gauge entry and left-click refresh behavior are preserved; no substitute action was introduced. No active plugin was installed, loaded, reloaded or updated, and nothing was pushed or published.

## Visible behavior

| State/mode | Footer text |
| --- | --- |
| Both | `Synthetic Wk 77% · 3m \| Search 99% · 1h` |
| Weekly | `Synthetic Wk 77% · 3m` |
| Search | `Synthetic Search 99% · 1h` |
| Missing event times | `Synthetic Wk 50% \| Search 50%` |
| Expired weekly event, stale cached quotas | `Synthetic Wk 50% · now \| Search 50% · 56m !` |

Percentages still mean remaining quota. Bars and the words `regen`/`reset` are absent from the footer. The tooltip retains the event explanation, for example `Weekly: 77.2% remaining · regen +2% in 3m (may be partial)` and `Search: 3 / 250 used (98.8% left) · resets in 1h`; longer durations retain finer detail such as `2h 5m`. Expanded tooltips are bounded to Orca's 256-character limit so optional credits/free-call details and stale errors cannot cause the entire footer update to be refused.

Settings keys, modes, fallback to an available limit, authentication, warning/danger tones, missing/invalid timestamps, `<1m`, `now`, distant dates, cached failures and independent countdown/poll timer disposal remain intact. The detailed panel retains its graphical progress bars.

Changed files: `src/quota.ts`, `src/quota.test.ts`, `src/worker.test.ts`, `orca-plugin.json`, `README.md`, and this report. The commit containing this report is the local deliverable revision.

## Installed host evidence

Host: Orca **1.4.287**, build commit `010d60b4e557381473bb7667f1f8d689e183b1ba`, public plugin host API **1.10**. Version evidence: `/Applications/Orca.app/Contents/Resources/orca-local-build.json`; API typings were generated locally with `orca plugin types . --json`.

For the following paths, `R` is `/Applications/Orca.app/Contents/Resources/app.asar.unpacked/out`. These files were only read.

1. **No status-item menu contract.** `R/shared/plugins/contributions/plugin-status-bar-item-contribution.js:19` defines only text/icon/tone/tooltip; lines 35–43 add `id` and `command` in a strict object. Lines 49–52 allow only those display fields plus runtime visibility. `plugin-contribution-points.js:21` lists all supported contribution families; there is no menu family, and `manifest/plugin-manifest.js` also makes `contributes` strict.
2. **The renderer has one press action and the existing global footer menu.** `R/renderer/assets/StatusBar-Dd9p0JxK.js`, `lr()` (character offset 27450) resolves only the status item's contributed command. `gr()` (offset 28691, line 2) renders its button with `onClick`; it has no per-item context-menu handler. `Ho()` (offset 135205, line 3) installs the footer's `onContextMenuCapture` and opens the host's fixed customization menu `Mo()`. The target policy in `status-bar-context-menu-policy-C6FW2OAq.js`, `rt()` (offset 33895), does not exempt plugin status buttons. No plugin menu commands are injected into that host menu.
3. **A declared panel automatically supplies an activity-bar entry.** `R/shared/plugins/contributions/plugin-panel-contribution.js:88` is strict and accepts only `id`, `title`, `icon`, `entry`, `ui`. Its icon documentation at line 95 explicitly says the default is `puzzle`. `R/renderer/assets/code-font-smoothing-Bmc_FmYT.js`, `li()` (offset 83606), collects every enabled plugin panel. `App-Ct5tcRqj.js`, `iYe()` (offset 1760270, line 110), maps those panels directly into activity-bar items. There is no separate Synthetic sidebar-icon contribution to remove while retaining the panel. Removing `panels[0].icon` would replace the gauge with the default puzzle icon; removing the panel would remove the registered target itself.
4. **No public worker method or command alias opens a plugin panel.** Generated `.orca/types/orca-worker/index.d.ts:43` exposes only panel `handle` and `post`. `.orca/types/orca-host/index.d.ts:213` and `R/shared/plugins/contributions/plugin-command-actions.js:9` define the closed built-in action set: the right-sidebar toggle and built-in Explorer/Search/Source Control/Checks/Ports panels, with no plugin-panel target. A generic right-sidebar toggle neither selects Synthetic nor guarantees opening it. The installed packed `out/main/chunks/main-lazy-plugins-DssbCVsz.js`, `am()`/`sm()` at line 598, checks the method registry and dispatch table and returns `unknown_method` for absent methods.
5. **The CLI opening route is separate from the plugin host API.** `R/cli/plugins/view/plugin-view.js:148` uses runtime RPC `plugins.open`. `R/renderer/assets/plugin-view-request-handler-BgKOQWbe.js` verifies the panel is registered, then calls `setRightSidebarTab(o)` and `setRightSidebarOpen(true)` (offset 20594). This establishes that host machinery exists, but does not expose a status-item context menu, worker host method or icon-free panel registration. The CLI route was inspected, not invoked against the active plugin.

For identification, SHA-256 of `StatusBar-Dd9p0JxK.js` is `f6d44fde2fa92e0dfaaf1c0c70914da566f0bcfdeeb0337f93ec93c5ab992406`; the packed main plugin chunk is `ff9c029e8676c2515bc436f014bea8fb0f9fd836055e31fa05e3ae86825febf0`. The latter was extracted read-only into this worktree's ignored `.orca/host-inspection/` for inspection. Offsets above are zero-based character offsets in the installed bundles.

## Real CLI contract probes

Isolated copies of the original plugin live under ignored `.orca/footer-contract/<probe>/`; no invalid proposal was added to the production manifest. Each was passed to `orca plugin validate <probe-folder> --json`.

| Probe | Result |
| --- | --- |
| Add status item `contextMenu: [{title: "Open sidebar", command: "synthetic.openSidebar"}]` | Exit 2: `contributes.statusBarItems[0]: unknown key "contextMenu"` |
| Add `contributes.menus` | Exit 2: `contributes: unknown key "menus"` |
| Add panel `showInSidebar: false` | Exit 2: `contributes.panels[0]: unknown key "showInSidebar"` |
| Omit panel `icon` | Exit 0; schema explicitly documents the puzzle fallback, not removal |
| Add command alias `action: "plugin.panel.open"` | Exit 2: `contributes.commands[1].action: unknown built-in action: plugin.panel.open` |
| Add worker `orca.host.call('panels.open', {id: 'usage'})` | Validator exits 0; this is **not** evidence of support. Type checking this fixture rejects it with TS2345: `"panels.open"` is not assignable to `HostMethodFor<"worker">`; the exhaustive API/dispatch evidence above establishes the limitation. |

Raw validation output, probe manifests and the rejected fixture's type-check output are preserved in `.orca/footer-contract/`. These are local diagnostic artifacts, excluded from the deliverable commit.

## Validation and preview

- `orca plugin types . --json`: exit 0; generated typings match this installed host.
- `orca plugin validate . --json`: exit 0; valid production manifest, no errors.
- `orca plugin test . --json`: exit 0; **27 tests pass**, including worker-to-host status updates, both/single display modes, available-limit fallback, zero/over-limit percentages, missing and expired times, fuller tooltip timing, 64-character text/256-character tooltip bounds, authentication, stale data and disposal of both timers.
- `orca plugin check . --json`: exit 0; all **four** panel scenarios (`unconfigured`, `healthy`, `lowQuota`, `authError`) have no issues or warnings.
- `npm exec --yes --package typescript -- tsc --noEmit`: exit 0.
- `git diff --check`: exit 0.

Logs are in ignored `.orca/footer-contract/`. These checks use Orca's installed authoring tools, transpiler, schemas and test-kit stand-in host; they do not activate the plugin or prove live footer appearance.

Attempted the supported isolated preview: `orca plugin shot . --panel usage --scenario healthy --width 400 --out .orca/footer-contract/healthy.png --json`. The host returned `invalid_argument`: **"shot --scenario draws its preview inside Orca's window, so it needs the window hidden or minimized"**. No screenshot was produced. The user's visible Orca window was not hidden/minimized, and no active panel or plugin was switched. This panel replay also cannot preview a new footer contribution. New live footer/menu visual behavior has therefore not been verified.

## Smallest remaining host capability

The desired action is a footer right-click menu with **Open sidebar** that selects the existing `usage` panel and ensures its right sidebar is open; it should be idempotent and preserve left-click refresh. It is not implemented on this host.

The smallest host addition is (1) a status-item context-menu entry that can directly target one of the plugin's declared panel IDs, and (2) an opt-out from that panel's automatic activity-bar entry while keeping it registered/openable. Alternatively, a menu entry bound to a contributed worker command would also require a public own-panel `open` host method. These are proposed capabilities, not currently accepted manifest fields or methods. Orca itself and installed files were not patched. The compact footer cleanup can be reviewed and landed independently when authorized; menu/icon replacement needs those host capabilities first.
