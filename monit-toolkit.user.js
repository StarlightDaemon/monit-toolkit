// ==UserScript==
// @name         Monit Toolkit
// @namespace    monit-toolkit
// @version      0.3.4
// @description  Lightweight, local-only theming and visual refinements for the native Monit web interface.
// @include      http://*:2812/*
// @include      https://*:2812/*
// @noframes
// @grant        none
// @run-at       document-start
// ==/UserScript==

(() => {
  'use strict';
  const KEY = 'monit-toolkit.theme.v1';
  const LEGACY_KEY = 'sentinel01.monit-dark.theme.v1'; // Read-only fallback.
  const ATTR = 'data-monit-toolkit-theme';
  const STYLE_ID = 'monit-toolkit-style';
  const BUTTON_ID = 'monit-toolkit-toggle';
  const DEFAULT_THEME = 'dark';
  const TWEAK_ATTR = 'data-monit-toolkit-tweaks';
  // Layout tweaks, independent of the theme. Set one to false to turn it off.
  const TWEAKS = { 'hide-promo': true, 'align-columns': true };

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
    html[${ATTR}="dark"] #header-row tr:is(:hover, :focus-within) > td {
      background: var(--md-row-highlight);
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
    html[${TWEAK_ATTR}] { --mt-name-col: 200px; }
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
    @media (max-width: 48rem) {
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
    #nav p:has(> #${BUTTON_ID}) { line-height: 1.5; }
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
  `;

  const valid = value => value === 'light' || value === 'dark';
  let theme = DEFAULT_THEME;
  let known = false; // A stored value means this address was recognised as Monit before.
  try {
    const saved = localStorage.getItem(KEY);
    const legacy = localStorage.getItem(LEGACY_KEY);
    if (valid(saved)) theme = saved;
    else if (valid(legacy)) theme = legacy;
    known = valid(saved) || valid(legacy);
  } catch { /* Storage blocked: never known, so the theme starts at the ready phase. */ }

  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = css;
  const tweaks = Object.keys(TWEAKS).filter(name => TWEAKS[name]).join(' ');

  // Idempotent. Appends to <html>: <head> may not exist yet.
  const install = () => {
    const root = document.documentElement;
    root.setAttribute(ATTR, theme);
    if (tweaks) root.setAttribute(TWEAK_ATTR, tweaks);
    if (!style.isConnected) root.append(style);
  };
  const uninstall = () => {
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
        install();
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

    const apply = () => {
      document.documentElement.setAttribute(ATTR, theme);
      button.setAttribute('aria-pressed', String(theme === 'dark'));
      button.title = theme === 'dark' ? 'Switch to native light theme' : 'Switch to dark theme';
    };
    button.addEventListener('click', () => {
      theme = theme === 'dark' ? 'light' : 'dark';
      apply();
      try { localStorage.setItem(KEY, theme); } catch { /* No storage available. */ }
    });

    // Append only our own control; do not replace native DOM or intercept events.
    const navCell = nav?.querySelector('tr > td:last-child');
    const navParagraph = navCell?.querySelector('p.right');
    const host = navParagraph || navCell;
    if (host) host.append(button);
    else document.body.prepend(button);
    apply();
    // Marks this address as known for the next load. Also carries a legacy choice forward.
    try { if (!valid(localStorage.getItem(KEY))) localStorage.setItem(KEY, theme); } catch { /* No storage. */ }
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', ready, { once: true });
  else ready();
})();
