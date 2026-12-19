# Monit Toolkit

[![version](https://img.shields.io/badge/dynamic/regex?url=https%3A%2F%2Fraw.githubusercontent.com%2FStarlightDaemon%2Fmonit-toolkit%2Fmain%2Fmonit-toolkit.user.js&search=%40version%5Cs%2B(%5CS%2B)&replace=%241&label=version&color=blue)](CHANGELOG.md)
[![release](https://img.shields.io/github/v/release/StarlightDaemon/monit-toolkit?include_prereleases&label=release)](https://github.com/StarlightDaemon/monit-toolkit/releases)
[![license](https://img.shields.io/badge/license-MIT-green)](LICENSE)
[![Monit](https://img.shields.io/badge/Monit-6.1.0-informational)](https://mmonit.com/monit/)
![dependencies](https://img.shields.io/badge/dependencies-none-brightgreen)
![@grant](https://img.shields.io/badge/%40grant-none-brightgreen)

A userscript for the built-in web page of [Monit](https://mmonit.com/monit/) 6.1.0: a dark theme, clearer status colours and a set of small tools, each with its own on/off switch.

The script runs locally and never changes or submits Monit's forms. The optional Pause button reloads the current page when a hold ends.

## Install

[![install](https://img.shields.io/badge/install-userscript-orange)](https://github.com/StarlightDaemon/monit-toolkit/raw/main/monit-toolkit.user.js)

1. Install [Violentmonkey](https://violentmonkey.github.io/) or [Tampermonkey](https://www.tampermonkey.net/). Firefox is the main target.
2. Open [`monit-toolkit.user.js`](https://github.com/StarlightDaemon/monit-toolkit/raw/main/monit-toolkit.user.js) and accept the install prompt.

The script runs on any address with port 2812. It does not update itself yet: install the newer file to update.

**AdGuard users:** AdGuard's desktop app takes over `.user.js` links. Turn off its **Automatically detect userscripts** setting, at least while you install, or copy the link and use your manager's own **Install from URL**.

## Use

- **Dark mode** button in Monit's top bar: switches between dark (the default) and Monit's own light colours.
- **Gear** button, bottom right: switches grouped under the four headings below, followed by **Reset to defaults**.

Choices apply at once in this tab. Other tabs at the same Monit address pick them up on reload.

## Features

**Look**

| Switch | Default | |
|---|---|---|
| Dark mode | on | Applied before the page is drawn, so Monit's automatic refresh does not flash white. |
| Hide M/Monit promotion | on | Blanks the promotion text in the top bar. |
| Status pills | on | Status words such as OK or Failed become coloured pills. |
| Row highlight | on | Tints the overview row under the pointer or keyboard focus. |
| Readable pills in light mode | on | Darker status colours where Monit's own are faint on white. |

**Layout**

| Switch | Default | |
|---|---|---|
| Align Status columns | on | The same first-column width in every overview table. |
| Limit content width | on | Caps tables at 1400px. |
| Compact rows | off | Tighter rows. |
| Narrow-window tables | on | Wide tables scroll independently. Footer links stay clear of the settings button. |
| Sticky top bar | off | The top bar stays in view while scrolling. |
| Wall display mode | off | On the overview, hides the bars and enlarges the text. Escape leaves it. |

**Overview**

| Switch | Default | |
|---|---|---|
| Status in tab title | on | Counts problems on the overview and flags red, orange or yellow service status in the tab. |
| Status summary | on | One line counting the services in each state, with links to those that need attention. |
| Copy status summary | off | Adds **Copy counts** to Status summary. Copies totals without service names or links. |
| Problems only | off | Hides services that are OK. |
| Relative times | on | Adds a note such as "3 min ago" after dates. |
| Service filter | off | A search box that hides services whose names do not match. |

**Actions and tools**

| Switch | Default | |
|---|---|---|
| Log opens at newest | on | Scrolls to the last displayed line and warns near the 1 MiB limit. |
| Confirm risky actions | on | Asks before Stop, Restart, Disable monitoring, and before stopping the Monit web page. |
| Jump to actions | on | On a long page, a link at the top that scrolls to the action buttons. |
| Refresh countdown | off | Shows when the page loaded and when Monit will next reload it. |
| Refresh overdue | off | Warns in Refresh countdown when the visible page is 10 seconds late. |
| Pause button | off | Holds Monit's automatic reload for up to 9 minutes. |
| Keyboard shortcuts | off | `h` Home, `r` Runtime, `s` settings, `/` filter. |

Full detail on every switch: [feature reference](docs/features.md).

<details>
<summary><b>Caveats</b></summary>

- **Relative times** assumes the browser and the Monit host share a time zone. Monit prints its host's local time with no zone, so if they differ every age is wrong by the difference.
- **Pause button** holds a page for at most 9 minutes from its load, not from the press, and then reloads it. Monit checks its action buttons against a cookie that lasts ten minutes, so a page held longer would show buttons Monit refuses.
- **Confirm risky actions** uses the browser's own OK/Cancel dialog. Cancel sends nothing. OK lets the browser send Monit's form unchanged.
- **Log opens at newest**: Monit puts only the first 1 MiB of a log file on the page. At 1,040,000 bytes of displayed text, a notice warns that newer lines may be missing.
- **Problems only** keeps a service visible while an action is pending on it, even if its status is OK.
- **Keyboard shortcuts** work while you are not typing text and are ignored with Ctrl, Alt or Meta held. `r` works only on the overview, where Monit shows its Runtime link. There is no key for the log, because Monit reaches it by submitting a form. Escape works without the switch: it closes the settings panel, clears the filter box and leaves wall display mode.
- **First visit**: the page can flash white once on an address the script has not seen before. A browser that blocks storage can flash on every refresh.

</details>

<details>
<summary><b>Other ports and reverse proxies</b></summary>

The script is loaded on `http://*:2812/*` and `https://*:2812/*`. For another port or a proxied address, add it as a custom include or match rule in the userscript manager, or edit the `@include` lines.

The address only decides where the script is loaded. It acts only on a page with Monit's own structure, and removes everything it added from a page that turns out not to be Monit's.

</details>

<details>
<summary><b>Colours, sizes and defaults</b></summary>

Colours and sizes are CSS variables near the top of the script's stylesheet. Edit them in the userscript manager, save and reload.

| Variable | Purpose | Default |
|---|---|---|
| `--md-bg` | Page background (dark) | `#111418` |
| `--md-surface` | Table and log surface | `#191e25` |
| `--md-raised` | Top bar, headers and controls | `#222933` |
| `--md-text`, `--md-muted` | Main and secondary text | `#e1e7ef`, `#aebac9` |
| `--md-link` | Links | `#91c5ff` |
| `--md-row-highlight` | Highlighted row in dark mode | `#303d4d` |
| `--mt-row-highlight` | Highlighted row in light mode | `#d4e5fa` |
| `--mt-name-col` | First-column width for Align Status columns | `200px` |
| `--mt-content-width` | Width cap for Limit content width | `1400px` |

The pill colours and the rest are in the [feature reference](docs/features.md). To start in light mode, set `DEFAULT_THEME` to `light`. To change a feature's default, edit its `on` value in the `FEATURES` table.

</details>

<details>
<summary><b>Privacy, storage and uninstall</b></summary>

- **Requests:** no background requests or external assets. Ending a pause reloads the current page with a GET.
- **Reads:** only the Monit page it runs on. It never reads or touches Monit's security token.
- **Clipboard:** **Copy counts** writes totals only when pressed. If access is blocked, a dialog lets you copy the text manually. The script never reads your clipboard.
- **Stores**, in the browser only, per Monit address:
  - `monit-toolkit.theme.v1`: `dark` or `light`.
  - `monit-toolkit.settings.v1`: which switches are on. Each edit preserves other switches already saved by another tab.
  - `monit-toolkit.filter.v1`: the Service filter text, for the current tab only.
- **Reset:** **Reset to defaults** in the settings panel clears the saved switches and sets the theme back to dark.
- **Uninstall:** remove the script in the userscript manager and reload. To remove the stored choices too, delete the keys above from the Monit address's storage.

The full account is in [docs/privacy.md](docs/privacy.md).

</details>

<details>
<summary><b>Compatibility and testing</b></summary>

- **Monit:** written against 6.1.0. The test pages carry the page structure and stylesheet that Monit 6.1.0 serves, filled with synthetic data.
- **Browsers:** Firefox with Violentmonkey is the main target. The automated suite runs in Chrome. Both Violentmonkey and Tampermonkey passed local HTTP checks in Firefox on 0.3.40.
- **Status:** feature complete as of 0.3.40, still in pre-release. Every version passes the automated suite before it is published. The hands-on checks still open are listed in [docs/acceptance-checks.md](docs/acceptance-checks.md).
- **Running the tests:** `node --check monit-toolkit.user.js`, then `node tests/browser.mjs`, with Node 24 and `CHROME_PATH` set to a Chrome for Testing executable. About three minutes; it never contacts a real Monit.

See also the [validation log](docs/validation-log.md) and the [notes on how Monit builds its pages](docs/monit-6.1.0-rendering.md).

</details>

## Links

[Changelog](CHANGELOG.md) · [Releases](https://github.com/StarlightDaemon/monit-toolkit/releases) · [Issues](https://github.com/StarlightDaemon/monit-toolkit/issues)

## License

[MIT](LICENSE). An independent project, not affiliated with or endorsed by Tildeslash Ltd, the publisher of Monit. The pages in `tests/fixtures/` reproduce the page structure and stylesheet that Monit 6.1.0 serves, so that the tests measure a real page's layout; Monit itself is copyright Tildeslash Ltd and licensed under the GNU Affero General Public License version 3.
