# Monit Toolkit

**Version 0.3.32** · pre-release · [MIT](LICENSE)

Monit Toolkit is one userscript that makes the built-in web page of [Monit](https://mmonit.com/monit/) easier to read and use. It adds a dark theme, clearer status colours and a set of small tools, each of which you can switch on or off from a settings panel on the page.

It changes only what you see in your browser. It has no dependencies, makes no requests of its own and never changes or submits Monit's forms. It is written for Monit 6.1.0.

## Install

1. Install [Violentmonkey](https://violentmonkey.github.io/) or [Tampermonkey](https://www.tampermonkey.net/) in your browser. Firefox is the browser the toolkit is aimed at.
2. Open [`monit-toolkit.user.js`](https://github.com/StarlightDaemon/monit-toolkit/raw/main/monit-toolkit.user.js) and accept the manager's offer to install it. Or create a new script in the manager and paste the file's contents into it.
3. Open your Monit page and sign in as usual. The script runs on any address with port 2812.

The script does not update itself yet. To update, install the newer file the same way. Milestone versions are on the [Releases](https://github.com/StarlightDaemon/monit-toolkit/releases) page.

## Use

- **Dark mode** button in Monit's top bar: switches between the dark theme and Monit's own light colours. Dark is the default.
- **Gear** button in the bottom-right corner: opens the settings panel, with one checkbox for each feature below and **Reset to defaults**.

Switches apply at once and are remembered for each Monit address.

## Features

### Look

| Switch | Default | What it does |
|---|---|---|
| Dark mode | on | A dark theme for every Monit page, applied before the page is drawn so the automatic refresh does not flash white. |
| Status pills | on | Draws status words such as OK or Failed as small coloured pills. |
| Readable pills in light mode | on | Darker status colours in light mode, where Monit's own are faint on white. |
| Row highlight | on | Tints the overview row under the pointer or keyboard focus. |
| Hide M/Monit promotion | on | Blanks the promotion text in the middle of the top bar. |

### Layout

| Switch | Default | What it does |
|---|---|---|
| Align Status columns | on | Gives every overview table the same first-column width, so the Status columns line up. |
| Limit content width | on | Caps tables at 1400px on very wide screens. |
| Narrow-window tables | on | On a narrow window, a wide table scrolls sideways on its own instead of the whole page. |
| Compact rows | off | Tighter rows, to fit more on screen. |
| Sticky top bar | off | Keeps the top bar in view while you scroll. |
| Wall display mode | off | For a spare screen: on the overview, hides the bars and enlarges the text. Escape leaves it. |

### Overview at a glance

| Switch | Default | What it does |
|---|---|---|
| Status in tab title | on | Shows how many services are not OK in the browser tab. |
| Status summary | on | One line under the banner counting the services in each state, with links to the ones that need attention. |
| Relative times | on | Adds a note such as "3 min ago" after dates. |
| Problems only | off | Hides services that are OK. |
| Service filter | off | A search box that hides services whose names do not match. |

### Actions and tools

| Switch | Default | What it does |
|---|---|---|
| Confirm risky actions | on | Asks before Stop, Restart, Disable monitoring, and before stopping the Monit web page. |
| Jump to actions | on | On a long page, a link at the top that scrolls to the action buttons. |
| Log opens at newest | on | Opens the log view scrolled to its last lines. |
| Refresh countdown | off | Shows when the page loaded and when Monit will next reload it. |
| Pause button | off | A button that holds Monit's automatic reload for up to 9 minutes. |
| Keyboard shortcuts | off | `h` Home, `r` Runtime, `s` settings, `/` filter. |

Every switch is described in full in the [feature reference](docs/features.md).

## Details

<details>
<summary><b>Things worth knowing before you rely on a feature</b></summary>

- **Relative times** assumes your browser and the Monit host are in the same time zone. Monit prints its host's local time with no zone. If they differ, every age is wrong by the difference: switch the feature off.
- **Pause button** holds a page for at most 9 minutes from its load, not from the press. Monit checks its action buttons against a cookie that lasts ten minutes, so a page held longer would show buttons Monit refuses. When the hold ends, the page reloads itself.
- **Confirm risky actions** uses the browser's own OK/Cancel dialog. Cancel sends nothing. OK lets the browser send Monit's own form unchanged. The script never submits a form itself.
- **Log opens at newest**: Monit puts only the first 1 MiB of a log file on the page. When the log is that large, a notice says the newest lines are not shown.
- **First visit**: the first time you open a Monit address, the page can flash white once, because the script has not yet learned that the address is Monit's. A browser that blocks storage can flash on every refresh.
- **Problems only** keeps a service visible while an action is pending on it, even if its status is OK.

</details>

<details>
<summary><b>Keyboard shortcuts</b></summary>

Off by default. With the switch on, four single keys work on the overview, service, Runtime and log pages while you are not typing text:

| Key | What it does |
|---|---|
| `h` | Follows Monit's Home link. |
| `r` | Follows Monit's link to the Runtime page. Monit shows that link only on the overview. |
| `s` | Opens or closes the settings panel. |
| `/` | Moves to the Service filter box, if that switch is on. |

Keys are ignored with Ctrl, Alt or Meta held, so browser shortcuts are untouched. There is no key for the log, because Monit reaches it by submitting a form and the script never does that.

**Escape** works without this switch: it closes the settings panel, clears the filter box and leaves wall display mode.

</details>

<details>
<summary><b>Other ports and reverse proxies</b></summary>

The script is set to run on `http://*:2812/*` and `https://*:2812/*`. For another port or a reverse-proxied address, add that address as a custom include or match rule in the userscript manager's settings for the script, or edit the `@include` lines.

The address only decides where the script is loaded. Whether it does anything is decided by the page: it acts only on a page with Monit's own structure and removes everything it added from a page that turns out not to be Monit's.

</details>

<details>
<summary><b>Changing colours and sizes</b></summary>

The script keeps its colours and sizes in CSS variables near the top of its stylesheet. Edit them in the userscript manager, save and reload.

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
| `--mt-pill-green`, `--mt-pill-red` and four more | Pill text colours in light mode | See the reference |

To make light the default theme, change `DEFAULT_THEME` to `light`. To change a feature's default, edit its `on` value in the `FEATURES` table. The full list of variables is in the [feature reference](docs/features.md).

</details>

<details>
<summary><b>Privacy: what the script reads and stores</b></summary>

- **Requests:** none of its own. It loads no fonts, images or code from anywhere. The one exception is the Pause button: after a hold it reloads the page, which is the same request Monit's own refresh would have made.
- **What it reads:** the Monit page it is running on, to recognise it and to draw the features above: status colours, service names, dates, the refresh interval. It never reads or touches Monit's security token.
- **What it stores**, in your browser only, for each Monit address:
  - `monit-toolkit.theme.v1`: `dark` or `light`.
  - `monit-toolkit.settings.v1`: which switches are on.
  - `monit-toolkit.filter.v1`: the text in the Service filter box, for the current tab only.
- **Permissions:** `@grant none`. It asks the userscript manager for no privileges.
- An older key, `sentinel01.monit-dark.theme.v1`, is read once so that a theme saved by the script's predecessor carries over. It is never written.

The full account, feature by feature, is in [docs/privacy.md](docs/privacy.md).

</details>

<details>
<summary><b>Reset and uninstall</b></summary>

- **Reset:** press **Reset to defaults** in the settings panel. It clears the saved switches and sets the theme back to dark.
- **Uninstall:** disable or remove the script in the userscript manager and reload the page. Monit's page is then exactly as Monit serves it.
- **Remove stored choices:** delete the keys listed under Privacy from the Monit address's local storage.

</details>

<details>
<summary><b>Compatibility and testing</b></summary>

- **Monit:** written against Monit 6.1.0. The test pages carry the real page structure and stylesheet that Monit 6.1.0 serves, filled with synthetic data.
- **Browsers:** Firefox with Violentmonkey is the main target. The automated suite runs in Chrome.
- **Status:** pre-release. Every version passes the automated browser suite before it is published. Hands-on checks on real dashboards are still being worked through; the open ones are listed in [docs/acceptance-checks.md](docs/acceptance-checks.md).
- **Running the tests:** `node --check monit-toolkit.user.js`, then `node tests/browser.mjs` with Node 24 and `CHROME_PATH` set to a Chrome for Testing executable. The suite takes about three minutes and never contacts a real Monit.

What was checked for each version is in the [validation log](docs/validation-log.md). How Monit builds its pages is in the [rendering notes](docs/monit-6.1.0-rendering.md).

</details>

## More

- [Feature reference](docs/features.md): every switch in full.
- [Changelog](CHANGELOG.md): what each version changed.
- [Releases](https://github.com/StarlightDaemon/monit-toolkit/releases): milestone versions with notes.
- [Issues](https://github.com/StarlightDaemon/monit-toolkit/issues): report a problem.

## License

Monit Toolkit is released under the [MIT License](LICENSE).

Monit Toolkit is an independent project. It is not affiliated with or endorsed by Tildeslash Ltd, the publisher of Monit. The pages in `tests/fixtures/` reproduce the page structure and the stylesheet that Monit 6.1.0 serves, so that the tests measure the layout of a real page. Monit itself is copyright Tildeslash Ltd and licensed under the GNU Affero General Public License version 3.
