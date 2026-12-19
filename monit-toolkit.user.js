// ==UserScript==
// @name         Monit Toolkit
// @namespace    monit-toolkit
// @version      0.3.40
// @license      MIT
// @description  Lightweight, local-only theming and visual refinements for the native Monit web interface.
// @include      http://*:2812/*
// @include      https://*:2812/*
// @noframes
// @grant        none
// @run-at       document-start
// @homepageURL  https://github.com/StarlightDaemon/monit-toolkit
// @supportURL   https://github.com/StarlightDaemon/monit-toolkit/issues
// ==/UserScript==

(() => {
  'use strict';
  const KEY = 'monit-toolkit.theme.v1';
  const ATTR = 'data-monit-toolkit-theme';
  const STYLE_ID = 'monit-toolkit-style';
  const BUTTON_ID = 'monit-toolkit-toggle';
  const DEFAULT_THEME = 'dark';
  const TWEAK_ATTR = 'data-monit-toolkit-tweaks';
  const VERSION = '0.3.40';
  const SETTINGS_KEY = 'monit-toolkit.settings.v1'; // JSON object of feature id -> boolean.
  const SETTINGS_ID = 'monit-toolkit-settings';
  const PANEL_ID = 'monit-toolkit-panel';
  const SUMMARY_ID = 'monit-toolkit-summary';
  const LOG_NOTICE_ID = 'monit-toolkit-log-notice';
  const JUMP_ID = 'monit-toolkit-jump';
  const WALL_NOTE_ID = 'monit-toolkit-wall-note';
  const WALL_NOTE_MS = 4000;
  const REFRESH_ID = 'monit-toolkit-refresh';
  const PAUSE_ID = 'monit-toolkit-pause';
  const PAUSE_NOTE_ID = 'monit-toolkit-pause-note';
  // pause-refresh holds Monit's reload only while the page is younger than this. Monit's action forms carry a security token checked
  // against a cookie that every response renews and that lives 600 seconds; 540 leaves a minute for the reload to complete before
  // the token of the page just held would have been refused.
  const HOLD_MAX_MS = 540000;
  const COUNTDOWN_MIN = 10; // Below this interval a once-a-second countdown would only flicker.
  const PROBLEMS_ID = 'monit-toolkit-problems';
  const SHOW_ATTR = 'data-monit-toolkit-show'; // problems-only: marks a pending row or a table that must stay visible.
  const FILTER_ID = 'monit-toolkit-filter';
  const FILTER_KEY = 'monit-toolkit.filter.v1'; // sessionStorage (this tab only): the filter text, and whether the box had focus and where its caret was.
  const FILTERED_ATTR = 'data-monit-toolkit-filtered'; // service-filter: marks a row, or a table, that the filter hides.
  const LOG_NOTICE_BYTES = 1040000; // Monit puts only the first 1,048,576 bytes of the log file on the page.
  // Every switchable feature. `on` is the default; the settings panel overrides it per address.
  // A feature that runs script has `run({ nav, switchFeature, loaded })` (loaded: the page is just loading, not a switch pressed in the panel), which returns its cleanup function. It starts in the ready phase
  // on a recognised page when the feature is on, and its cleanup runs when the feature is switched off.
  const FEATURES = [
    { id: 'hide-promo', group: 'Look', label: 'Hide M/Monit promotion', hint: 'Blanks the centre of the top bar.', on: true },
    { id: 'align-columns', group: 'Layout', label: 'Align Status columns', hint: 'Gives every overview table the same first-column width.', on: true },
    { id: 'status-pills', group: 'Look', label: 'Status pills', hint: 'Draws status words as small coloured pills.', on: true },
    { id: 'content-width', group: 'Layout', label: 'Limit content width', hint: 'Caps tables at a comfortable width on very wide screens.', on: true },
    { id: 'compact-rows', group: 'Layout', label: 'Compact rows', hint: 'Tighter rows, to fit more on screen.', on: false },
    { id: 'tab-status', group: 'Overview', label: 'Status in tab title', hint: 'Shows how many services are not OK in the browser tab.', on: true, run: ctx => tabStatus(ctx) },
    { id: 'status-summary', group: 'Overview', label: 'Status summary', hint: 'One line under the banner with the count of services in each state.', on: true, run: () => statusSummary() },
    { id: 'copy-summary', group: 'Overview', label: 'Copy status summary', hint: 'Adds a Copy button to Status summary. Only service counts are copied.', on: false },
    { id: 'log-tail', group: 'Actions and tools', label: 'Log opens at newest', hint: 'Scrolls the log view to its last lines.', on: true, run: () => logTail() },
    { id: 'confirm-actions', group: 'Actions and tools', label: 'Confirm risky actions', hint: 'Asks before Stop, Restart, Disable monitoring or stopping the Monit web page.', on: true, run: ctx => confirmActions(ctx) },
    { id: 'problems-only', group: 'Overview', label: 'Problems only', hint: 'Hides services that are OK.', on: false, run: ctx => problemsOnly(ctx) },
    { id: 'row-highlight', group: 'Look', label: 'Row highlight', hint: 'Tints the overview row under the pointer or keyboard focus.', on: true },
    { id: 'pills-light', group: 'Look', label: 'Readable pills in light mode', hint: 'Darker status colours for pills on the light page.', on: true },
    { id: 'jump-to-actions', group: 'Actions and tools', label: 'Jump to actions', hint: 'On long pages, a link at the top that scrolls to the action buttons.', on: true, run: () => jumpToActions() },
    { id: 'narrow-tables', group: 'Layout', label: 'Narrow-window tables', hint: 'On a narrow window, a wide table scrolls sideways on its own.', on: true },
    { id: 'sticky-bar', group: 'Layout', label: 'Sticky top bar', hint: 'Keeps the top bar in view while scrolling.', on: false },
    { id: 'wall-mode', group: 'Layout', label: 'Wall display mode', hint: 'On the overview, hides the bars and enlarges the text. Escape leaves it.', on: false, run: ctx => wallMode(ctx) },
    { id: 'refresh-countdown', group: 'Actions and tools', label: 'Refresh countdown', hint: 'Shows when the page was loaded and when it will next reload.', on: false, run: () => refreshCountdown() },
    { id: 'refresh-overdue', group: 'Actions and tools', label: 'Refresh overdue', hint: 'Warns in Refresh countdown when a visible page is 10 seconds late.', on: false },
    { id: 'pause-refresh', group: 'Actions and tools', label: 'Pause button', hint: 'Adds a button that holds Monit\'s automatic reload for up to 9 minutes.', on: false, run: () => pauseRefresh() },
    { id: 'relative-times', group: 'Overview', label: 'Relative times', hint: 'Adds "3 min ago" after dates. Assumes this browser and the Monit host share a time zone.', on: true, run: () => relativeTimes() },
    { id: 'service-filter', group: 'Overview', label: 'Service filter', hint: 'A box on the overview that hides services whose names do not match.', on: false, run: ctx => serviceFilter(ctx) },
    { id: 'keyboard-shortcuts', group: 'Actions and tools', label: 'Keyboard shortcuts', hint: 'h Home, r Runtime, s settings, / filter.', on: false, run: ctx => keyboardShortcuts(ctx) },
  ];

  // Early phase. Guards that need no DOM: fail closed in a frame or on a non-HTML response.
  if (window.top !== window.self ||
      document.contentType !== 'text/html' ||
      document.getElementById(STYLE_ID)) return;

  // All dark palette values and density settings are centralized here.
  const css = `
    html[${ATTR}="dark"] {
      color-scheme: dark;
      --md-bg: #111418;
      --md-surface: #191e25;
      --md-raised: #222933;
      --md-stripe: #1d242d;
      --md-row-highlight: #303d4d;
      --md-border: #394451;
      --md-text: #e1e7ef;
      --md-muted: #aebac9;
      --md-link: #91c5ff;
      --md-focus: #a8d1ff;
      --md-green: #77df9b;
      --md-red: #ff9494;
      --md-yellow: #f4d675;
      --md-orange: #ffb77e;
      --md-blue: #91c5ff;
      --md-gray: #aebac9;
      --md-font: system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
      --md-mono: ui-monospace, 'SFMono-Regular', Consolas, monospace;
      --md-overview-y: 6px;
      --md-cell-y: 7px;
      --md-cell-x: 10px;
      background: var(--md-bg) !important;
      color: var(--md-text) !important;
    }
    html[${ATTR}="dark"] body {
      background: var(--md-bg) !important;
      color: var(--md-text) !important;
      font: 14px/1.5 var(--md-font) !important;
    }
    html[${ATTR}="dark"] :is(h1,h2,h3,h4) {
      color: var(--md-text) !important;
      font-weight: 600;
      line-height: 1.35;
    }
    html[${ATTR}="dark"] h1 { font-size: 24px; }
    html[${ATTR}="dark"] h2 { font-size: 19px; }
    html[${ATTR}="dark"] a { color: var(--md-link) !important; }
    html[${ATTR}="dark"] a:hover { text-decoration: underline; }
    html[${ATTR}="dark"] :is(#nav,#header) {
      background: var(--md-raised) !important;
      border-color: var(--md-border) !important;
    }
    html[${ATTR}="dark"] #nav {
      font: 13px/1.5 var(--md-font) !important;
    }
    html[${ATTR}="dark"] #nav td { padding: 6px 10px; }
    html[${ATTR}="dark"] #nav p { margin: 0; }
    /* Both target versions repeat this ID. Match native ID specificity on every table. */
    html[${ATTR}="dark"] #header-row {
      font-variant-numeric: tabular-nums;
    }
    html[${ATTR}="dark"] #header-row th {
      font-weight: 600;
      color: var(--md-text);
      border-bottom: 1px solid var(--md-border);
    }
    html[${ATTR}="dark"] #header-row td {
      padding: var(--md-overview-y) var(--md-cell-x);
      border-bottom: 1px solid var(--md-border);
    }
    html[${ATTR}="dark"] #header-row tr:not(.stripe) td {
      background: var(--md-surface);
    }
    html[${ATTR}="dark"] #status-table {
      background: var(--md-surface) !important;
      font-variant-numeric: tabular-nums;
    }
    html[${ATTR}="dark"] #status-table th {
      background: var(--md-raised) !important;
      font-weight: 600;
    }
    html[${ATTR}="dark"] #status-table :is(th,td,tr) {
      border-color: var(--md-border) !important;
    }
    html[${ATTR}="dark"] #status-table :is(th,td) {
      padding: var(--md-cell-y) var(--md-cell-x);
    }
    html[${ATTR}="dark"] .stripe { background: var(--md-stripe) !important; }
    html[${ATTR}="dark"] .rule { background: var(--md-border) !important; }
    html[${ATTR}="dark"] :is(hr,fieldset) { border-color: var(--md-border); }
    html[${ATTR}="dark"] #footer { color: var(--md-muted) !important; }
    html[${ATTR}="dark"] :is(pre,code,tt) { font-family: var(--md-mono); }
    html[${ATTR}="dark"] pre {
      background: var(--md-surface);
      color: inherit;
      border: 1px solid var(--md-border);
      padding: 12px;
      white-space: pre-wrap;
      overflow-wrap: anywhere;
      overflow: auto;
    }
    html[${ATTR}="dark"] :is(input:not([type="hidden"]):not([type="checkbox"]):not([type="radio"]),button,select,textarea) {
      background: var(--md-raised);
      color: var(--md-text);
      border: 1px solid var(--md-border);
      border-radius: 5px;
      font-family: var(--md-font);
    }
    html[${ATTR}="dark"] :is(button,input[type="submit"],input[type="button"]) {
      padding: 6px 12px;
    }
    html[${ATTR}="dark"] :is(button,input,select,textarea):disabled {
      opacity: .65;
    }
    html[${ATTR}="dark"] :focus-visible {
      outline: 2px solid var(--md-focus) !important;
      outline-offset: 2px;
    }
    html[${ATTR}="dark"] #status-table td { overflow-wrap: anywhere; }
    html[${ATTR}="dark"] #buttons td[style*="color:red"] { color: var(--md-red) !important; }
    html[${ATTR}="dark"] #main textarea[readonly] {
      box-sizing: border-box;
      max-width: 96%;
      padding: var(--md-cell-y) var(--md-cell-x);
      font-family: var(--md-mono);
    }
    html[${ATTR}="dark"] body[bgcolor] {
      box-sizing: border-box;
      margin: 0 auto;
      padding: 1rem;
      max-width: 72ch;
    }
    /* Layout tweaks apply in both themes: scoped by TWEAK_ATTR, never by the theme attribute. */
    html[${TWEAK_ATTR}] { --mt-name-col: 200px; --mt-content-width: 1400px; --mt-row-highlight: #d4e5fa;
      --mt-pill-green: #075c20; --mt-pill-red: #a80014; --mt-pill-orange: #933700; --mt-pill-yellow: #665400; --mt-pill-blue: #1733c4; --mt-pill-gray: #505050; }
    /* row-highlight: tint the overview row under the pointer or keyboard focus. Dark uses the palette's own colour;
       light uses --mt-row-highlight, a blue-grey that differs from both the plain (white) and the striped (#edf5ff) row.
       Cells only, so header rows (th) are never tinted. */
    html[${ATTR}="dark"][${TWEAK_ATTR}~="row-highlight"] #header-row tr:is(:hover, :focus-within) > td {
      background: var(--md-row-highlight);
    }
    html[${ATTR}="light"][${TWEAK_ATTR}~="row-highlight"] #header-row tr:is(:hover, :focus-within) > td {
      background: var(--mt-row-highlight);
    }
    /* hide-promo: blank the centre cell of the three-cell top bar. visibility keeps the layout. */
    html[${TWEAK_ATTR}~="hide-promo"] #main table#nav tr > td:nth-child(2):nth-last-child(2) {
      visibility: hidden;
    }
    /* align-columns: native .first is unreliable (duplicate class attribute), so match structurally. */
    html[${TWEAK_ATTR}~="align-columns"] #header-row tr:first-child > th:first-child {
      box-sizing: content-box;
      width: var(--mt-name-col);
      min-width: var(--mt-name-col);
    }
    /* status-pills: status spans only. Colour classes on a cell itself are values and stay plain.
       The text colour is untouched; border and fill come from it. The negative margin keeps row height. */
    html[${TWEAK_ATTR}~="status-pills"] :is(#header-row, #status-table) td > span:is(.green-text, .red-text, .yellow-text, .orange-text, .blue-text, .gray-text) {
      display: inline-block;
      margin: -2px 0;
      padding: 0 .55em;
      border: 1px solid color-mix(in srgb, currentColor 45%, transparent);
      border-radius: 999px;
      background: color-mix(in srgb, currentColor 14%, transparent);
      line-height: 1.15;
      white-space: nowrap;
    }
    /* pills-light: Monit's light status colours (lime, yellow, #999...) are faint on white, so with pills on, the pill text
       gets darker colours of the same hue, each at least 4.5:1 against its own fill over white or the stripe. Border and fill
       still derive from the text colour. Light theme only, and only the status spans that status-pills draws (same selector). */
    html[${ATTR}="light"][${TWEAK_ATTR}~="status-pills"][${TWEAK_ATTR}~="pills-light"] :is(#header-row, #status-table) td > span.green-text { color: var(--mt-pill-green); }
    html[${ATTR}="light"][${TWEAK_ATTR}~="status-pills"][${TWEAK_ATTR}~="pills-light"] :is(#header-row, #status-table) td > span.red-text { color: var(--mt-pill-red); }
    html[${ATTR}="light"][${TWEAK_ATTR}~="status-pills"][${TWEAK_ATTR}~="pills-light"] :is(#header-row, #status-table) td > span.orange-text { color: var(--mt-pill-orange); }
    html[${ATTR}="light"][${TWEAK_ATTR}~="status-pills"][${TWEAK_ATTR}~="pills-light"] :is(#header-row, #status-table) td > span.yellow-text { color: var(--mt-pill-yellow); }
    html[${ATTR}="light"][${TWEAK_ATTR}~="status-pills"][${TWEAK_ATTR}~="pills-light"] :is(#header-row, #status-table) td > span.blue-text { color: var(--mt-pill-blue); }
    html[${ATTR}="light"][${TWEAK_ATTR}~="status-pills"][${TWEAK_ATTR}~="pills-light"] :is(#header-row, #status-table) td > span.gray-text { color: var(--mt-pill-gray); }
    /* pills-light, gray cells: Monit's empty-value dash (a td.gray-text on a program page) is #999 on white, 2.8:1. A little
       darker passes 3:1 and still reads as gray. Light theme only; the cell itself, not the status spans above. */
    html[${ATTR}="light"][${TWEAK_ATTR}~="pills-light"] #main td.gray-text { color: #808080; }
    /* content-width: cap the data tables and centre them. The top bar, banner, footer and log are not capped. */
    html[${TWEAK_ATTR}~="content-width"] :is(#header-row, #status-table) {
      max-width: var(--mt-content-width);
      margin-left: auto;
      margin-right: auto;
    }
    /* compact-rows: vertical spacing only. Header cells, the banner and its gap are trimmed, not flattened:
       Monit's 30px above each table is the gap between the stacked tables. Placed after the dark padding rules.
       The status-table rule is dark-only: it tightens the script's own 7px there, but in light mode Monit's own padding
       may already be smaller than 3px and the rule would make rows taller. */
    html[${TWEAK_ATTR}~="compact-rows"] #header-row td { padding-top: 2px; padding-bottom: 2px; }
    html[${TWEAK_ATTR}~="compact-rows"] #header-row th { padding-top: 14px; padding-bottom: 4px; }
    html[${ATTR}="dark"][${TWEAK_ATTR}~="compact-rows"] #status-table :is(th, td) { padding-top: 3px; padding-bottom: 3px; }
    html[${TWEAK_ATTR}~="compact-rows"] #header { margin-bottom: 12px; }
    html[${TWEAK_ATTR}~="compact-rows"] #header h1 { padding-top: 12px; }
    /* problems-only: hide OK rows in CSS so they never flash at a reload. A row is OK when its status cell has a green
       span and no other colour. The script marks (SHOW_ATTR) rows with a pending action and tables that still have a
       row to show, since CSS cannot read text or nest :has(). A table with no coloured problem status is hidden unless marked. */
    html[${TWEAK_ATTR}~="problems-only"] #header-row tr:has(> td:nth-child(2) span.green-text):not(:has(> td:nth-child(2) span:is(.red-text, .orange-text, .yellow-text, .blue-text, .gray-text))):not([${SHOW_ATTR}]) {
      display: none;
    }
    html[${TWEAK_ATTR}~="problems-only"] table#header-row:not(:has(td:nth-child(2) span:is(.red-text, .orange-text, .yellow-text, .blue-text, .gray-text))):not([${SHOW_ATTR}]) {
      display: none;
    }
    /* sticky-bar: position: sticky needs #main not to be a scroll container, and Monit gives it overflow: auto. display: flow-root keeps
       the block formatting context that overflow: auto made (so margins and the footer's -50px trick lay out the same) while
       overflow: visible lets the page itself scroll, in both directions, so a wide table is never cut off. (overflow: clip cuts wide
       content off; overflow: visible clip works but was not needed.) Light mode gets an explicit opaque bar colour, the same grey as
       Monit's own; dark's bar is already opaque. scroll-padding-top keeps scroll targets and focused links from landing under the bar. */
    html[${TWEAK_ATTR}~="sticky-bar"] { scroll-padding-top: 5rem; }
    html[${TWEAK_ATTR}~="sticky-bar"] #main { display: flow-root; overflow: visible; }
    html[${TWEAK_ATTR}~="sticky-bar"] #main table#nav { position: sticky; top: 0; z-index: 100; }
    html[${ATTR}="light"][${TWEAK_ATTR}~="sticky-bar"] #main table#nav { background-color: #ddd; }
    /* wall-mode: the overview only (:has), so every other page keeps its top bar and footer. All of it is CSS, so it is in force before
       the first paint at each reload. The banner stays; the data tables, the summary line and the problems bar are 1.5 times as large. */
    html[${TWEAK_ATTR}~="wall-mode"]:has(#main table#header-row) :is(#nav, #footer) { display: none; }
    /* Monit's body has a fixed line height (16px/20px): at 1.5 times the size, lines that wrap in a cell would be drawn over each other. */
    html[${TWEAK_ATTR}~="wall-mode"]:has(#main table#header-row) table#header-row { font-size: 1.5em; line-height: 1.25; }
    html[${TWEAK_ATTR}~="wall-mode"]:has(#main table#header-row) :is(#${SUMMARY_ID}, #${PROBLEMS_ID}) { font-size: 20px; }
    html[${TWEAK_ATTR}~="wall-mode"]:has(#main table#header-row) #${PROBLEMS_ID} button { font-size: 18px; }
    html[${TWEAK_ATTR}~="wall-mode"]:has(#main table#header-row) #${FILTER_ID} { font-size: 20px; }
    /* service-filter: the filter only sets FILTERED_ATTR; this rule is the whole hiding. The selectors are more specific than narrow-tables' display
       rule, so a hidden table stays hidden in a narrow window. A row that problems-only hides stays hidden by its own rule. */
    html[${TWEAK_ATTR}~="service-filter"] :is(#header-row, #header-row tr)[${FILTERED_ATTR}] { display: none; }
    @media (max-width: 48rem) {
      html[${TWEAK_ATTR}~="status-pills"] :is(#header-row, #status-table) td > span:is(.green-text, .red-text, .yellow-text, .orange-text, .blue-text, .gray-text) {
        white-space: normal;
      }
      html[${ATTR}="dark"] #buttons tr {
        display: flex;
        flex-wrap: wrap;
        gap: var(--md-cell-x);
      }
      html[${ATTR}="dark"] #buttons td { padding: 0; }
      html[${ATTR}="dark"] #header-row .first { min-width: 0; width: auto; }
      html[${TWEAK_ATTR}~="align-columns"] #header-row tr:first-child > th:first-child {
        width: auto;
        min-width: 0;
      }
      /* sticky-bar: the bar's text wraps in a narrow window and the bar is taller (about 100px measured in light mode at 375px). */
      html[${TWEAK_ATTR}~="sticky-bar"] { scroll-padding-top: 7rem; }
      /* Leave the fixed gear (32px wide, 12px inset) clear of wrapped footer links. */
      html[${TWEAK_ATTR}~="narrow-tables"] #footer { padding-right: 48px; }
      /* narrow-tables: a table cannot scroll itself, so it becomes a block that does (same 95% width, margins and cap as
         before) and its tbody becomes the table that is as wide as its content, at least the block. A table that fits looks
         the same; a wide one scrolls inside its own box instead of widening #main. Display only: it sits after the problems-only
         rules, whose selectors are more specific, so hidden tables and rows stay hidden. */
      html[${TWEAK_ATTR}~="narrow-tables"] :is(#header-row, #status-table) {
        display: block;
        overflow-x: auto;
      }
      html[${TWEAK_ATTR}~="narrow-tables"] :is(#header-row, #status-table) > tbody {
        display: table;
        width: 100%;
        box-sizing: border-box; /* Monit's collapsed 1px cell borders (#status-table) stick half a border out of a table's width: without this the tbody is 1px wider than its box and the box gets a scrollbar of its own. */
        table-layout: inherit;
      }
      /* The service page's button row is five forms wide in a table. Dark mode already wraps it (above); the light page did not,
         and it alone would widen #main, so with this feature on, light wraps it the same way. */
      html[${ATTR}="light"][${TWEAK_ATTR}~="narrow-tables"] #buttons tr {
        display: flex;
        flex-wrap: wrap;
        gap: 10px;
      }
    }
    /* Native semantic classes: preserve the meaning, not the old neon hues. */
    html[${ATTR}="dark"] .green-text,
    html[${ATTR}="dark"] .green-text a { color: var(--md-green) !important; }
    html[${ATTR}="dark"] .red-text,
    html[${ATTR}="dark"] .red-text a { color: var(--md-red) !important; }
    html[${ATTR}="dark"] .yellow-text,
    html[${ATTR}="dark"] .yellow-text a { color: var(--md-yellow) !important; }
    html[${ATTR}="dark"] .orange-text,
    html[${ATTR}="dark"] .orange-text a { color: var(--md-orange) !important; }
    html[${ATTR}="dark"] .blue-text,
    html[${ATTR}="dark"] .blue-text a { color: var(--md-blue) !important; }
    html[${ATTR}="dark"] .gray-text,
    html[${ATTR}="dark"] .gray-text a { color: var(--md-gray) !important; }
    /* The toggle remains visible in both themes. Native light CSS is untouched. */
    html[${ATTR}="dark"] #nav p:has(> #${BUTTON_ID}) { line-height: 1.5; }
    /* Light mode: Monit's bar is 39px tall because its own line height is 0 and the paragraph around the button keeps its default 14px
       margins; a button of 31px plus 8px of margin would double the bar. Equal negative margins give the button a margin box of no
       height, so it sits on the paragraph's margins and the bar keeps Monit's height. The ring is drawn flush so that the bar's edge does not cut it. */
    html[${ATTR}="light"] #${BUTTON_ID} { margin: -16px 8px; }
    html[${ATTR}="light"] #${BUTTON_ID}:focus-visible { outline-offset: 0; }
    #${BUTTON_ID} {
      appearance: none;
      display: inline-block;
      box-sizing: border-box;
      margin: 4px 8px;
      padding: 6px 10px;
      border: 1px solid #68788a;
      border-radius: 5px;
      background: #f2f5f8;
      color: #243142;
      font: 600 12px/1.4 system-ui, sans-serif;
      cursor: pointer;
      white-space: nowrap;
      vertical-align: middle;
    }
    html[${ATTR}="dark"] #${BUTTON_ID} {
      background: var(--md-raised);
      color: var(--md-text);
    }
    #${BUTTON_ID}:focus-visible { outline: 2px solid var(--md-focus, #356eb1); outline-offset: 2px; }
    /* Settings button and panel: fixed bottom-right, quiet until used, readable in both themes. */
    #${SETTINGS_ID} {
      appearance: none;
      position: fixed;
      right: 12px;
      bottom: 12px;
      z-index: 2147483000;
      display: flex;
      align-items: center;
      justify-content: center;
      box-sizing: border-box;
      width: 32px;
      height: 32px;
      margin: 0;
      padding: 0;
      border: 1px solid #68788a;
      border-radius: 50%;
      background: #f2f5f8;
      color: #243142;
      cursor: pointer;
      opacity: .6;
    }
    #${SETTINGS_ID}:is(:hover, :focus-visible, [aria-expanded="true"]) { opacity: 1; }
    #${SETTINGS_ID}:focus-visible { outline: 2px solid var(--md-focus, #356eb1); outline-offset: 2px; }
    #${SETTINGS_ID} svg { display: block; width: 18px; height: 18px; fill: currentColor; }
    #${PANEL_ID} {
      position: fixed;
      right: 12px;
      bottom: 52px;
      z-index: 2147483000;
      box-sizing: border-box;
      width: 320px;
      max-width: calc(100vw - 24px);
      max-height: calc(100vh - 64px);
      overflow: auto;
      margin: 0;
      padding: 12px 14px;
      border: 1px solid #68788a;
      border-radius: 8px;
      background: #fff;
      color: #243142;
      font: 13px/1.4 system-ui, sans-serif;
      text-align: left;
      box-shadow: 0 4px 16px rgba(0, 0, 0, .3);
    }
    #${PANEL_ID}[hidden] { display: none; }
    #${PANEL_ID} .mt-title { margin-bottom: 4px; font-size: 14px; }
    #${PANEL_ID} .mt-title span { margin-left: 6px; font-weight: 400; opacity: .75; }
    #${PANEL_ID} fieldset { min-width: 0; margin: 12px 0 0; padding: 0; border: 0; border-top: 1px solid #68788a; }
    #${PANEL_ID} legend { padding: 0 8px 0 0; color: inherit; font-weight: 700; }
    #${PANEL_ID} label { display: flex; align-items: flex-start; gap: 8px; margin: 8px 0; cursor: pointer; }
    #${PANEL_ID} input[type="checkbox"] { flex: none; width: 15px; height: 15px; margin: 2px 0 0; }
    #${PANEL_ID} .mt-name { display: block; font-weight: 600; }
    #${PANEL_ID} .mt-hint { display: block; font-size: 11.5px; color: #4b5867; }
    #${PANEL_ID} button {
      appearance: none;
      margin: 4px 0 0;
      padding: 5px 10px;
      border: 1px solid #68788a;
      border-radius: 5px;
      background: #f2f5f8;
      color: #243142;
      font: 600 12px/1.4 system-ui, sans-serif;
      cursor: pointer;
    }
    html[${ATTR}="dark"] :is(#${SETTINGS_ID}, #${PANEL_ID} button) {
      background: var(--md-raised);
      color: var(--md-text);
      border-color: var(--md-border);
    }
    html[${ATTR}="dark"] #${PANEL_ID} {
      background: var(--md-surface);
      color: var(--md-text);
      border-color: var(--md-border);
    }
    html[${ATTR}="dark"] #${PANEL_ID} .mt-hint { color: var(--md-muted); }
    #${PANEL_ID} :focus-visible { outline: 2px solid var(--md-focus, #356eb1); outline-offset: 2px; }
    /* status-summary: one quiet line under the banner. Our own element; nothing of Monit's is restyled. */
    #${SUMMARY_ID} {
      box-sizing: border-box;
      margin: 0 auto;
      padding: 0 12px;
      color: #4b5867;
      font: 13px/1.5 system-ui, sans-serif;
      text-align: center;
    }
    #${SUMMARY_ID} .mt-bad { color: #b3261e; }
    html[${ATTR}="dark"] #${SUMMARY_ID} { color: var(--md-muted); font-family: var(--md-font); }
    html[${ATTR}="dark"] #${SUMMARY_ID} .mt-bad { color: var(--md-red) !important; }
    /* problems-only: the bar saying how much is shown, with the way back. */
    #${PROBLEMS_ID} {
      box-sizing: border-box;
      margin: 8px auto;
      padding: 0 12px;
      color: #243142;
      font: 13px/1.5 system-ui, sans-serif;
      text-align: center;
    }
    :is(#${SUMMARY_ID}, #${PROBLEMS_ID}) button {
      appearance: none;
      margin: 0 0 0 8px;
      padding: 2px 10px;
      border: 1px solid #68788a;
      border-radius: 5px;
      background: #f2f5f8;
      color: #243142;
      font: 600 12px/1.4 system-ui, sans-serif;
      cursor: pointer;
    }
    html[${ATTR}="dark"] #${PROBLEMS_ID} { color: var(--md-text); font-family: var(--md-font); }
    html[${ATTR}="dark"] :is(#${SUMMARY_ID}, #${PROBLEMS_ID}) button { background: var(--md-raised); color: var(--md-text); border-color: var(--md-border); }
    /* service-filter: a quiet line of ours under the banner (and the summary and problems bar): a search box and the count. It takes its text size from
       the line, so it grows with wall mode; the box is as wide as 16 characters and never wider than the window. */
    #${FILTER_ID} {
      box-sizing: border-box;
      margin: 8px auto;
      padding: 0 12px;
      color: #243142;
      font: 13px/1.5 system-ui, sans-serif;
      text-align: center;
    }
    #${FILTER_ID} input {
      appearance: none;
      box-sizing: border-box;
      width: 16em;
      max-width: 100%;
      margin: 0;
      padding: 2px 8px;
      border: 1px solid #68788a;
      border-radius: 5px;
      background: #fff;
      color: #243142;
      font: inherit;
    }
    #${FILTER_ID} input:focus-visible { outline: 2px solid var(--md-focus, #356eb1); outline-offset: 2px; }
    #${FILTER_ID} .mt-count { margin-left: 8px; color: #4b5867; white-space: nowrap; }
    #${FILTER_ID} .mt-count[hidden] { display: none; }
    html[${ATTR}="dark"] #${FILTER_ID} { color: var(--md-text); font-family: var(--md-font); }
    html[${ATTR}="dark"] #${FILTER_ID} input { background: var(--md-raised); color: var(--md-text); border-color: var(--md-border); }
    html[${ATTR}="dark"] #${FILTER_ID} .mt-count { color: var(--md-muted); }
    /* log-tail: the notice above Monit's form when the displayed text approaches Monit's 1 MiB limit. */
    #${LOG_NOTICE_ID} {
      margin: 8px auto;
      padding: 0 12px;
      color: #243142;
      font: 13px/1.5 system-ui, sans-serif;
      text-align: center;
    }
    html[${ATTR}="dark"] #${LOG_NOTICE_ID} { color: var(--md-text); font-family: var(--md-font); }
    /* jump-to-actions: one small centred line of ours above the status table; the link colour is explicit in light mode
       (dark mode already colours every link). */
    #${JUMP_ID} {
      box-sizing: border-box;
      margin: 6px auto;
      padding: 0 12px;
      font: 13px/1.5 system-ui, sans-serif;
      text-align: center;
    }
    #${JUMP_ID} a { color: #0b4a99; }
    html[${ATTR}="dark"] #${JUMP_ID} { font-family: var(--md-font); }
    /* wall-mode: the short notice after the switch is turned on from the panel. */
    #${WALL_NOTE_ID} {
      position: fixed;
      top: 12px;
      left: 50%;
      transform: translateX(-50%);
      z-index: 2147483000;
      box-sizing: border-box;
      max-width: calc(100vw - 24px);
      padding: 8px 16px;
      border: 1px solid #68788a;
      border-radius: 8px;
      background: #fff;
      color: #243142;
      font: 600 16px/1.4 system-ui, sans-serif;
      text-align: center;
      box-shadow: 0 4px 16px rgba(0, 0, 0, .3);
    }
    html[${ATTR}="dark"] #${WALL_NOTE_ID} {
      background: var(--md-surface);
      color: var(--md-text);
      border-color: var(--md-border);
      font-family: var(--md-font);
    }
    /* refresh-countdown: a quiet label fixed at the bottom-left, the mirror of the gear's offset (12px, 12px). It stops short of the
       gear's column, so the two cannot overlap in a narrow window; dimmed like the gear but with a stronger text colour, since it is text. */
    #${REFRESH_ID} {
      position: fixed;
      left: 12px;
      bottom: 12px;
      z-index: 2147483000;
      box-sizing: border-box;
      max-width: calc(100vw - 72px);
      padding: 3px 9px;
      overflow: hidden;
      border: 1px solid #68788a;
      border-radius: 5px;
      background: #f2f5f8;
      color: #243142;
      font: 12px/1.5 system-ui, sans-serif;
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
      text-overflow: ellipsis;
      opacity: .75;
    }
    #${REFRESH_ID}.mt-overdue { opacity: 1; border-color: #c68419; font-weight: 600; }
    #${REFRESH_ID}:hover { opacity: 1; }
    /* pause-refresh: its button takes the corner (72px wide, whatever it reads), so the label moves right of it and gets that much less room.
       Its "Paused" text sits beside the button, or above the row when the countdown label already sits there. Scoped by the switches. */
    html[${TWEAK_ATTR}~="pause-refresh"] #${REFRESH_ID} { left: 92px; max-width: calc(100vw - 152px); }
    #${PAUSE_ID} {
      appearance: none;
      position: fixed;
      left: 12px;
      bottom: 12px;
      z-index: 2147483000;
      box-sizing: border-box;
      width: 72px;
      margin: 0;
      padding: 3px 9px;
      border: 1px solid #68788a;
      border-radius: 5px;
      background: #f2f5f8;
      color: #243142;
      font: 600 12px/1.5 system-ui, sans-serif;
      text-align: center;
      white-space: nowrap;
      cursor: pointer;
      opacity: .75;
    }
    #${PAUSE_ID}:is(:hover, :focus-visible) { opacity: 1; }
    #${PAUSE_ID}:disabled { opacity: .6; cursor: default; }
    #${PAUSE_ID}:focus-visible { outline: 2px solid var(--md-focus, #356eb1); outline-offset: 2px; }
    #${PAUSE_NOTE_ID} {
      position: fixed;
      left: 92px;
      bottom: 12px;
      z-index: 2147482999;
      box-sizing: border-box;
      max-width: calc(100vw - 152px);
      padding: 3px 9px;
      overflow: hidden;
      border: 1px solid #68788a;
      border-radius: 5px;
      background: #f2f5f8;
      color: #243142;
      font: 12px/1.5 system-ui, sans-serif;
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
      text-overflow: ellipsis;
      opacity: .75;
    }
    html[${TWEAK_ATTR}~="refresh-countdown"] #${PAUSE_NOTE_ID} { left: 12px; bottom: 42px; max-width: calc(100vw - 72px); }
    html[${ATTR}="dark"] :is(#${PAUSE_ID}, #${PAUSE_NOTE_ID}) {
      background: var(--md-raised);
      color: var(--md-text);
      border-color: var(--md-border);
      font-family: var(--md-font);
    }
    html[${ATTR}="dark"] #${REFRESH_ID} {
      background: var(--md-raised);
      color: var(--md-text);
      border-color: var(--md-border);
      font-family: var(--md-font);
    }
    /* relative-times: the age after a date, in a span of ours inside the date's cell. Muted, regular weight, on one line. It inherits
       the cell's size, so it scales with the table (wall mode). */
    .mt-ago { color: #4b5867; font-weight: 400; white-space: nowrap; }
    html[${ATTR}="dark"] .mt-ago { color: var(--md-muted); }
    @media print { #${SETTINGS_ID}, #${PANEL_ID}, #${JUMP_ID}, #${WALL_NOTE_ID}, #${REFRESH_ID}, #${PAUSE_ID}, #${PAUSE_NOTE_ID} { display: none !important; } }
  `;

  const valid = value => value === 'light' || value === 'dark';
  const defaults = () => Object.fromEntries(FEATURES.map(f => [f.id, f.on]));
  // Start from the defaults; take only known ids with boolean values. Anything else is ignored.
  const readSettings = () => {
    const result = defaults();
    try {
      const stored = JSON.parse(localStorage.getItem(SETTINGS_KEY));
      if (stored && typeof stored === 'object' && !Array.isArray(stored))
        for (const { id } of FEATURES) if (typeof stored[id] === 'boolean') result[id] = stored[id];
    } catch { /* Missing, blocked or corrupt: defaults. */ }
    return result;
  };
  let settings = readSettings();
  let theme = DEFAULT_THEME;
  let known = false; // A stored value means this address was recognised as Monit before.
  try {
    const saved = localStorage.getItem(KEY);
    if (valid(saved)) theme = saved;
    known = valid(saved);
  } catch { /* Storage blocked: never known, so the theme starts at the ready phase. */ }

  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = css;

  let reconcile = null; // Set in the ready phase, once the panel exists: starts or stops each feature's `run`.
  // The attribute lists the switched-on features; absent when none is on.
  const applyTweaks = () => {
    const on = FEATURES.filter(f => settings[f.id]).map(f => f.id).join(' ');
    if (on) document.documentElement.setAttribute(TWEAK_ATTR, on);
    else document.documentElement.removeAttribute(TWEAK_ATTR);
    reconcile?.();
  };

  const make = (tag, props, ...kids) => {
    const el = Object.assign(document.createElement(tag), props);
    el.append(...kids);
    return el;
  };
  // An element of ours that a script feature inserts into the page: marked so it can be told from Monit's own markup.
  const own = (tag, props, ...kids) => {
    const el = make(tag, props, ...kids);
    el.setAttribute('data-monit-toolkit', '');
    return el;
  };

  // Reads every overview data row: { row, name, href, state, pending }. Never writes.
  // state: failed (any red span), else changed (orange or yellow), else initializing (blue), else unmonitored (gray),
  // else ok (green), else other. pending: the status cell mentions a queued action ("restart pending").
  const classifyRows = () => Array.from(document.querySelectorAll('#header-row tr'))
    .filter(row => !row.querySelector('th') && row.cells.length >= 2)
    .map(row => {
      const [first, status] = row.cells;
      const link = first.querySelector('a');
      const has = cls => status.querySelector('span.' + cls) !== null;
      const state = has('red-text') ? 'failed' : has('orange-text') || has('yellow-text') ? 'changed'
        : has('blue-text') ? 'initializing' : has('gray-text') ? 'unmonitored' : has('green-text') ? 'ok' : 'other';
      return { row, name: (link || first).textContent.trim(), href: link ? link.getAttribute('href') : null,
        state, pending: /pending/i.test(status.textContent) };
    });
  const notOk = service => service.state === 'failed' || service.state === 'changed';
  const problemShown = service => service.state !== 'ok' || service.pending; // What problems-only leaves visible (see problemsOnly).

  // Optional controls share their parent feature's lifetime.
  const settingsWatchers = new Set();
  const copyControl = (line, counts) => {
    const button = own('button', { type: 'button', textContent: 'Copy counts' });
    let reset;
    button.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(counts);
      } catch {
        if (button.isConnected) window.prompt('Copy these service counts:', counts);
        return;
      }
      if (!button.isConnected) return;
      button.textContent = 'Copied';
      clearTimeout(reset);
      reset = setTimeout(() => { button.textContent = 'Copy counts'; }, 2000);
    });
    const sync = () => {
      if (settings['copy-summary']) {
        if (!button.isConnected) line.append(button);
      } else {
        clearTimeout(reset);
        button.remove();
        button.textContent = 'Copy counts';
      }
    };
    settingsWatchers.add(sync);
    sync();
    return () => { settingsWatchers.delete(sync); clearTimeout(reset); };
  };

  // status-summary: on the overview only, one line after the banner with the count in each state, and the failing
  // or changed services as links of our own (same href as Monit's row link). Built with DOM methods only.
  const statusSummary = () => {
    const banner = document.querySelector('#header');
    const services = banner && document.querySelector('#header-row') ? classifyRows() : [];
    if (!services.length) return () => {};
    const n = services.length;
    const groups = [['ok', 'OK'], ['failed', 'failing'], ['changed', 'changed'], ['initializing', 'initializing'],
      ['unmonitored', 'not monitored'], ['other', 'other']]
      .map(([state, label]) => [services.filter(s => s.state === state).length, label, state === 'failed'])
      .filter(([count]) => count);
    const line = own('div', { id: SUMMARY_ID }, n + (n === 1 ? ' service: ' : ' services: '));
    line.setAttribute('role', 'status');
    groups.forEach(([count, label, bad], i) => {
      if (i) line.append(', ');
      line.append(bad ? own('span', { className: 'mt-bad', textContent: count + ' ' + label }) : count + ' ' + label);
    });
    // Capture only our generated counts before adding any service names or links.
    const counts = line.textContent;
    const problems = services.filter(notOk);
    if (problems.length) line.append(' \u2014 ');
    problems.forEach((service, i) => {
      if (i) line.append(', ');
      const name = own(service.href === null ? 'span' : 'a', { className: 'mt-bad', textContent: service.name });
      if (service.href !== null) name.setAttribute('href', service.href);
      line.append(name);
    });
    banner.after(line);
    const stopCopy = copyControl(line, counts);
    return () => { stopCopy(); line.remove(); };
  };

  // problems-only: the hiding itself is CSS (see the rules above); this marks what CSS cannot know and adds the bar
  // "Showing X of N services" with a Show all button that switches the feature off like the panel checkbox does.
  const problemsOnly = ({ switchFeature }) => {
    const banner = document.querySelector('#header');
    const services = banner && document.querySelector('#header-row') ? classifyRows() : [];
    if (!services.length) return () => {};
    const shown = problemShown;
    const marked = services.filter(service => service.state === 'ok' && service.pending).map(service => service.row);
    marked.push(...new Set(services.filter(shown).map(service => service.row.closest('table'))));
    for (const el of marked) el.setAttribute(SHOW_ATTR, '');
    const n = services.length;
    const count = services.filter(shown).length;
    const plural = n === 1 ? ' service' : ' services';
    const showAll = own('button', { type: 'button', textContent: 'Show all' });
    showAll.addEventListener('click', () => switchFeature('problems-only', false));
    const bar = own('div', { id: PROBLEMS_ID }, own('span', { textContent: count ? 'Showing ' + count + ' of ' + n + plural : 'All ' + n + plural + ' OK' }), showAll);
    bar.setAttribute('role', 'status');
    (document.getElementById(SUMMARY_ID) || banner).after(bar);
    return () => {
      bar.remove();
      for (const el of marked) el.removeAttribute(SHOW_ATTR);
    };
  };

  // service-filter: on the overview only, a search box after the problems bar (else the summary, else the banner) that hides every service
  // whose name does not contain the typed text (any case, surrounding spaces ignored), and each table left with no visible service. The
  // hiding is CSS keyed on FILTERED_ATTR, which is all this sets on Monit's rows and tables; nothing is removed or reordered. A row that
  // problems-only hides stays hidden, and a table counts as empty when none of its rows would be visible with both features; the attributes
  // are worked out again when the switches change. The text is kept in sessionStorage, with whether the box had focus and its caret, so the
  // page's own reload does not lose them; storage that is blocked only means nothing survives the reload.
  const serviceFilter = ({ loaded }) => {
    const clearStored = () => { try { sessionStorage.removeItem(FILTER_KEY); } catch { /* No storage. */ } };
    const banner = document.querySelector('#header');
    const services = banner && document.querySelector('#header-row') ? classifyRows() : [];
    if (!services.length) return clearStored;
    const tables = [...new Set(services.map(service => service.row.closest('table')))];
    const input = own('input', { type: 'search', placeholder: 'Filter services', autocomplete: 'off', spellcheck: false });
    input.setAttribute('aria-label', 'Filter services');
    const count = own('span', { className: 'mt-count', hidden: true });
    count.setAttribute('role', 'status');
    const box = own('div', { id: FILTER_ID }, input, count);
    const mark = (el, on) => { if (on) el.setAttribute(FILTERED_ATTR, ''); else el.removeAttribute(FILTERED_ATTR); };
    const apply = () => {
      const text = input.value.trim().toLowerCase();
      const visible = new Set(); // Tables with a visible row.
      let matching = 0;
      for (const service of services) {
        const match = text === '' || service.name.toLowerCase().includes(text);
        mark(service.row, !match);
        if (match && (!settings['problems-only'] || problemShown(service))) {
          matching++;
          visible.add(service.row.closest('table'));
        }
      }
      for (const table of tables) mark(table, text !== '' && !visible.has(table));
      count.hidden = text === '';
      count.textContent = matching + ' of ' + services.length;
    };
    const save = () => {
      const focus = document.activeElement === input;
      try {
        if (input.value === '' && !focus) sessionStorage.removeItem(FILTER_KEY);
        else sessionStorage.setItem(FILTER_KEY, JSON.stringify({ text: input.value, focus,
          start: input.selectionStart, end: input.selectionEnd, direction: input.selectionDirection }));
      } catch { /* No storage: the filter works for this page view only. */ }
    };
    let saved = null;
    try { saved = JSON.parse(sessionStorage.getItem(FILTER_KEY)); } catch { /* Missing, blocked or corrupt. */ }
    if (!saved || typeof saved !== 'object' || typeof saved.text !== 'string') saved = null;
    if (saved) input.value = saved.text;
    input.addEventListener('input', () => { apply(); save(); });
    for (const type of ['focus', 'blur', 'keyup', 'mouseup', 'select']) input.addEventListener(type, save);
    // Escape belongs to the box while it has focus: the first clears the text, the next leaves the box. It is not passed on, so it
    // closes nothing else, and the browser's own clearing of a search box is not left to run twice.
    input.addEventListener('keydown', event => {
      if (event.key !== 'Escape' || event.isComposing) return;
      event.stopPropagation();
      event.preventDefault();
      if (input.value !== '') {
        input.value = '';
        apply();
        save();
      } else input.blur();
    });
    window.addEventListener('pagehide', save);
    // Placed after whatever of problems-only and status-summary is there; those two place themselves directly after the banner or the
    // summary, so a later switch of either keeps the order.
    (document.getElementById(PROBLEMS_ID) || document.getElementById(SUMMARY_ID) || banner).after(box);
    apply();
    // The problems-only switch changes which rows are visible, so the tables that are left empty change with it.
    const watch = new MutationObserver(apply);
    watch.observe(document.documentElement, { attributes: true, attributeFilter: [TWEAK_ATTR] });
    // Back after a reload: the focus and caret only when the page is loading, and only if nothing else has taken the focus.
    if (saved && saved.focus === true && loaded && (!document.activeElement || document.activeElement === document.body)) {
      input.focus({ preventScroll: true });
      const [start, end] = [saved.start, saved.end].map(n => Number.isSafeInteger(n) ? n : input.value.length);
      input.setSelectionRange(start, end, ['forward', 'backward', 'none'].includes(saved.direction) ? saved.direction : 'none');
    }
    return () => {
      watch.disconnect();
      window.removeEventListener('pagehide', save);
      box.remove();
      for (const el of [...services.map(service => service.row), ...tables]) el.removeAttribute(FILTERED_ATTR);
      clearStored();
    };
  };

  // keyboard-shortcuts: one keydown listener on the document, on Monit's own pages with a top bar. h follows Monit's Home link (the first link of the
  // breadcrumb), r follows the link to the Runtime page that Monit puts on the overview (the banner's "running"), s opens or closes the settings panel
  // as a click on the gear does, / focuses the service-filter box and selects its text. Links are activated, not read and rewritten, so the navigation
  // is Monit's own; there is no key for the log, because Monit reaches it only by submitting a form with its token, and this script never submits one.
  // A key is ignored with Ctrl, Alt or Meta held, when it repeats, when something else has already handled it, while composing text, and when typed in a
  // place that takes text (see takesText). The letters also do nothing with Shift. preventDefault() is called only for a key that does something.
  // Only text entry counts as typing: a checkbox, a button and the other inputs that take no text do not, so `s` still closes the settings panel
  // while the focus sits on one of its checkboxes (opening the panel puts the focus there); closing it that way gives the focus back to the gear, as Escape does.
  const NON_TEXT_INPUTS = new Set(['checkbox', 'radio', 'button', 'submit', 'reset', 'image', 'range', 'color', 'file']);
  const takesText = target => target instanceof Element &&
    (target.isContentEditable || target.closest('textarea, select') !== null || (target.matches('input') && !NON_TEXT_INPUTS.has(target.type)));
  const keyboardShortcuts = ({ nav }) => {
    if (!nav) return () => {}; // About and error pages have no top bar: nothing to follow, and no keys.
    const runtimeLink = () => Array.from(document.querySelectorAll('#main a[href]')).find(link => {
      if (link.closest('[data-monit-toolkit]')) return false;
      try {
        const url = new URL(link.getAttribute('href'), location.href);
        return url.origin === location.origin && url.pathname.endsWith('/_runtime');
      } catch { return false; }
    });
    const onKey = event => {
      if (event.ctrlKey || event.altKey || event.metaKey || event.repeat || event.defaultPrevented || event.isComposing) return;
      if (takesText(event.target)) return;
      const letter = event.shiftKey ? '' : event.key;
      let go = null;
      if (letter === 'h') go = document.querySelector('#main table#header-row') ? null : nav.querySelector('tr > td:first-child a'); // The overview is Home.
      else if (letter === 'r') go = location.pathname.endsWith('/_runtime') ? null : runtimeLink(); // The Runtime page's own link is to itself.
      else if (letter === 's') go = document.getElementById(SETTINGS_ID);
      else if (event.key === '/') go = document.querySelector('#' + FILTER_ID + ' input');
      if (!go) return;
      event.preventDefault();
      if (event.key === '/') {
        go.focus();
        go.select();
      } else {
        // Closing the panel from inside it: the click does what the gear does, which leaves the focus where it is, on a checkbox that is now hidden.
        // Give it to the gear, as Escape does.
        const panel = document.getElementById(PANEL_ID);
        const leaving = go.id === SETTINGS_ID && panel && !panel.hidden && panel.contains(document.activeElement);
        go.click();
        if (leaving) go.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  };

  // log-tail: on the log page, scroll the text area to its end once. When the text is close to Monit's 1 MiB limit the
  // newest lines may be missing, so show a warning. The text, the area and its form are untouched.
  const logTail = () => {
    const area = document.querySelector('#main textarea[readonly]');
    if (!area) return () => {};
    area.scrollTop = area.scrollHeight;
    let notice = null;
    if (new TextEncoder().encode(area.value).length >= LOG_NOTICE_BYTES) {
      notice = own('p', { id: LOG_NOTICE_ID, textContent: 'Monit shows up to the first 1 MiB of this log. Newer lines may be missing.' });
      (area.form || area).before(notice);
    }
    return () => notice?.remove(); // The scroll position stays where it is.
  };

  // tab-status: the overview shows how many services are not OK; other shell pages show the breadcrumb
  // (and "(not OK)" on a failing service). About and error pages are left alone. Cleanup restores the title.
  const tabStatus = ({ nav }) => {
    const original = document.title;
    let title = null;
    if (document.querySelector('#header-row')) {
      const bad = classifyRows().filter(notOk).length;
      if (bad) title = '(' + bad + ' not OK) ' + original;
    } else if (nav) {
      const crumb = nav.querySelectorAll('tr > td:first-child a')[1]?.textContent.trim();
      if (crumb) {
        const status = Array.from(document.querySelectorAll('#status-table tr')).find(r => r.cells[0]?.textContent.trim() === 'Status');
        const bad = status?.cells[1]?.querySelector('span.red-text, span.orange-text, span.yellow-text');
        title = (bad ? '(not OK) ' : '') + crumb + ' \u00b7 ' + original;
      }
    }
    if (title !== null) document.title = title;
    return () => { if (title !== null) document.title = original; };
  };

  // confirm-actions: the one feature that steps in front of Monit's own forms. A single capture-phase submit listener asks
  // before the risky actions in table#buttons. "No" cancels the submission; "yes" does nothing, so the browser carries on with
  // Monit's submission as it is. To decide, it reads the form's method and address and the value of its hidden action field; the token is never read, nothing is changed, and nothing is submitted here.
  const confirmActions = ({ nav }) => {
    const onSubmit = event => {
      const form = event.target;
      if (event.defaultPrevented || !(form instanceof HTMLFormElement) || !form.closest('#main table#buttons') ||
          (form.getAttribute('method') || '').toLowerCase() !== 'post') return;
      // A field named "action" shadows form.action, so read the attribute and look the field up in the form.
      const field = form.querySelector('input[type="hidden"][name="action"]');
      if (!field) return;
      const value = field.value;
      const path = address => { try { return new URL(address ?? '', location.href).pathname; } catch { return ''; } };
      const runtime = '/_runtime';
      let message = null;
      if (path(location.href).endsWith(runtime)) { // The Runtime page: only its own stop form asks.
        if (value === 'stop' && path(form.getAttribute('action')).endsWith(runtime))
          message = 'Stop the Monit web page? It cannot be started again from the browser.';
      } else {
        const name = nav?.querySelectorAll('tr > td:first-child a')[1]?.textContent.trim() || 'this service';
        const asks = { stop: 'Stop ' + name + '?', restart: 'Restart ' + name + '?', unmonitor: 'Disable monitoring of ' + name + '?' };
        if (Object.hasOwn(asks, value)) message = asks[value];
      }
      if (message !== null && !window.confirm(message)) event.preventDefault();
    };
    document.addEventListener('submit', onSubmit, true);
    return () => document.removeEventListener('submit', onSubmit, true);
  };

  // jump-to-actions: Monit puts its action buttons after the whole status table. When the table is below the bottom of the
  // window as the feature starts, one line of ours goes directly before the first status table (or, with none, before the
  // content block holding the buttons) with a link that scrolls the buttons into view. The link's address is "#buttons", but a
  // click is cancelled: the address must stay as Monit's reload would see it. Nothing of Monit's is touched; focus is not moved.
  const jumpToActions = () => {
    const main = document.querySelector('#main');
    const buttons = main?.querySelector('table#buttons');
    if (!buttons || !buttons.querySelector('form') || buttons.getBoundingClientRect().top <= window.innerHeight) return () => {};
    let container = main.querySelector(':scope > center');
    if (!container?.contains(buttons)) container = main;
    let anchor = main.querySelector('#status-table');
    if (!anchor) {
      anchor = buttons;
      while (anchor.parentElement !== container) anchor = anchor.parentElement;
    }
    const link = own('a', { href: '#buttons', textContent: 'Actions \u2193' });
    link.addEventListener('click', event => {
      event.preventDefault();
      const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      buttons.scrollIntoView({ block: 'center', behavior: still ? 'auto' : 'smooth' });
    });
    const line = own('p', { id: JUMP_ID }, link);
    anchor.before(line);
    return () => line.remove();
  };

  // wall-mode: the hiding and enlarging are CSS (see the rules above). The script gives the way out: on the overview only, Escape
  // switches the feature off through switchFeature. Not while the settings panel is open (Escape then only closes it: this listener
  // is in the capture phase, so it sees the panel still open before the panel's own listener closes it), and not for keys typed in a
  // field. When the switch has just been turned on from the panel (not on a load), a notice of ours says so for a few seconds.
  const wallMode = ({ switchFeature, loaded }) => {
    if (!document.querySelector('#main table#header-row')) return () => {};
    const onKey = event => {
      const panel = document.getElementById(PANEL_ID);
      if (event.key !== 'Escape' || (panel && !panel.hidden)) return;
      const target = event.target;
      if (target instanceof Element && (target.closest('input, textarea, select') || target.isContentEditable)) return;
      switchFeature('wall-mode', false);
    };
    document.addEventListener('keydown', onKey, true);
    let note = null;
    let timer = 0;
    if (!loaded) {
      note = own('div', { id: WALL_NOTE_ID, textContent: 'Wall display mode. Press Escape to leave.' });
      note.setAttribute('role', 'status');
      document.body.append(note);
      timer = setTimeout(() => { note.remove(); note = null; }, WALL_NOTE_MS);
    }
    return () => {
      document.removeEventListener('keydown', onKey, true);
      clearTimeout(timer);
      note?.remove();
    };
  };

  // refresh-countdown: reads Monit's refresh tag and shows when this page finished loading and when it will next reload. It never
  // changes the tag or the reload. The interval is the leading whole number of seconds of `content` ("60", "60; url=/", quoted or not);
  // anything else is no refresh. Elapsed time comes from performance.now (monotonic, from the load event, or from the navigation's
  // load time when the feature starts on a page that has already loaded); the clock is read only to print the load time.
  const refreshSeconds = () => {
    for (const meta of document.querySelectorAll('meta[http-equiv="refresh" i]')) {
      const found = /^\s*(\d+)\s*(?:[;,\s].*)?$/s.exec(meta.getAttribute('content') ?? '');
      const seconds = found ? Number(found[1]) : 0;
      if (Number.isSafeInteger(seconds) && seconds > 0) return seconds;
    }
    return 0;
  };
  // When the page finished loading, on performance.now's scale: calls back with it once, from the load event, or at once (from the
  // navigation's recorded load time) when the page has already loaded. Returns the function that cancels a callback still waiting.
  const whenLoaded = callback => {
    if (document.readyState !== 'complete') {
      const onLoad = () => callback(performance.now());
      window.addEventListener('load', onLoad, { once: true });
      return () => window.removeEventListener('load', onLoad);
    }
    const entry = performance.getEntriesByType('navigation')[0];
    const t = performance.timing;
    let at = entry ? entry.loadEventStart : t.loadEventStart > 0 ? t.loadEventStart - t.navigationStart : 0;
    if (!(at > 0 && at <= performance.now())) at = performance.now(); // Load event not recorded yet: it is about now.
    callback(at);
    return () => {};
  };
  // pause-refresh and refresh-countdown share one fact: the reload is being held. held is read by both; setHeld tells the watchers.
  let held = false;
  const heldWatchers = new Set();
  const setHeld = value => {
    held = value;
    for (const watcher of heldWatchers) watcher();
  };
  const refreshCountdown = () => {
    const seconds = refreshSeconds();
    if (!seconds) return () => {};
    const pad = n => String(n).padStart(2, '0');
    let loadAt = 0; // performance.now() value at which the page finished loading.
    let label = null;
    let stamp = ''; // The load time as hh:mm:ss, in the browser's local time.
    let timer = 0;
    let visibleSince = 0;
    const show = () => {
      const now = performance.now();
      const left = seconds - Math.floor((now - loadAt) / 1000);
      // Give a background tab a fresh grace period when it becomes visible again.
      const overdue = settings['refresh-overdue'] && !held && !document.hidden &&
        left <= -10 && now - visibleSince >= 10000;
      const suffix = held ? ' · paused' : seconds < COUNTDOWN_MIN ? '' : ' · ' + (left > 0 ? 'next in ' + left + ' s' : 'next: now');
      const text = overdue ? 'Refresh overdue · ' + stamp : 'Updated ' + stamp + suffix;
      label.classList.toggle('mt-overdue', overdue);
      if (label.textContent !== text) label.textContent = text;
    };
    const visibility = () => {
      visibleSince = performance.now();
      show();
    };
    const sync = () => {
      const ticking = seconds >= COUNTDOWN_MIN || settings['refresh-overdue'];
      if (ticking && !timer) timer = setInterval(show, 1000);
      if (!ticking && timer) { clearInterval(timer); timer = 0; }
      show();
    };
    const start = () => {
      const at = new Date(Date.now() - (performance.now() - loadAt));
      stamp = pad(at.getHours()) + ':' + pad(at.getMinutes()) + ':' + pad(at.getSeconds());
      label = own('div', { id: REFRESH_ID, title: 'Monit reloads this page every ' + seconds + (seconds === 1 ? ' second' : ' seconds') });
      sync();
      document.body.append(label);
      heldWatchers.add(show);
      settingsWatchers.add(sync);
      document.addEventListener('visibilitychange', visibility);
    };
    const cancel = whenLoaded(at => {
      loadAt = at;
      start();
    });
    return () => {
      cancel();
      heldWatchers.delete(show);
      settingsWatchers.delete(sync);
      document.removeEventListener('visibilitychange', visibility);
      clearInterval(timer);
      label?.remove();
    };
  };

  // pause-refresh: a button that holds Monit's automatic reload. Pressing it calls window.stop(), which cancels the pending reload
  // (the refresh tag is never touched); the page then reloads itself, with a fresh GET of its own address that replaces the history
  // entry (as Monit's refresh does, and never as a form re-submission), when Resume is pressed, when the page is HOLD_MAX_MS old, or when
  // the feature is switched off. Not stored: a pause covers one page view. Needs the page loaded, since stop() would cut its loading short.
  const pauseRefresh = () => {
    if (!refreshSeconds()) return () => {};
    // The page's age on two clocks, the larger taken. Either can be wrong: performance.now may stand still while the computer sleeps, and
    // Date may be set back. Taking the larger can only end the hold early, never late; a late end is what breaks the action buttons' token.
    const age = () => Math.max(performance.now() - loadAt, Date.now() - loadWall);
    const tooOld = 'This page is too old to hold: Monit\'s action buttons stop working on a page older than ten minutes. Reload the page first.';
    const idle = 'Holds Monit\'s automatic reload for up to 9 minutes, then reloads the page. Press again to reload at once.';
    const button = own('button', { type: 'button', id: PAUSE_ID, textContent: 'Pause', disabled: true, title: idle });
    button.setAttribute('aria-pressed', 'false');
    let loadAt = 0; // performance.now() value at which the page finished loading.
    let loadWall = 0; // Date.now() value at that moment.
    let loaded = false;
    let note = null;
    let expire = 0; // Unpaused: the one timer that disables the button when the page turns too old.
    let tick = 0; // Paused: updates the text once a second and ends the hold at the deadline.
    const resume = () => {
      clearInterval(tick);
      button.disabled = true; // A second press must not queue a second reload.
      setHeld(false);
      location.replace(location.href.split('#')[0]);
    };
    const show = () => {
      const left = Math.ceil((HOLD_MAX_MS - age()) / 1000);
      if (left <= 0) return resume();
      const text = 'Paused \u00b7 reloads in ' + Math.floor(left / 60) + ':' + String(left % 60).padStart(2, '0');
      if (note.textContent !== text) note.textContent = text;
    };
    const old = () => {
      button.disabled = true;
      button.title = tooOld;
    };
    const pause = () => {
      if (age() >= HOLD_MAX_MS) return old(); // The one-shot timer was late (sleep, a hidden tab): too old after all.
      clearTimeout(expire);
      window.stop();
      button.textContent = 'Resume';
      button.title = 'Reloads the page now and lets Monit\'s own refresh run again.';
      button.setAttribute('aria-pressed', 'true');
      note = own('div', { id: PAUSE_NOTE_ID });
      document.body.append(note);
      setHeld(true);
      show();
      tick = setInterval(show, 1000);
    };
    // Timers are slow or stopped while the computer sleeps or the tab is hidden, so the age is also checked the moment the user is back.
    const check = () => {
      if (!loaded) return;
      if (held) show();
      else if (age() >= HOLD_MAX_MS) old();
    };
    button.addEventListener('click', () => (held ? resume() : pause()));
    document.body.append(button);
    document.addEventListener('visibilitychange', check);
    window.addEventListener('focus', check);
    window.addEventListener('pageshow', check);
    const cancel = whenLoaded(at => {
      loadAt = at;
      loadWall = Date.now() - (performance.now() - at);
      loaded = true;
      const left = HOLD_MAX_MS - age();
      if (left <= 0) return old();
      button.disabled = false;
      expire = setTimeout(old, left);
    });
    return () => {
      cancel();
      document.removeEventListener('visibilitychange', check);
      window.removeEventListener('focus', check);
      window.removeEventListener('pageshow', check);
      clearTimeout(expire);
      clearInterval(tick);
      button.remove();
      note?.remove();
      if (held) resume();
    };
  };

  // relative-times: after a date in a table cell, a span of ours with its age ("3 min ago"). Only the data tables, only a cell whose whole
  // trimmed text is exactly one of Monit's two date forms ("10 Dec 2026 08:00:00" or "Thu, 10 Dec 2026 08:00:00", English names, 24-hour,
  // the Monit host's local time with no zone) and which holds no element; anything else is left alone. The fields are read as local time
  // in this browser's zone, which is right only if the Monit host is in the same zone. Ages are computed once, at start. A date that does
  // not parse, or lies more than 90 seconds ahead (clocks or zones disagree), gets nothing: a wrong age is worse than none.
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const DATE_FORM = new RegExp('^(?:(' + WEEKDAYS.join('|') + '), )?(\\d{1,2}) (' + MONTHS.join('|') + ') (\\d{4}) (\\d{2}):(\\d{2}):(\\d{2})$');
  const parseDate = text => {
    const found = DATE_FORM.exec(text);
    if (!found) return null;
    const [day, year, hour, minute, second] = [found[2], found[4], found[5], found[6], found[7]].map(Number);
    const month = MONTHS.indexOf(found[3]);
    if (year < 1970 || year > 2100) return null;
    const date = new Date(year, month, day, hour, minute, second);
    // The fields must come back unchanged: that rejects 31 Feb, hour 24, second 60 and a time that does not exist in this zone.
    if (date.getFullYear() !== year || date.getMonth() !== month || date.getDate() !== day ||
        date.getHours() !== hour || date.getMinutes() !== minute || date.getSeconds() !== second) return null;
    if (found[1] && WEEKDAYS[date.getDay()] !== found[1]) return null;
    return date.getTime();
  };
  const ageText = ms => { // ms: how long ago. Null when the date is more than 90 seconds in the future.
    if (ms < -90000) return null;
    if (ms < 60000) return 'just now';
    if (ms < 3600000) return Math.floor(ms / 60000) + ' min ago';
    if (ms < 172800000) return Math.floor(ms / 3600000) + ' h ago';
    return Math.floor(ms / 86400000) + ' days ago';
  };
  const relativeTimes = () => {
    const now = Date.now();
    const added = [];
    for (const cell of document.querySelectorAll('#header-row td, #status-table td')) {
      if (cell.children.length) continue;
      const text = cell.textContent.trim();
      const then = parseDate(text);
      const age = then === null ? null : ageText(now - then);
      if (age === null) continue;
      const span = own('span', { className: 'mt-ago', title: text, textContent: ' \u00b7 ' + age });
      cell.append(span);
      added.push(span);
    }
    return () => { for (const span of added) span.remove(); };
  };

  // Idempotent. Appends to <html>: <head> may not exist yet.
  const install = () => {
    const root = document.documentElement;
    root.setAttribute(ATTR, theme);
    applyTweaks();
    if (!style.isConnected) root.append(style);
  };
  // Set once the ready phase has decided this page is not Monit's. A late early-phase install (below) must then stay out.
  let rejected = false;
  const uninstall = () => {
    rejected = true;
    style.remove();
    document.documentElement?.removeAttribute(ATTR);
    document.documentElement?.removeAttribute(TWEAK_ATTR);
  };

  // Known address: theme before first paint. At document-start <html> may not exist yet.
  if (known) {
    if (document.documentElement) install();
    else {
      const watch = new MutationObserver(() => {
        if (!document.documentElement) return;
        watch.disconnect();
        // On a tiny page this can run after the ready phase has already undone everything (real Monit's /_ping: "pong").
        if (!rejected) install();
      });
      watch.observe(document, { childList: true });
    }
  }

  // Ready phase: recognise the page, then keep or undo everything the early phase did.
  const ready = () => {
    // _ping and _getid can also be served as text/html. Only theme native UI.
    // Every shape must carry Monit's own name, since any address may match the include.
    const isMonit = el => /^monit\b/i.test(el?.textContent.trim() ?? '');
    const navTable = document.querySelector('#main table#nav');
    const nav = isMonit(navTable?.querySelector('a[href$="_about"]')) ? navTable : null;
    const about = location.pathname.endsWith('/_about') && document.title === 'about monit' &&
      isMonit(document.querySelector('body > h1 a'));
    // The two upstream error templates share a reason heading and a signature link.
    const errorHeading = document.querySelector('body > h2');
    const errorPage = errorHeading && isMonit(document.querySelector('body > hr + a > font')) &&
      document.title.replace(/^\d{3} /, '') === errorHeading.textContent.trim();
    if (!document.body || (!nav && !about && !errorPage)) return uninstall();

    install();
    const button = document.createElement('button');
    button.type = 'button'; // Never submit a native Monit service-action form.
    button.id = BUTTON_ID;
    button.textContent = 'Dark mode';
    button.setAttribute('aria-label', 'Dark mode');

    const row = (setting, label, hint) => {
      const input = make('input', { type: 'checkbox' });
      input.dataset.setting = setting;
      return make('label', {}, input, make('span', {},
        make('span', { className: 'mt-name', textContent: label }),
        make('span', { className: 'mt-hint', textContent: hint })));
    };
    const themeRow = row('theme', 'Dark mode', 'The same switch as the button in the top bar.');
    // Group the controls without changing feature startup or cleanup order.
    const groups = new Map([['Look', [themeRow]]]);
    for (const { group, id, label, hint } of FEATURES) {
      if (!groups.has(group)) groups.set(group, []);
      groups.get(group).push(row(id, label, hint));
    }
    const sections = Array.from(groups, ([name, rows]) =>
      make('fieldset', {}, make('legend', { textContent: name }), ...rows));
    const reset = make('button', { type: 'button', textContent: 'Reset to defaults' });
    const panel = make('div', { id: PANEL_ID, hidden: true },
      make('div', { className: 'mt-title' }, make('strong', { textContent: 'Monit Toolkit' }),
        make('span', { className: 'mt-version', textContent: VERSION })),
      ...sections, reset);
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-label', 'Monit Toolkit settings');
    const box = setting => panel.querySelector('input[data-setting="' + setting + '"]');

    // Gear outline: eight trapezoid teeth around a hole, drawn here so no image is fetched.
    const ns = 'http://www.w3.org/2000/svg';
    const gear = document.createElementNS(ns, 'svg');
    const outline = document.createElementNS(ns, 'path');
    const points = [];
    for (let i = 0; i < 8; i++) for (const [deg, r] of [[-9, 7.4], [-6, 10], [6, 10], [9, 7.4]]) {
      const t = (i * 45 + deg) * Math.PI / 180;
      points.push((12 + r * Math.sin(t)).toFixed(2) + ' ' + (12 - r * Math.cos(t)).toFixed(2));
    }
    outline.setAttribute('d', 'M' + points.join('L') + 'ZM12 8.6a3.4 3.4 0 1 0 0 6.8a3.4 3.4 0 1 0 0-6.8Z');
    outline.setAttribute('fill-rule', 'evenodd');
    gear.setAttribute('viewBox', '0 0 24 24');
    gear.setAttribute('aria-hidden', 'true');
    gear.setAttribute('focusable', 'false');
    gear.append(outline);
    const opener = make('button', { type: 'button', id: SETTINGS_ID, title: 'Monit Toolkit settings' }, gear);
    opener.setAttribute('aria-label', 'Monit Toolkit settings');
    opener.setAttribute('aria-haspopup', 'dialog');
    opener.setAttribute('aria-controls', PANEL_ID);
    opener.setAttribute('aria-expanded', 'false');

    // One place keeps the top-bar button and the panel checkboxes in step.
    const apply = () => {
      document.documentElement.setAttribute(ATTR, theme);
      button.setAttribute('aria-pressed', String(theme === 'dark'));
      button.title = theme === 'dark' ? 'Switch to native light theme' : 'Switch to dark theme';
      box('theme').checked = theme === 'dark';
      for (const f of FEATURES) box(f.id).checked = settings[f.id];
    };
    const setTheme = value => {
      theme = value;
      apply();
      try { localStorage.setItem(KEY, theme); } catch { /* No storage available. */ }
    };
    const setOpen = open => {
      panel.hidden = !open;
      opener.setAttribute('aria-expanded', String(open));
    };
    button.addEventListener('click', () => setTheme(theme === 'dark' ? 'light' : 'dark'));
    box('theme').addEventListener('change', event => setTheme(event.target.checked ? 'dark' : 'light'));
    // Every way of switching a feature goes through here: setting, tweak attribute, running state, panel box, storage.
    const switchFeature = (id, on) => {
      settings[id] = on;
      applyTweaks();
      box(id).checked = on;
      // Another tab may have edited or reset the saved switches since this page loaded.
      // Merge only this choice. Applying remote changes here could end a local pause.
      try {
        const latest = readSettings();
        latest[id] = on;
        localStorage.setItem(SETTINGS_KEY, JSON.stringify(latest));
      } catch { /* No storage. */ }
    };
    for (const f of FEATURES) box(f.id).addEventListener('change', event => switchFeature(f.id, event.target.checked));
    reset.addEventListener('click', () => {
      settings = defaults();
      applyTweaks();
      try { localStorage.removeItem(SETTINGS_KEY); } catch { /* No storage. */ }
      setTheme(DEFAULT_THEME);
    });
    opener.addEventListener('click', () => {
      setOpen(panel.hidden);
      if (!panel.hidden) panel.querySelector('input').focus();
    });
    document.addEventListener('keydown', event => {
      if (event.key !== 'Escape' || panel.hidden) return;
      setOpen(false);
      opener.focus();
    });
    document.addEventListener('pointerdown', event => {
      if (!panel.hidden && !panel.contains(event.target) && !opener.contains(event.target)) setOpen(false);
    });

    // Append only our own control; do not replace native DOM or intercept events.
    const navCell = nav?.querySelector('tr > td:last-child');
    const navParagraph = navCell?.querySelector('p.right');
    const host = navParagraph || navCell;
    if (host) host.append(button);
    else document.body.prepend(button);
    document.body.append(opener, panel);
    apply();
    // Script features: start each enabled one now; applyTweaks keeps them in step with the switches from here on.
    const running = new Map(); // Feature id -> its cleanup function.
    let loaded = true; // True for the first reconcile below, which starts the features the page loads with.
    // One feature failing must not stop the others: a `run` that throws counts as started (with nothing to clean up, so it is not tried again
    // on every later switch; switching it off and on again tries it again), and a cleanup that throws counts as done. Each is logged once.
    const failed = (f, error) => console.error('Monit Toolkit: ' + f.id + ' failed', error);
    reconcile = () => {
      for (const f of FEATURES) {
        if (!f.run) continue;
        if (settings[f.id] && !running.has(f.id)) {
          let stop;
          try { stop = f.run({ nav, switchFeature, loaded }); } catch (error) { failed(f, error); }
          running.set(f.id, stop || (() => {}));
        } else if (!settings[f.id] && running.has(f.id)) {
          try { running.get(f.id)(); } catch (error) { failed(f, error); }
          running.delete(f.id);
        }
      }
      for (const sync of settingsWatchers) sync();
    };
    reconcile();
    loaded = false;
    // Marks this address as known for the next load.
    try { if (!valid(localStorage.getItem(KEY))) localStorage.setItem(KEY, theme); } catch { /* No storage. */ }
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', ready, { once: true });
  else ready();
})();
