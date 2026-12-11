# Monit Toolkit

**Version 0.3.8**

Monit Toolkit refines the native Monit web interface with one dependency-free userscript. It adds a dark mode that makes service status colors, tables, and logs easier to read, plus a few small layout tweaks (see Customization), all switchable from a settings panel on the page. In dark mode, hovering over a service row or focusing its link highlights the full row so you can follow its metrics across the table. Its scope is the web page itself. Future changes should improve how people read or navigate that page. Monit 6.1.0 is the primary compatibility target. The overview and runtime layouts from 5.34.3 are also represented in the source review.

## Installation

1. In Tampermonkey or Violentmonkey, disable the previous Monit Dark Mode script if installed. The new namespace can create a second manager entry.
2. Create a new userscript in one manager, replace the template with the entire contents of `monit-toolkit.user.js`, save it and enable it. Enable browser-level userscript execution if your manager requires it.
3. Open your Monit dashboard and authenticate normally. The script runs on any address with port 2812, over HTTP or HTTPS. For a different port or a reverse-proxied address, add that address as a custom include/match rule for the script in the userscript manager's per-script settings, or edit the `@include` lines. The script decides whether to act from Monit's page structure, not from the address.
4. Use **Dark mode** beside the version link, or at the top of About and native error pages. Tab to the button and press Space or Enter. Pressed means dark. Turning it off restores Monit's light colours with the toggle still available; the layout tweaks stay on.

5. Use the gear button in the bottom-right corner of any Monit page to open the settings panel. It has a **Dark mode** checkbox (the same switch as the top-bar button; the two always agree), one checkbox for each layout tweak, and **Reset to defaults**. Switches apply at once and are remembered for that dashboard address. Press Escape, click outside the panel or press the gear again to close it. The gear is dimmed until hovered or focused, and is not printed.

Dark is the default. Each page reads the origin-local preference, including on native refresh. With storage blocked, a selection lasts for the current page.

### Refresh without a white flash

Monit reloads its pages on a timer. On a dashboard the script has seen before, it applies the theme and layout tweaks before the page is drawn, so the refresh no longer flashes white. The very first visit to a dashboard can still flash once, because the script has not yet learned that the address is Monit. A browser with storage blocked never learns that, so it behaves as before and can flash on each refresh. If a page on a known address turns out not to be Monit's, the script removes everything it added.

## Customization

Edit the centralized `--md-*` CSS variables in the userscript manager, then save and reload. The dark palette includes:

| Variable | Purpose | Default |
|---|---|---|
| `--md-bg` | Page background | `#111418` |
| `--md-surface` | Table/log surface | `#191e25` |
| `--md-raised` | Navigation, headers and controls | `#222933` |
| `--md-stripe` | Alternating rows | `#1d242d` |
| `--md-row-highlight` | Focused or hovered service row | `#303d4d` |
| `--md-border` | Dividers | `#394451` |
| `--md-text` | Main text | `#e1e7ef` |
| `--md-muted` | Secondary text | `#aebac9` |
| `--md-link` | Links | `#91c5ff` |
| `--md-green`, `--md-red`, `--md-yellow` | Native semantic status hues | Green, red, yellow |
| `--md-orange`, `--md-blue`, `--md-gray` | Other native semantic status hues | Orange, blue, gray |
| `--md-font`, `--md-mono` | System font stacks | No remote fonts |
| `--md-cell-y`, `--md-cell-x` | Status table cell padding | `7px`, `10px` |
| `--md-overview-y` | Overview table vertical cell padding | `6px` |

### Layout tweaks

Layout tweaks are independent of the theme: they apply in dark and light mode, and the Dark mode button never turns them off. They are listed in the `FEATURES` table near the top of the script, each with an id, a label, a description and a default (`on`). Those entries are the defaults; the settings panel overrides them per dashboard address. To change a default for everyone, edit `on` there, save and reload; an address that has its own saved switch keeps it until you press Reset to defaults in the panel.

