# Changelog

## [0.3.19] — 2026-12-11

- New feature `wall-mode` (**off by default**, switchable in the settings panel), for a spare screen. On the overview only (a page whose `#main` has `table#header-row`; the rules use `:has()` on `<html>`, so every other page keeps its top bar and footer and its way back), the top bar and footer are `display: none`, the data tables are 1.5 times as large (`font-size: 1.5em`), and the summary line and the problems bar (and its button) are 20px (from 13px); the banner stays. All of it is CSS under the tweak scope, so it applies before the first paint at each automatic reload. The gear button and the panel are untouched, so the panel's Dark mode box replaces the hidden top-bar button.
- The way out: a `run` function (overview only) adds one capture-phase `keydown` listener. Escape switches the feature off through `switchFeature` (stored, panel box unchecked, bars back at once), except while the settings panel is open (the panel's own Escape handler then just closes it; the listener runs in the capture phase and so sees the panel still open) and for keys typed in an input, textarea or select. Its cleanup removes the listener.
- When the switch is turned on from the panel, a notice of ours (`#monit-toolkit-wall-note`, `data-monit-toolkit`, `role="status"`, fixed at the top centre) reads "Wall display mode. Press Escape to leave." for 4 seconds. To tell a panel switch from a page load, `run` now receives `loaded` in its context (true for the features started when the page loads, false afterwards); the notice is made only when it is false, and cleanup removes it and its timer. Nothing else about `run` changed.
- Tests: on the overview in dark and light with `problems-only` on: bars hidden, banner kept, font sizes against the sizes with the feature off (td, th, summary, bar, bar button, each at least 1.25), tab title, summary and problems bar text and which rows are hidden unchanged, gear displayed and inside the window and opening the panel by a real click, the panel's Dark mode box switching the theme, Escape with the panel open (focus on a checkbox and on a button) only closing it, Escape in an input, textarea and select ignored, Escape with the panel closed leaving the mode (stored, unchecked, bars back, notice and listener gone); the notice's text, role, mark and its life (about four seconds, still there at 2.5 s); the keydown listener count (a page-side counter added to the suite's new-document script) rising by one and falling back, and no write to storage by Escape once the feature is off; reload with it on (early attribute, bars already hidden when the page has been parsed, no notice); `sticky-bar`, `compact-rows`, `problems-only`, `content-width` and `narrow-tables` still doing their part with it on; service, Runtime, log, About, error pages keeping bars and the setting through Escape (also in the log text area and with the panel opened and closed), no extra listener there; Reset. Mutants: bars hidden on every page, Escape also leaving with the panel open, notice after a reload, listener left by cleanup, font factor 1.2, no overview guard: all caught.
- Test changes: the default-feature lists include the new feature (off by default); the early-state snapshot records the bar's and footer's `display` (`window.barsBefore`); the suite counts `keydown` listeners added to and removed from the document (`window.keyListeners`).

## [0.3.18] — 2026-12-11

- New feature `sticky-bar` (**off by default**, switchable in the settings panel), CSS only: Monit's top bar (`#main table#nav`) stays at the top of the window while the page scrolls (`position: sticky; top: 0; z-index: 100`, below the toolkit's gear and panel at 2147483000). Monit gives `#main` `overflow: auto`, which makes it a scroll container and stops `sticky` from following the window; with the feature on, `#main` gets `display: flow-root; overflow: visible`. `flow-root` keeps the block formatting context that `overflow: auto` made, so margins, the 50px bottom padding and the footer's `-50px` trick lay out exactly as before; `overflow: visible` lets the page itself scroll, so a table wider than the window is still reachable by scrolling the page sideways (`overflow: clip`, the research's first suggestion, cuts it off). Light mode gets an explicit opaque bar colour (`#ddd`, the grey the fixtures give Monit's bar); dark's bar was already opaque. `scroll-padding-top` (5rem; 7rem in a window up to 48rem wide, where the bar wraps and is about 100px tall) keeps a scroll target, such as Monit's `#buttons` or a link reached with Tab, from landing under the bar.
- Measured alternatives (Chrome, 1000×700 and 1000×900 windows, nothing else changed): `overflow: clip`, `display: flow-root; overflow: visible`, `overflow: visible clip` and plain `overflow: visible` all gave the same document height, footer position and content positions as Monit's own on the overview, service, log and Runtime pages, short and tall, and all made the bar stick; only `clip` cut a wide table off (it could not be scrolled to). `flow-root` was chosen because it keeps the formatting context. On a page with content wider than the window the page is 15px shorter with the feature (Monit's own `#main` showed a sideways scrollbar there; the page's scrollbar now takes that job): unavoidable.
- Tests: tall overview (40 extra rows per table), tall service (60 rows) and a 90-row log box, plus the short standard pages and a service page whose native bar is transparent, in dark and light: document height and size, footer, top bar and every content block unchanged at scroll 0; `#main`'s computed overflow and display are Monit's own with the feature off and again after switching off; the bar at the top after scrolling 600px, opaque, topmost at its middle with content passing under it, below the panel and gear (also an open panel above the bar in a 300px window); the footer at the bottom of a short page; scroll targets and a Tab-focused link not under the bar (also at 375px); the jump link leaves the buttons below the bar; a wide overview and service page, with Narrow-window tables off, can be scrolled sideways until every cell is reached and the bar still sticks; panel switch, early attribute, the bar rule already in force when the page has been parsed, Reset. Mutants: bar transparent in light mode (two variants: rule deleted, rule set transparent), `#main` padding changed, `overflow: clip`, `contain: paint` (clip with the same computed style), no scroll-padding, bar above the panel: all caught.
- Test and fixture changes: the four fixtures with a `#main` (overview, service, Runtime, log) now carry the sticky-footer rules too (`html, body { height: 100% }`, `#wrap { min-height: 100% }`, `#footer { position: relative; margin-top: -50px; height: 50px; clear: both; text-align: center }`; the values are my recollection of Monit's stylesheet and the brief's description, not checked against the source). Changed assertions: the narrow-tables classification of the stock Program table is now decided by measurement (with the new fixture rules the page has a vertical scrollbar, so the table no longer fits `#main` in light mode and counts as wide there); the suite's kill timer is 200 s (was 120 s); the early-state snapshot also records the bar's position (`window.navBefore`); the default-feature lists include the new feature as an off-by-default entry.

## [0.3.17] — 2026-12-11

- New feature `narrow-tables` (on by default, switchable in the settings panel), CSS only and only inside the existing `max-width: 48rem` range. A table cannot scroll sideways by itself, so at a narrow width `#header-row` and `#status-table` become blocks with `overflow-x: auto` (they keep Monit's `width: 95%` and the `content-width` margins and cap), and the table's `tbody` becomes the table proper (`display: table; width: 100%`, `table-layout: inherit`). A table that fits looks as before; a wide one scrolls inside its own box instead of widening `#main`, so the page, the top bar and the banner no longer scroll sideways. Header and data cells stay in one table, so columns line up. The rules sit after the `problems-only` rules, whose selectors are more specific, so hidden rows and tables stay hidden. At desktop width nothing changes.
- Also under this switch, in light mode only: the service page's button row (`#buttons tr`) wraps (`display: flex; flex-wrap: wrap; gap: 10px`), as dark mode already did since 0.3.3. Without it the five forms are 556px wide in light mode and the page still scrolls sideways at 375px.
- Known limit: a table whose narrowest layout is between 95% and 100% of the window (the stock Program table in light mode at 375px: 359px needed, 341px box) used to stick out a few pixels into the right margin and now scrolls those few pixels in its box.
- Tests: wide overview (Process and Program tables with six unbreakable extra columns and an OK row) and wide service pages (a 900px box in a row), plus a tall wide service page, at 375px in dark and light; scroll widths of the document, `#main` and every table, the top bar and banner boxes, every cell reachable at both ends of the scroll, header and data cell left edges, fitted tables cell by cell against the switch off (also with `content-width`, `align-columns`, `status-pills`, `compact-rows` and `status-summary` changed), the summary, the problems bar and the jump link inside the window, `problems-only` on top of it, computed `display` and sizes at 1000px, panel switch, early attribute after reload, Reset. Mutants: rule applied at desktop width, and `display: block !important` (hidden tables reappear); both are caught. Changed assertions: only the default-feature lists (the panel's checkbox list and count, the stored-settings map, the "all off" step, the Reset check), which now include the new feature. New fixtures are generated in the test file; no fixture file changed.

## [0.3.16] — 2026-12-11

- New feature `jump-to-actions` (on by default, switchable in the settings panel): on a recognised page with Monit's `#main table#buttons` holding at least one form, and only when the top of that table is below the bottom of the window as the feature starts, one line of ours (`<p id="monit-toolkit-jump">`, centred, 13px) with a link `Actions ↓` is added directly before the first `#status-table` in `#main`, or, if there is none, directly before the buttons' ancestor that is a direct child of the content block (`#main > center`, else `#main`). A click or Enter cancels the link's `#buttons` address (so Monit's reload never jumps there) and scrolls the table into view, centred, instantly when the user prefers reduced motion. Focus is not moved onto a button, and Monit's table and forms are not touched. Cleanup removes the line. The window is measured once, when the feature starts.
- Tests: tall service and Runtime pages (60 extra rows), variants without buttons, forms, a status table, and with a wrapped button table; exactly one link, its place and marks; mouse, Tab and Enter, reduced motion; address, history and `hashchange` unchanged; focus outside the buttons; forms as served; both themes' link contrast; off, reload, back on, reset and second injection; none on the overview, log, About, error, lookalike and short pages at a window that shows the buttons. `buttonForms` moved up with the other test helpers. Changed assertions: the confirm-actions test's "nothing of ours is inserted" on the short service page now ignores the jump link, because Chrome's 780×380 window hides that page's buttons (at about 417px), so the link legitimately appears there; the panel's checkbox lists, the stored-settings map and the "all off" step include the new feature.

## [0.3.15] — 2026-12-11

- New feature `pills-light` (on by default, switchable in the settings panel), CSS only: in light mode, with **Status pills** on, the pill text uses darker colours of the same hue, because Monit's own light colours (lime, yellow, `#999`) are faint on white. Six variables on `<html>`: green `#075c20`, red `#a80014`, orange `#933700`, yellow `#665400`, blue `#1733c4`, gray `#505050`, each at least 4.5:1 against the pill's own fill over a white or striped cell. Border and fill still derive from the text colour. It applies only when the theme is light, `status-pills` is on and this switch is on, to the same status spans as `status-pills`; dark mode, metric cells (a colour class on the cell itself) and everything with Status pills off are unchanged.
- Tests: two generated pages with all six colour classes in a plain and a striped row; every status span's colour, derived fill and border, and measured contrast (fill blended over the cell's real background); off, Status pills off, dark mode and metric cells unchanged; panel switch, reload and Reset. Changed assertions: `pillChecks` now expects the light-mode text colour to be the new colour with the pills on (it used to expect Monit's own) and Monit's own colour with Status pills off (it used to expect no change). The panel's checkbox list and count, the stored-settings map and the "all off" step now include the new feature, and the checkbox expectations are derived from the one feature list.

## [0.3.14] — 2026-12-11

- New feature `row-highlight` (on by default, switchable in the settings panel), CSS only: the overview row under the pointer or holding keyboard focus is tinted. In dark mode this is the existing `--md-row-highlight` tint, now under the switch (on: unchanged from 0.3.13; off: no tint). In light mode, which had no tint, the row's cells get `--mt-row-highlight` (`#d4e5fa`, defined once on `<html>`), visibly different from both the plain (white) and striped (`#edf5ff`) rows, with Monit's text and link colours at 4.5:1 or more against it. Header rows are never tinted. With the switch off the light page is exactly as Monit drew it.
- Tests: tint on a plain and a striped row by pointer and by keyboard focus in dark and light, on and off; dark colour equals 0.3.13's; light contrast and difference; header rows; panel switch, reload (early attribute) and Reset; the twelve-checkbox panel inside an 800×600 window. The default-feature lists in the test file are now built from one ordered list. Changed assertions: the panel's checkbox list and count (11 to 12), the stored-settings map and the "all off" step (now also switches `row-highlight` off), and the literal tweak-attribute lists (now derived).

## [0.3.13] — 2026-12-11

- New feature `confirm-actions` (on by default, switchable in the settings panel): asks with the browser's own confirm dialog before the risky buttons in Monit's `table#buttons`. On a service page: Stop (`Stop <service>?`), Restart (`Restart <service>?`) and Disable monitoring (`Disable monitoring of <service>?`), where the name is the second breadcrumb link in the top bar (`this service` if missing). On the Runtime page: stopping the Monit web page (`Stop the Monit web page? It cannot be started again from the browser.`). Start, Enable monitoring, validate, the debug switch, View log, forms outside the table and read-only pages are never asked.
- This is the one exception to "do not touch Monit's forms": one capture-phase `submit` listener on the document, removed when the feature is switched off. Cancel calls `preventDefault()` and nothing is sent; OK does nothing, so the browser carries on with Monit's own submission. The script adds nothing to the forms and changes nothing in them; it reads only the form's method and address and the value of its hidden `action` field to decide whether to ask, never reads the token, and never submits anything.
- Test fixtures: the service page now has Start, Stop, Restart, Enable and Disable monitoring forms; the Runtime page has a validate form. The test server answers POSTs; the suite answers dialogs over DevTools. `visit` now clears the ready flag before navigating, so a visit to the address already showing waits for its own load. Panel-checkbox list and default-feature expectations updated for the new feature.

## [0.3.12] — 2026-12-10

- New feature `problems-only`, **off by default**: on the overview, services that are OK are hidden, and a table with nothing left to show is hidden with its header. Hiding is CSS (`:has()`) under the feature's tweak attribute, so OK rows do not flash at reload. Rows with a pending action stay visible; the script marks them and the tables that still have rows with `data-monit-toolkit-show` and removes the marks on cleanup.
- A bar of ours (`#monit-toolkit-problems`, after the summary or banner) reads `Showing X of N services` or `All N services OK`, with a **Show all** button that switches the feature off through the same `switchFeature` path as the panel checkbox. The panel checkbox handler now calls `switchFeature`; behaviour is unchanged.
- Tab title and summary are unaffected by hidden rows. Offline tests cover all of the above; the default-feature lists are unchanged because the feature is off by default.

## [0.3.11] — 2026-12-10

- New feature `log-tail` (on by default, switchable in the settings panel): the View log page opens with its text box scrolled to the last line. It scrolls once per page load and never again, so you can scroll up and read; it does not touch the log text, the box's attributes or Monit's form.
- Monit puts only the first 1,048,576 bytes of the log file on the page. When the text is at least 1,040,000 bytes (counted in UTF-8 bytes) the feature adds a notice of ours just before Monit's form: "Monit shows only the first 1 MiB of this log, so the newest lines are not on this page." Switching the feature off removes the notice and leaves the scroll position alone. A log page with no text box (logging off) is left as it is.
- Offline tests: generated logs of 400 lines, 1,048,576 characters and the exact threshold in bytes (ASCII and two-byte characters), the tiny fixture, a page without a text box; scrolled to the end, no re-scroll, notice text and position, text and form untouched, switch off, reload, back on, second injection. Default-feature expectations now list `log-tail`, and every layout is also checked for the absence of a log notice and for an unchanged log text.

## [0.3.10] — 2026-12-10

- New feature `status-summary` (on by default, switchable in the settings panel): on the overview, one quiet line under the banner counting the services in each state, for example `4 services: 2 OK, 1 failing, 1 initializing — sample-worker`. Zero counts are left out; the order is OK, failing, changed, initializing, not monitored, other. When anything is failing or changed, their names follow after a dash as links to their service pages (links of our own; Monit's rows are untouched). Switching it off removes the line at once.
- The line is a `div` of our own with `role="status"`, built with DOM methods (page text is never inserted as markup), placed directly after the banner table. It is small, muted and centred in both themes, with the failing count and names in the theme's red.
- `make` moved out of the settings-panel code so script features can share it, and a small `own` helper marks inserted elements with `data-monit-toolkit`.
- Offline tests: exact summary text on the overview and on all-OK, single-service, changed/not-monitored, multi-status and uncoloured-status variants; absence on service, runtime, log, About, error and lookalike pages; position, colours and size in dark and light; Monit's own elements unchanged; switch off, persistence, reset and second injection. Default-feature expectations now list `status-summary` and are built from one list in the test file. One focus check now targets Monit's own `sample-worker` link in `#header-row`, because the summary also has a link of that name.

## [0.3.9] — 2026-12-10

- New feature `tab-status` (on by default, switchable in the settings panel): the browser tab's title shows how many services are not OK. On the overview it reads `(N not OK) Monit: <host>` when N services are failed or changed, and is left as Monit wrote it when none are. On a service, Runtime or log page it starts with the page's name (`sample-worker · Monit: <host>`), and a service whose Status row has a red or orange status also gets `(not OK) `. About and error pages are untouched. Switching it off restores the exact original title at once.
- New shared machinery for script features: a `FEATURES` entry may have `run({ nav })`, returning its cleanup function. A single `reconcile` function, called wherever the tweak attribute is applied once the panel exists, starts enabled features and cleans up disabled ones, including on Reset to defaults. A second injection starts nothing again.
- New shared helper `classifyRows`: for each overview data row it gives the row, service name, link, a state (`failed`, `changed`, `initializing`, `unmonitored`, `ok`, `other`) from the status cell's colour classes, and whether an action is pending. It only reads.
- Offline tests: expected titles on the overview, service, runtime and log fixtures; unchanged titles on About, both error pages and every lookalike; variants for all-OK, orange, gray, yellow and multi-status rows; switch off, persistence, back on, reset and second injection. The native-markup snapshot (`form, meta[http-equiv], textarea, a`) now ignores elements inside `[data-monit-toolkit]`, which every element added by script features carries. Default-feature expectations now list `tab-status`; the suite's kill timer is 120 seconds.

## [0.3.8] — 2026-12-10

- New feature `compact-rows`, the first one that is **off by default**: switch it on in the settings panel for tighter vertical spacing so more fits on screen. It trims only vertical spacing, never left and right padding, and works in dark and light mode. Reset to defaults switches it off again.
- Body cells: overview data cells get 2px top and bottom padding and, in dark mode only, status-table cells (service and runtime pages) get 3px. In light mode Monit's own status-table padding may already be smaller than 3px, so the rule would have made rows taller; it now requires the dark theme and the tweak together. (Amended in place, 2026-12-10, version unchanged; a new test checks that in light mode no status-table row is taller with the feature on.)
- Overview header cells are trimmed, not flattened: Monit puts 30px above each table's header row, and that is the visual gap between the stacked tables. With the feature on it is 14px above and 4px below (Monit's own: 30px and 10px), so the tables stay clearly separate. The banner's gap below it goes from 30px to 12px and the banner heading's top padding from 30px to 12px (its bottom padding is kept).
- Status pills, when on, still sit fully inside their cells with compact rows on.
- The test fixture `overview.html` now carries Monit's own 30px header, banner and banner-gap spacing (taken from the Monit 6.1.0 source review), so the tests measure the real starting point. The other fixtures have no such elements and are unchanged.
- Offline tests now check, in dark and light mode, that the feature is unchecked and absent from the tweak attribute on a fresh address, that the padding values above apply and horizontal padding does not change, that the gap between two stacked overview tables shrinks but stays at least 12px, that the overview page is shorter, that an overview row is shorter, that pills lie inside their cells, that switching off restores everything, and that the switch applies at once, persists, is applied before first paint on the next load, and is turned off by Reset to defaults. Existing assertions about the default feature list are unchanged except that the stored settings now include `compact-rows`.

## [0.3.7] — 2026-12-10

- New feature `content-width` (on by default, switchable in the settings panel): on very wide screens the overview tables and the service and runtime status table stop growing at 1400px and sit centred, instead of stretching to 95% of the window. On windows narrower than about 1500px nothing changes.
- The top bar, banner, footer and log view are not capped. The cap is `--mt-content-width` (default `1400px`, set on `<html>` beside `--mt-name-col`).
- Offline tests now check, in dark and light mode, that at a 1920px viewport every overview table and the service status table is at most 1400px wide and centred (with Monit's own `<center>` neutralised so the feature's own margins do the centring), that the top bar and footer keep the full width, that Status columns still line up, that switching the feature off restores the native 95% width at once, and that at 1000px nothing changes with the feature on or off. Switch and persistence checks cover the new switch. Tests that listed the default features now include `content-width`.

## [0.3.6] — 2026-12-10

- New feature `status-pills` (on by default, switchable in the settings panel): status words such as OK, Failed or Resource limit matched are drawn as small coloured pills, on the overview tables and on service and runtime pages. A page that shows several statuses in one cell (for example Changed | Resource limit matched) gets one pill each.
- Only the status spans are pills. Colour classes that sit directly on a table cell (metric values like a red 95.0%, program output, the grey "-") stay plain coloured text. The text colour of a status is exactly what it was in each theme; the pill's border and fill are derived from it. Works in dark and light mode, with no symbols or icons. Rows are no taller than before, and the nowrap on pills is released on narrow windows.
- Offline tests now check pills in dark and light mode on the overview and service fixtures (rounded, filled, unchanged text colour, all six colour classes, plain values untouched, row height unchanged, switch off and on from the panel, persistence across reload). Tests that listed the default features now include `status-pills`.

## [0.3.5] — 2026-12-10

- New settings panel. A small gear button sits in the bottom-right corner of every Monit page. It opens a panel with a Dark mode checkbox (the same switch as the top-bar button, always in step with it), one checkbox for each layout tweak, and a Reset to defaults button. Escape or a click elsewhere closes it.
- Switches apply at once, without a reload, and are remembered per dashboard address under a second key, `monit-toolkit.settings.v1` (on/off switches only). A feature you switch off stays off before the page is drawn, so it does not flash on at refresh. Corrupt or unknown stored settings are ignored and the defaults apply.
- The hard-coded `TWEAKS` list is replaced by a `FEATURES` table at the top of the script: name, label, description and default for each feature. The panel overrides these defaults per address. Reset to defaults also puts the theme back to dark and removes the settings key.
- The panel shows the toolkit version. With storage blocked, the panel and its switches work for the current page only.
- Offline tests now cover the button and panel on all seven layouts, mouse and keyboard use, immediate and persisted switches, early application on reload, Dark mode checkbox and button staying in step, reset, corrupt and blocked storage, a 375px viewport, and absence on non-Monit pages and in frames.

## [0.3.4] — 2026-12-10

- No more white flash on the periodic refresh. The script now starts before the page is drawn. On a dashboard it has seen before, it sets the theme and layout tweaks straight away, so the refreshed page is dark from its first frame.
- The first visit to a dashboard (or a browser with storage blocked) can still flash once, because the script cannot yet know the page is Monit's. After that first visit, the address counts as known.
- On a known address, a page that turns out not to be Monit's (for example a ping reply) has everything removed again after loading: no style, no attributes, no button. Non-HTML responses are never touched.
- The theme choice is now saved on the first recognised load as well as when you press the button. A choice stored only under the earlier key is copied to the current key on first load; the earlier key is still never written or deleted.
- Offline tests now inject the script at document start, record what was applied before the page body exists, and cover first visit, known address, stored light theme, cleanup on lookalikes, and the earlier-key carry-forward.

## [0.3.3] — 2026-12-10

- Added layout tweaks, which work in both dark and light mode. The Dark mode button still switches colours only. Each tweak has an on/off switch in the `TWEAKS` list at the top of the script.
- `hide-promo`: hides the "Use M/Monit to manage all your Monit instances" text in the middle of the top bar. Home, the version link and the Dark mode button stay where they are.
- `align-columns`: gives the first column of every overview table the same width (`--mt-name-col`, 200px), so Status starts at the same place in the System, Program, Filesystem and Host tables. On narrow windows the width is released.
- Fixtures now show the live top-bar wording, and the overview has a Program table with the same malformed header markup as Monit's. The offline tests check both tweaks in dark and light mode, and the test cleanup now retries if Chrome is still writing to its profile.

## [0.3.2] — 2026-12-10

- Works on any Monit dashboard on port 2812 over HTTP or HTTPS. The script no longer checks the address; it recognises Monit by page structure instead (the navigation's `Monit` version link, the About heading, or the error-page signature), so unrelated sites are left alone.
- The About page is recognised under a reverse-proxy sub-path (any path ending in `/_about`).
- The saved theme now uses the host-neutral key `monit-toolkit.theme.v1`. The previous key `sentinel01.monit-dark.theme.v1` is read as a fallback so an existing choice carries over. It is never written or deleted.
- Renamed the internal element and attribute IDs to `monit-toolkit-style`, `monit-toolkit-toggle` and `data-monit-toolkit-theme`.
- Offline tests now cover several origins (HTTP, bare IP, no port), a reverse-proxy sub-path, lookalike pages that must not be themed, and the previous-preference fallback.

## [0.3.1] — 2026-12-06

- Highlight the full overview row in dark mode when a service link has focus or a mouse pointer is over the row. Status text retains its native meaning and theme color.

## [0.3.0] — 2026-12-06

Local development candidate for Monit 6.1.0.

- Adopted the Monit Toolkit name, filename and namespace. Kept the v0.2.0 theme preference key and the original palette.
- Recognize the shared Monit shell, standalone About page and both native error templates. Skip HTML-labelled scalar responses such as the ping body.
- Correct overview cell spacing against native ID selectors, preserve failure colors inside multiline output, and retain the runtime stop warning in dark mode.
- Constrain wide log textareas and wrap native action buttons on narrow windows. The theme button uses the existing navigation where available and has a body fallback on standalone pages.
- Added synthetic 6.1.0 fixtures, source notes and an offline Chrome regression suite.

On 2026-12-06 the operator reported clean overall execution in Firefox with Violentmonkey 2.50.0.

Earlier verification entries below describe the checks reported with each prototype.

## [0.2.0] — 2026-12-06

HTML-reconciled operator-test candidate.

### Changed
- Target every repeated `header-row` table using an attribute selector; add consistent row padding, subtle separators, neutral unstriped surfaces and tabular numerals.
- Place the toggle beside the existing version link within the native right-aligned navigation paragraph; adjust that paragraph line height in both themes.
- Document actual overview and runtime markup and unchanged refresh intervals.

### Verified
- Parsed both operator-supplied 5.34.3 HTML exports and checked selector coverage, table counts and refresh metadata.
- JavaScript syntax and mocked-DOM regression checks passed.

### Pending
- Real browser and userscript-manager acceptance; browser navigation to the private origin was blocked in the test environment.
- Service detail, about and log markup and visual acceptance remain unverified.
- Exact upstream release source retrieval remains unverified, although actual overview/runtime markup is now available.

## [0.1.0] — 2026-12-06

Initial operator-test candidate; not a production release.

### Added
- Exact single-host HTTPS origin guard and userscript metadata.
- Charcoal palette, differentiated native table/navigation surfaces, typography, form controls, logs and focus styling.
- Semantic green, yellow, red, orange, blue and gray text styling.
- Keyboard-operable, persistent dark/light toggle with native light restoration.
- Installation, customization, rollback and operator acceptance instructions.

### Verified
- JavaScript syntax with Node.js.
- Mocked DOM guards, toggle logic, persistence, duplicate prevention and missing-storage/navigation fallback.

### Pending
- Exact Monit 5.34.3 source and live dashboard markup inspection.
- Real browser/extension injection, visual contrast, native control layout, automatic refresh and authentication acceptance.