| Tweak | What it does |
|---|---|
| `hide-promo` | Hides the "Use M/Monit to manage all your Monit instances" text in the middle of the top bar. It is hidden, not removed, so the bar keeps its layout and Home, the version link and the Dark mode button stay put. |
| `align-columns` | Gives the first column of every overview table the same width so Status lines up across System, Program, Filesystem and Host. The width is `--mt-name-col` (default `200px`, set on `<html>`). Narrow windows release it. |
| `status-pills` | Default on. Draws status words (OK, Failed, Resource limit matched and the like) as small pills on the overview and service pages: a thin border and a faint fill taken from the text colour, fully rounded, on one line. Several statuses in one cell get one pill each. Only status words are pills; colours on metric values, program output and the grey "-" stay plain text. The text colour is unchanged in each theme, and rows keep their height. Narrow windows let a long status wrap. It has no CSS variable of its own. |
| `content-width` | Default on. Caps the overview tables and the service and runtime status table at `--mt-content-width` (default `1400px`, set on `<html>` beside `--mt-name-col`) and keeps them centred, so very wide screens do not stretch the tables edge to edge. Narrower windows are unchanged: the tables keep Monit's own 95% width. The top bar, banner, footer and log view are not capped. Change the variable if 1400px feels too narrow or too wide. |
| `compact-rows` | Default **off**: tick it in the settings panel to turn it on. Tighter vertical spacing: overview data cells get 2px top and bottom padding and, **in dark mode only**, status table cells on service and runtime pages 3px (in light mode they keep Monit's own padding, which may already be smaller). Overview header cells are trimmed, not flattened (14px above and 4px below, instead of Monit's 30px and 10px), so the stacked tables stay clearly separate; the banner's gap below it becomes 12px (from 30px) and its heading's top padding 12px. Left and right padding are not touched. The values are fixed (no CSS variable). Reset to defaults turns it off. |

Change `DEFAULT_THEME` to `light` to make the native theme the default for new preferences. Existing stored preferences take precedence. Keep status hues distinct. The toggle's light-mode styling is separate from the dark palette.

## Privacy and removal

The script activates only in a top-level HTML document that has Monit's own structure, with no privileged grants. It adds a stylesheet, the Dark mode button, the settings button and the settings panel. It makes no requests and uses system fonts. Native navigation, authentication, service forms, log content and refresh metadata remain under Monit's control. The only stored value is `dark` or `light` under `monit-toolkit.theme.v1`. It is written on the first recognised load, and again whenever you press the button; its presence is how the script knows an address is Monit's. The earlier key `sentinel01.monit-dark.theme.v1` is read, never written, so an existing choice carries over to the current key on first load. Removing the current key resets your choice and costs one white flash on the next load. A second key, `monit-toolkit.settings.v1`, holds the on/off switches of the layout tweaks (a small JSON object of feature id to true or false) and nothing else; it is written only when you use a switch. Anything unreadable or unknown in it is ignored.

To uninstall, disable or remove the script in the manager and reload. To reset your choices, press **Reset to defaults** in the settings panel (it removes the settings key and sets the theme back to dark), or remove the keys `monit-toolkit.theme.v1` and `monit-toolkit.settings.v1` from the dashboard origin's local storage.

## Compatibility and validation

The supplied Monit 6.1.0 archive matched the audited source byte-for-byte by SHA-256. Both historical 5.34.3 exports matched the navigation guard. The overview had three category tables and a 30-second refresh, and runtime used a status table and 1000-second refresh. The fixtures contain synthetic data. [Renderer map](docs/monit-6.1.0-rendering.md)

Run `node --check monit-toolkit.user.js` for syntax. With Node 24 and Chrome for Testing available, set `CHROME_PATH` to the browser executable and run `node tests/browser.mjs` from this directory. Chrome receives fixture responses over its debugging pipe. The test uses a temporary browser profile and injects the script at new-document time, before the page's `<html>` element necessarily exists, as a userscript manager does at document-start.

On 2026-12-06 the v0.3.0 syntax checks and offline suite passed in Chrome for Testing 158.0.8127.107. All seven synthetic page layouts rendered with the theme. Checks covered keyboard activation, focus, native light restoration, stored theme across navigation and a one-second fixture refresh, duplicate injection, blocked storage, a same-origin frame, MIME and origin restrictions, and preservation of native forms and links. The request trace contained only expected fixture navigation and native favicon requests. A second run using the complete embedded 6.1.0 stylesheet also passed. The userscript managers were outside these runs.

On 2026-12-06 the operator reported clean overall execution of v0.3.0 in Firefox with Violentmonkey 2.50.0. The operator described Firefox as current at the time of testing. The exact Firefox build and installed Monit version were not recorded.

The v0.3.1 offline Chrome suite also passed across all seven layouts. It exercised pointer hover on a striped service row, keyboard focus on an unstriped row, the failure metric color, and native light-mode restoration.

On 2026-12-10 the v0.3.2 `node --check` and offline Chrome suite passed with Chrome for Testing. Beyond the earlier checks, the suite themed the overview on an HTTPS fixture host, a plain-HTTP bare IP and a no-port reverse-proxy host, and themed the overview and About page under a `/monit/` sub-path. It left lookalike pages unthemed (a nav table without a Monit version link, an About-titled page at a path not ending in `/_about`, an About page and an error page whose signature is not Monit's). It confirmed that a preference stored only under the previous key loads, and that toggling writes the new key and leaves the old one. Userscript managers and live dashboards were not exercised.

On 2026-12-10 the v0.3.3 `node --check` and offline Chrome suite passed with Chrome for Testing. The suite added checks, in dark and light mode, that the centre top-bar cell is hidden while the first and last cells and the toggle stay visible, that the Status header starts at the same position in all three overview fixture tables, that the first-column minimum width is released at a 375px viewport, and that native markup is unchanged. Scratch copies with each tweak disabled, or with its CSS broken, made the matching assertion fail. Userscript managers, real Monit pages and real service names were not exercised.

On 2026-12-10 the v0.3.4 `node --check` and offline Chrome suite passed with Chrome for Testing. The suite records what the script had applied by the time the page body exists: nothing on the first load of a fresh address or with storage blocked, and the theme attribute, tweak attribute and stylesheet on the next load (dark or stored light). On a known address it checked that a ping reply, lookalike pages and a page with a frame end with no stylesheet, attributes or button, and that plain-text and XML responses stay unthemed. It confirmed that a choice stored only under the earlier key is copied to the current key on first load while the earlier key is kept. Earlier checks (refresh, frames, duplicate injection, keyboard, hover, blocked storage, several origins and a sub-path) still passed. Scratch copies without the early phase, and without the not-Monit cleanup, made the matching assertions fail. The suite cannot show real painting or userscript-manager timing. Userscript managers and live dashboards were not exercised.

On 2026-12-10 the v0.3.5 `node --check` and offline Chrome suite passed with Chrome for Testing. The suite checked, on all seven synthetic layouts, one settings button in the bottom-right corner and one hidden panel; opening by mouse and by Tab and Enter with focus on the first checkbox; closing by Escape (focus back on the button), a second click and a press elsewhere; switches applying at once and persisting, with a switched-off feature absent from the early state on the next load; the Dark mode checkbox and top-bar button staying in step both ways; Reset to defaults; corrupt stored settings; blocked storage; the open panel inside a 375px viewport and scrolling inside itself in a short window; the panel's version matching the script's `@version`; and no button or panel on lookalike pages, a ping reply or inside a frame. Scratch copies in which the early phase ignored stored settings, the panel's Dark mode checkbox left the top-bar button unchanged, Escape did nothing, or the settings reader accepted non-boolean values each made a matching assertion fail. Userscript managers, real dashboards, real painting and Monit's automatic refresh on a live page were not exercised.

On 2026-12-10 the v0.3.6 `node --check` and offline Chrome suite passed with Chrome for Testing. The suite checked, in dark and light mode, on the overview and service fixtures, that each status span is rounded, filled and bordered with its text colour unchanged (all six colour classes, using spans added by the test for the two the fixtures lack), that both statuses in the service page's two-status cell are pills, that metric cells, program output and the grey "-" are not, that every table row has the same height with pills on and off, and that the Status columns still line up. It also checked that switching `status-pills` off in the panel removes the styling at once and that the choice survives a reload (the early state on the next load lacks the feature). Existing checks that listed the default features now list `status-pills`. Scratch copies without the pill rule, with the negative margin that keeps row height removed and the line height raised, and with the rule widened to colour classes on cells each made a matching assertion fail. Userscript managers, real dashboards and real painting were not exercised.

On 2026-12-10 the v0.3.7 `node --check` and offline Chrome suite passed with Chrome for Testing. At a 1920px viewport, in dark and light mode, on the overview and service fixtures, the suite checked that every table is 1400px wide and centred (left and right gaps within 1px, with Monit's `<center>` element neutralised so the feature's own margins did the centring), that the top bar and footer keep the full width, and that Status columns still line up. It checked that switching `content-width` off in the panel restores the native 95% width at once, that at a 1000px viewport table widths and positions are identical with the feature on and off, and that the switch survives a reload. The default viewport was restored afterwards. Existing checks that listed the default features now list `content-width`. Scratch copies without the max-width rule, with the cap rule disabled by a wrong attribute name, with the cap also applied to the top bar, and without the centring margins each made a matching assertion fail. The log textarea was not tested at wide widths: its size is set by Monit's `cols` attribute, and the cap's selector cannot match it. Userscript managers, real dashboards and real painting were not exercised.

On 2026-12-10 the v0.3.8 `node --check` and offline Chrome suite passed with Chrome for Testing. The fixture `overview.html` now includes Monit's own header-cell padding (`30px 10px 10px`), banner heading padding (`30px 0 10px`) and banner margin (`30px`), taken from the Monit 6.1.0 source review, and no earlier assertion changed because of that. In dark and light mode, on the overview and service fixtures, the suite checked that `compact-rows` is unchecked and absent from the tweak attribute on a fresh address (and the existing 6px overview padding check still holds with it off); that switching it on gives 2px top and bottom padding on overview data cells, 14px and 4px on overview header cells, 3px on status-table cells, with left and right padding unchanged; that the banner's margin and heading top padding become 12px with the heading's bottom padding kept; that the gap between stacked overview tables shrinks (32px to 16px in the fixture) but stays at least 12px; that the overview page is shorter (701px to 567px in dark, 641px to 531px in light) and an overview data row is shorter; that every status pill's box lies inside its cell's box; and that switching it off restores all of it. On a dedicated origin it checked that the panel switch applies at once, is remembered, is in the early state on the next load, and that Reset to defaults turns it off again, and that a stored `compact-rows` of true is applied from the first paint. The suite asserts no row height for the status table in light mode, where the fixtures' 1px native padding is smaller than 3px. [Amended in place the same day, version unchanged: the status-table rule now applies in dark mode only, and a new test checks that in light mode the service page's status-table padding is untouched and no row is taller with the feature on than off. A scratch copy with the old unscoped rule made that assertion fail; the suite passed on three further runs afterwards. One earlier run of that scratch copy failed on an unrelated overview assertion instead, and was not reproduced.] Scratch copies without the data-cell rule, with header cells flattened to 2px (the superseded first design), without the banner rules, with the banner heading's bottom padding changed, and with a changed header-cell left padding each made a matching assertion fail. Userscript managers, real dashboards and real painting were not exercised.

### Remaining acceptance checks

- Switch on **Compact rows** on the live dashboard in dark and light mode. Confirm rows are still comfortable to click, nothing is clipped, and the stacked overview tables are still clearly separate. The test fixture's padding values come from the source review, not from a live page. On the service page in light mode the status table should look exactly as Monit draws it (the 3px rule is dark-only); in dark mode it should be slightly tighter than without the feature.
- At your usual window size on the live dashboard, confirm the tables look centred and comfortably wide, and that wide program output on a service page still reads well. `--mt-content-width` is the value to change if 1400px feels too narrow or too wide.
- On the live overview and service pages, confirm every status becomes a pill. The fixtures are synthetic, so a status that Monit emits without a `span` would stay plain. Confirm pills are readable in light mode, including yellow, which is faint on white in Monit's own palette.
- On the live dashboard, confirm the settings button does not cover footer links or table content at the usual window size, that the panel is readable in dark and light mode, and that a switched-off feature stays off across Monit's automatic refresh.

- Watch several refresh cycles on the live dashboard in Firefox with Violentmonkey, and in Tampermonkey, to confirm there is no white flash. Whether a manager injects before the first paint depends on the browser and the manager, and this suite cannot show it.
- Confirm on the live dashboard that the promo is hidden, that Status lines up across System, Program, Filesystem and Host at desktop width, and that 200px suits the real service names.
- Confirm in Tampermonkey and Violentmonkey that the two port-2812 include patterns match a real dashboard on HTTP and HTTPS.
- Confirm on a live dashboard that the navigation version link, the About heading and the error-page signature really begin with "Monit"; the fixtures are synthetic.
- The previous script used different element IDs, so make sure the old version is replaced rather than running alongside.
- Record the installed Monit version and test installation independently in Tampermonkey. Check that a saved v0.2.0 light preference carries forward.
- Check the overview, service, runtime, About and log pages at desktop and narrow widths. Inspect long values, focus visibility, status colors and button placement. A browser-generated error or authentication prompt may use the browser's own presentation.
- Follow native links and wait for a natural refresh. Verify theme persistence and form visibility without submitting a service action. Disable and reload to check rollback.

The Firefox result covers overall execution. Page-by-page visual acceptance, authentication behavior and Tampermonkey compatibility remain open. The toolkit license is undecided.

The prototype documentation referenced this historical theme. [Monit theme by ManonStripes](https://gist.github.com/ManonStripes/e6c6709e5fa4a99c330371e0fdf90277)

See the [changelog](CHANGELOG.md) for version history.
