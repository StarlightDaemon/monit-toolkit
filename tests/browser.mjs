// Offline Chrome fixture tests. Chrome's DevTools pipe supplies every page response.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const source = await readFile(new URL('../monit-toolkit.user.js', import.meta.url), 'utf8');
// Script metadata (0.3.32), a static check on the header text. The namespace stays as it is: a new one would make a second entry in the userscript manager.
{
  const header = source.match(/^\/\/ ==UserScript==\r?\n([\s\S]*?)^\/\/ ==\/UserScript==/m)[1];
  const keys = new Map();
  for (const line of header.split(/\r?\n/)) {
    const found = line.match(/^\/\/ @(\S+)(?:\s+(.*?))?\s*$/);
    if (found) keys.set(found[1], [...(keys.get(found[1]) || []), found[2] || '']);
  }
  const one = (name) => { assert.equal((keys.get(name) || []).length, 1, 'the header has exactly one @' + name); return keys.get(name)[0]; };
  assert.equal(one('namespace'), 'monit-toolkit', 'the namespace is unchanged');
  assert.equal(one('license'), 'MIT', 'the licence is MIT');
  assert.equal(one('homepageURL'), 'https://github.com/StarlightDaemon/monit-toolkit');
  assert.equal(one('supportURL'), 'https://github.com/StarlightDaemon/monit-toolkit/issues');
  assert.equal(keys.has('updateURL'), false, 'no @updateURL before the first release');
  assert.equal(keys.has('downloadURL'), false, 'no @downloadURL before the first release');
  assert.equal(one('grant'), 'none');
  assert.equal(/sentinel01|LEGACY_KEY/i.test(source), false, 'no code for an earlier storage key: no one else has an older install to carry over (0.3.33)');
  assert.equal(source.match(/const VERSION = '([^']+)'/)[1], one('version'), '@version equals the VERSION constant');
}
// pause-refresh holds Monit's reload only while the page is younger than HOLD_MAX_MS. The shipped constant is 540 seconds; to see the
// deadline without waiting nine minutes, pages whose path starts with /pt- run a test copy of the script in which that one constant
// is six seconds. The copy is built here by one textual replacement, and the two asserts below show it differs from the script in that alone.
const shortHold = 6000;
const shortSource = source.replace('const HOLD_MAX_MS = 540000;', 'const HOLD_MAX_MS = ' + shortHold + ';');
assert.equal(source.split('const HOLD_MAX_MS = 540000;').length, 2, 'the shipped script holds for 540 s, set in one place');
assert.equal(source.split('540000').length, 2, '540000 appears once in the shipped script');
assert.notEqual(shortSource, source);
assert.equal(shortSource.replace('const HOLD_MAX_MS = ' + shortHold + ';', 'const HOLD_MAX_MS = 540000;'), source, 'the test copy differs from the shipped script in that constant alone');
// Failure isolation (0.3.28): one feature that throws must not stop the others. Two more test copies of the script, each built by one textual
// replacement of status-summary's `run` (a feature in the middle of FEATURES): /fx-run pages run a copy in which it throws when it starts, /fx-clean
// pages a copy in which its cleanup throws after doing its work. The asserts show each copy differs from the script in that one place alone.
const summaryRun = 'run: () => statusSummary() }';
const failRun = 'run: () => { throw new Error("test failure in status-summary"); } }';
const failClean = 'run: () => { const stop = statusSummary(); return () => { stop(); throw new Error("test failure in the cleanup of status-summary"); }; } }';
assert.equal(source.split(summaryRun).length, 2, 'status-summary\'s run is written once in the shipped script');
const failRunSource = source.replace(summaryRun, failRun);
const failCleanSource = source.replace(summaryRun, failClean);
assert.notEqual(failRunSource, source);
assert.notEqual(failCleanSource, source);
assert.equal(failRunSource.replace(failRun, summaryRun), source, 'the throwing-run copy differs from the shipped script in that one place alone');
assert.equal(failCleanSource.replace(failClean, summaryRun), source, 'the throwing-cleanup copy differs from the shipped script in that one place alone');
const origin = 'https://monit.example.test:2812';
// The pages' clock. Date and performance.now start from this instant (a Thursday, 14:03:12.500 in Europe/Berlin, which is UTC+1 in
// December) and run on from there; window.clockSkew moves both forward, and window.wallSkew moves Date alone (the monotonic clock
// can stop while a computer sleeps, the wall clock can be set: pause-refresh reads both). The browser's time zone is set to Europe/Berlin over
// DevTools, so nothing here depends on the machine's date or time zone.
const clockBase = Date.UTC(2026, 11, 11, 13, 3, 12, 500);
const clockZone = 'Europe/Berlin';
const pref = 'monit-toolkit.theme.v1';
const settingsOrigin = 'https://settings.example.test:2812'; // Dedicated origin: the settings tests own its storage.
const failOrigin = 'https://failure.example.test:2812'; // Dedicated origin: the failure-isolation tests own its storage.
const settingsKey = 'monit-toolkit.settings.v1';
const button = 'document.querySelector("#monit-toolkit-toggle")';
const pages = new Map();
for (const [path, fixture] of Object.entries({
  '/': 'overview', '/sample-worker': 'service', '/_runtime': 'runtime',
  '/_about': 'about', '/_viewlog': 'log', '/missing': 'error', '/bad': 'internal-error',
})) {
  pages.set(path, await readFile(new URL('fixtures/' + fixture + '.html', import.meta.url), 'utf8'));
}
pages.set('/refresh', pages.get('/').replace('CONTENT=60', 'CONTENT=1'));
pages.set('/_ping', 'pong');
pages.set('/plain', pages.get('/'));
pages.set('/xml', '<sample/>');
// refresh-countdown pages: the overview with the refresh tag written in other ways. Chrome would act on a short or zero interval, so the
// first request for each of these is served and any later one (Monit's own reload, or a zero-delay refresh) is answered "204 No Content",
// which leaves the page where it is. The fixture tag is <meta http-equiv="refresh" content="60">.
const refreshTag = "<meta HTTP-EQUIV='REFRESH' CONTENT=60>"; // As Monit 6.1.0 writes it (see references/monit-6.1.0-pages): upper case, the value unquoted.
const refreshPages = {
  '/rc-upper': '<META HTTP-EQUIV=REFRESH CONTENT=60>', '/rc-mixed': '<Meta Http-Equiv="Refresh" Content="60">',
  '/rc-semi': '<meta http-equiv="refresh" content="60; url=/">', '/rc-space': '<meta http-equiv=refresh content=" 60 ">',
  '/rc-5': '<meta http-equiv="refresh" content="5">', '/rc-9': '<meta http-equiv="refresh" content="9">',
  '/rc-10': '<meta http-equiv="refresh" content="10">',
  '/rc-abc': '<meta http-equiv="refresh" content="abc">', '/rc-neg': '<meta http-equiv="refresh" content="-5">',
  '/rc-zero': '<meta http-equiv="refresh" content="0">', '/rc-empty': '<meta http-equiv="refresh" content="">',
  '/rc-none': '<meta http-equiv="refresh">', '/rc-float': '<meta http-equiv="refresh" content="1.5">',
  '/rc-junk': '<META HTTP-EQUIV=REFRESH CONTENT=60abc>', '/rc-url': '<meta http-equiv="refresh" content="url=/">',
  '/rc-huge': '<meta http-equiv="refresh" content="99999999999999999999">',
};
const guarded = new Set(['/rc-ok', ...Object.keys(refreshPages)]);
for (const [path, tag] of Object.entries(refreshPages)) {
  assert.ok(pages.get('/').includes(refreshTag));
  pages.set(path, pages.get('/').replace(refreshTag, tag));
}
pages.set('/rc-ok', pages.get('/'));
// pause-refresh pages. Unlike the /rc-* pages these are served on every request, so a 2-second page really reloads; each request for
// one is recorded apart, in pauseRequests, and not in `requests`. /pr-* run the script, /pt-* the test copy with the short hold.
const pausePaths = new Set();
const pauseRequests = []; // { method, path, url, body } for every document request to a pause page, in order.
const refreshOf = (html, seconds) => {
  assert.ok(html.includes(refreshTag));
  return html.replace(refreshTag, "<meta HTTP-EQUIV='REFRESH' CONTENT=" + seconds + '>');
};
const pausePage = (path, html) => { pages.set(path, html); pausePaths.add(path); };
for (const [path, seconds] of [['/pr-2', 2], ['/pr-300', 300], ['/pt-300', 300]]) pausePage(path, refreshOf(pages.get('/'), seconds));
pausePage('/pr-hold', refreshOf(pages.get('/'), 300).replace('</body>', '<img src="/pr-hold.gif" alt=""></body>')); // Its image is held back by the harness, so the load event waits.
pausePage('/pr-svc', refreshOf(pages.get('/sample-worker'), 300));
pausePage('/pr-filter', refreshOf(pages.get('/'), 300).replace(/<table id='header-row'>[\s\S]*<\/table>(?=\s*<\/center>)/, [
  '<table id="header-row"><tr><th class="left first">Process</th><th class="left">Status</th><th class="right">CPU</th></tr>',
  '<tr><td><a href="sample-worker">sample-worker</a></td><td><span class="green-text">OK</span></td><td class="right">-</td></tr>',
  '<tr><td><a href="nginx-front">nginx-front</a></td><td><span class="green-text">OK</span></td><td class="right">-</td></tr></table>'].join('')));
// The log page is first reached by a form POST; this overview is reached the same way: a form here POSTs to /pr-post, which answers a POST and a GET alike.
pausePage('/pr-form', refreshOf(pages.get('/'), 300).replace('</body>', '<form id="go" method="POST" action="/pr-post"><input type="submit" value="Go"></form></body>'));
pausePage('/pr-post', refreshOf(pages.get('/'), 300));
for (const path of pausePaths) assert.ok(pages.get(path).includes('</center>') && /<meta HTTP-EQUIV='REFRESH' CONTENT=\d+>/.test(pages.get(path)), path);
const heldImages = []; // Requests for /pr-hold.gif, held until the test lets them go.
const tinyGif = 'R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
let permit = null; // The one guarded path whose next request is a visit.
pages.set('/frame', '<iframe src="/sample-worker"></iframe>');
pages.set('/storage', pages.get('/'));
pages.set('/fx-run', pages.get('/'));
pages.set('/fx-clean', pages.get('/'));
// service-filter: an overview of nine services in three tables; names chosen so that "wor" matches in two tables and not in the third (and "WORK" in another case).
const filterRow = (name, status, extra = '<td class="right">-</td>') => '<tr><td><a href="' + name + '">' + name + '</a></td><td><span class="' + status + '-text">' + (status === 'green' ? 'OK' : status === 'red' ? 'Resource limit matched' : 'Initializing') + '</span></td>' + extra + '</tr>';
const filterTable = (title, ...rows) => '<table id="header-row">\n      <tr><th class="left first">' + title + '</th><th class="left">Status</th><th class="right">CPU</th></tr>\n      ' + rows.join('\n      ') + '\n    </table>';
pages.set('/filter', pages.get('/').replace(/<table id='header-row'>[\s\S]*<\/table>(?=\s*<\/center>)/, [
  filterTable('System', filterRow('fixture-node', 'green'), filterRow('file-store', 'green')),
  filterTable('Process', filterRow('sample-worker', 'red'), filterRow('sample-idle', 'blue'), filterRow('worker-queue', 'green'), filterRow('nginx-front', 'green')),
  filterTable('Program', filterRow('sample-check', 'green', '<td class="right">10 Dec 2026 08:00:00</td>'), filterRow('backup-job', 'green'), filterRow('WORK-report', 'green')),
].join('\n    ')));
assert.equal(pages.get('/filter').match(/<tr><td><a /g).length, 9);
pages.set('/nosession', pages.get('/filter')); // sessionStorage throws on this one (localStorage works).
// Tall action pages: many status rows push Monit's #buttons table below the bottom of the window.
const tallRows = Array.from({ length: 60 }, (v, i) => '<tr><td>Row ' + (i + 1) + '</td><td>value ' + (i + 1) + '</td></tr>').join('');
const growStatus = html => html.replace(/(<table id='status-table'>[\s\S]*?)(<\/table>)/, (all, head, end) => head + tallRows + end);
pages.set('/svc-tall', growStatus(pages.get('/sample-worker')));
pages.set('/runtime-tall', growStatus(pages.get('/_runtime')));
pages.set('/svc-tall-readonly', pages.get('/svc-tall').replace(/<table id='buttons'>[\s\S]*?<\/table>/, ''));
pages.set('/svc-tall-noform', pages.get('/svc-tall').replace(/<table id='buttons'>[\s\S]*?<\/table>/, `<table id='buttons'><tr><td>No actions are available.</td></tr></table>`));
pages.set('/svc-tall-nostatus', pages.get('/svc-tall').replace(/<table id='status-table'>[\s\S]*?<\/table>/, '<div style="height:2000px">spacer</div>'));
pages.set('/svc-tall-nested', pages.get('/svc-tall-nostatus').replace("<table id='buttons'>", `<div id="buttons-wrap"><table id='buttons'>`).replace('</tr></table></center>', '</tr></table></div></center>'));
// Pill pages carrying all six colour classes in a plain row and a striped row (the stock fixtures lack some classes).
const sixSpans = ['green', 'red', 'yellow', 'orange', 'blue', 'gray'].map(n => '<span class="' + n + '-text">' + n + '</span>').join(' ');
pages.set('/pills-all', pages.get('/').replace(/(<table id='header-row'>[\s\S]*?)(<\/table>)/, (all, head, end) => head +
  '<tr><td><a href="pill-plain">pill-plain</a></td><td>' + sixSpans + '</td><td class="right">-</td></tr>' +
  '<tr class="stripe"><td><a href="pill-stripe">pill-stripe</a></td><td>' + sixSpans + '</td><td class="right">-</td></tr>' + end));
pages.set('/svc-pills', pages.get('/sample-worker').replace(/(<table id='status-table'>[\s\S]*?)(<\/table>)/, (all, head, end) => head +
  '<tr><td>Plain pills</td><td>' + sixSpans + '</td></tr><tr class="stripe"><td>Striped pills</td><td>' + sixSpans + '</td></tr>' + end));
// Status variants. The overview fixture has System OK, Process one red and one blue, Program OK.
const redSpan = "<span class='red-text'>Resource limit matched</span>";
const blueSpan = "<span class='blue-text'>Initializing</span>";
const okSpan = "<span class='green-text'>OK</span>";
const variant = (path, subs) => pages.set(path, subs.reduce((html, [from, to]) => {
  assert.ok(html.includes(from), 'variant ' + path + ' needs ' + from);
  return html.replace(from, to);
}, pages.get(path.startsWith('/svc') ? '/sample-worker' : path.startsWith('/runtime') ? '/_runtime' : '/')));
variant('/all-ok', [[redSpan, okSpan], [blueSpan, okSpan], ["class='right red-text'", "class='right'"]]);
variant('/mixed', [[redSpan, '<span class="orange-text">Changed</span>'], [blueSpan, '<span class="gray-text">Not monitored</span>']]);
variant('/many', [[redSpan, redSpan + ' | <span class="orange-text">Changed</span>'], [blueSpan, '<span class="yellow-text">Changed</span>'],
  ["<td class='left'><span class='green-text'>OK</span></td><td class='left short'>check passed", "<td class='left'><span class='orange-text'>Changed</span></td><td class='left short'>check passed"]]);
variant('/svc-ok', [["<span class='orange-text'>Changed</span> | <span class='red-text'>Resource limit matched</span>", okSpan]]);
variant('/svc-red', [["<span class='orange-text'>Changed</span> | ", '']]);
variant('/svc-orange', [[" | <span class='red-text'>Resource limit matched</span>", '']]);
variant('/svc-yellow', [["<span class='orange-text'>Changed</span> | " + redSpan, "<span class='yellow-text'>Changed</span>"]]);
variant('/other', [[blueSpan, '<span>Waiting</span>']]);
// narrow-tables: wide variants. Extra unbreakable columns on the Process and Program tables (the first, System, still fits), and a fixed-width
// block in a service row (the dark theme lets text wrap anywhere, so only a box with a width forces a wide cell in both themes). The
// Process table also gets a green OK row, so problems-only has a row to hide inside a table it keeps.
const extraCells = (row, n = 6) => Array.from({ length: n }, (v, i) => row.includes('<th') ? '<th class="left">Extra ' + (i + 1) + '</th>' :
  '<td style="white-space:nowrap">unbreakable-value-' + (i + 1) + '-unbreakable-value</td>').join('');
let tableNo = 0;
pages.set('/wide-overview', pages.get('/').replace(/<table id='header-row'>[\s\S]*?<\/table>/g, table => {
  if (tableNo++ === 0) return table; // System fits.
  const wide = table.replace(/(<tr[^>]*>)([\s\S]*?)<\/tr>/g, (all, open, body) => open + body + extraCells(body) + '</tr>');
  return tableNo === 2 ? wide.replace('</table>', '<tr><td><a href="sample-ok">sample-ok</a></td><td><span class="green-text">OK</span></td><td class="right">-</td>' + extraCells('<td') + '</tr></table>') : wide;
}));
pages.set('/wide-svc', pages.get('/sample-worker').replace(/(<table id='status-table'>[\s\S]*?)(<\/table>)/, (all, head, end) => head +
  '<tr><td>Wide value</td><td><div style="width:900px">a box that is wider than the window</div></td></tr>' + end));
pages.set('/wide-svc-tall', growStatus(pages.get('/wide-svc')));
// sticky-bar: tall variants (60 extra rows on the service page; 40 on every overview table; a 90-row log box) and a service page whose
// native top bar has no background of its own, so the feature's opaque bar colour is what the test sees in light mode.
pages.set('/tall-overview', pages.get('/').replace(/<\/table>(?=<table id='header-row'>)|<\/table>(?=<\/center>)/g, m => Array.from({ length: 40 }, (v, i) => '<tr><td><a href="row-' + i + '">row-' + i + '</a></td><td>v</td><td>w</td></tr>').join('') + m));
pages.set('/tall-log', pages.get('/_viewlog').replace('rows=30', 'rows=90'));
pages.set('/tall-svc-clear', pages.get('/svc-tall').replace('#nav {background:#ddd;', '#nav {background:transparent;'));
let kept = 0;
pages.set('/one', pages.get('/').replace(/<table id='header-row'>[\s\S]*?<\/table>/g, table => kept++ ? '' : table)); // System table only.
// Log pages. Monit puts the first 1,048,576 bytes of the file in the text area; the generated ones carry exact byte counts.
const logLines = bytes => { // ASCII lines of 64 bytes, cut to exactly `bytes`.
  let text = '';
  for (let i = 0; text.length < bytes; i++) text += String(i).padStart(6, '0') + ' ' + 'x'.repeat(56) + '\n';
  return text.slice(0, bytes);
};
const logPage = text => pages.get('/_viewlog').replace(/(<textarea[^>]*>)[\s\S]*?(<\/textarea>)/, (all, open, close) => open + text + close);
pages.set('/log-400', logPage(Array.from({ length: 400 }, (v, i) => 'log line ' + (i + 1)).join('\n')));
pages.set('/log-1m', logPage(logLines(1048576)));
pages.set('/log-edge', logPage(logLines(1040000)));
pages.set('/log-below', logPage(logLines(1039999)));
pages.set('/log-utf8', logPage('\u00e9'.repeat(520000))); // 520,000 characters but 1,040,000 bytes.
pages.set('/log-utf8-below', logPage('\u00e9'.repeat(519999) + 'x')); // 1,039,999 bytes.
pages.set('/log-off', pages.get('/_viewlog').replace(/<form>[\s\S]*?<\/form>/, '<p>Logging is switched off, so there is nothing to show.</p>'));
variant('/pending', [["<span class='green-text'>OK</span></td><td class='left short'>check passed", "<span class='green-text'>OK</span> - restart pending</td><td class='left short'>check passed"]]);
pages.set('/other-only', pages.get('/one').replace(okSpan, '<span>Waiting</span>')); // A table whose only status has no colour class.
variant('/runtime-empty', [["<a href='_runtime'>Runtime</a>", "<a href='_runtime'></a>"]]);
// confirm-actions variants: read-only users get no #buttons table; a stop form outside #buttons; a lookalike with a #buttons stop form.
const stopForm = '<form method="POST" action="sample-worker"><input type="hidden" name="securitytoken" value="fixture-only"><input type="hidden" name="action" value="stop"><input type="submit" value="Stop outside"></form>';
pages.set('/svc-readonly', pages.get('/sample-worker').replace(/<table id='buttons'>[\s\S]*?<\/table>/, ''));
pages.set('/runtime-readonly', pages.get('/_runtime').replace(/<table id='buttons'>[\s\S]*?<\/table>/, ''));
pages.set('/svc-outside', pages.get('/sample-worker').replace("<table id='buttons'>", stopForm + "<table id='buttons'>"));
// Reverse-proxy sub-path.
pages.set('/monit/', pages.get('/'));
pages.set('/monit/_about', pages.get('/_about'));
// Lookalikes that must stay untouched.
pages.set('/lookalike-nav', '<html><head><title>Docs</title></head><body><div id="main"><table id="nav"><tr><td><p class="right"><a href="_about">About us</a></p></td></tr></table></div></body></html>');
pages.set('/lookalike-about', pages.get('/_about'));
pages.set('/lookalike-refresh', pages.get('/lookalike-nav').replace('<head>', '<head>' + refreshTag));
pages.set('/lookalike-buttons', pages.get('/lookalike-nav').replace('</table>', '</table><table id="buttons"><tr><td>' + stopForm.replace('"sample-worker"', '"/sample-worker"') + '</td></tr></table>'));
pages.set('/other/_about', pages.get('/_about').replace('monit 6.1.0', 'nginx 1.0'));
pages.set('/lookalike-error', pages.get('/missing').replace('>monit 6.1.0</font>', '>nginx 1.0</font>'));
const profile = await mkdtemp(join(tmpdir(), 'mt-chrome-'));
const chrome = spawn(process.env.CHROME_PATH || 'google-chrome', [
  '--headless', '--disable-background-networking', '--disable-component-update',
  '--no-first-run', '--disable-default-apps', '--remote-debugging-pipe',
  '--proxy-server=127.0.0.1:9', '--proxy-bypass-list=<-loopback>',
  '--host-resolver-rules=MAP * ~NOTFOUND', '--user-data-dir=' + profile, 'about:blank',
], { stdio: ['ignore', 'ignore', 'inherit', 'pipe', 'pipe'] });
const exited = once(chrome, 'close');
const pending = new Map();
let nextId = 0;
let sessionId;
let buffer = '';
const requests = [];
const posts = []; // Every POST that reached the server: { path, body }.
const dialogs = []; // Every JavaScript dialog the page opened: { type, message }.
let dialogAnswer = false; // What the next dialog is answered with.
const postedPage = '<!doctype html><title>posted</title><p>posted</p>'; // The harmless answer to a POST.
const expectedDocuments = [];
const failures = [];
const otherOrigins = ['http://192.0.2.10:2812', 'https://dashboard.example.test'];
const allowedOrigins = new Set([origin, settingsOrigin, failOrigin, ...otherOrigins]);
function command(method, params = {}, session = sessionId) {
  const id = ++nextId;
  return new Promise((resolve, reject) => {
    // Preserve the requesting test's stack across the asynchronous DevTools pipe.
    const error = new Error(); error.name = method;
    pending.set(id, { resolve, reject, error });
    chrome.stdio[3].write(JSON.stringify({ id, sessionId: session, method, params }) + '\0');
  });
}
const letGo = async () => { // Lets the held images through, so the page can finish loading.
  for (const requestId of heldImages.splice(0)) await command('Fetch.fulfillRequest', { requestId, responseCode: 200,
    responseHeaders: [{ name: 'Content-Type', value: 'image/gif' }], body: tinyGif });
};
async function respond(event) {
  const { requestId, request, resourceType } = event;
  const url = new URL(request.url);
  if (url.pathname === '/pr-hold.gif' && resourceType === 'Image' && request.method === 'GET' && allowedOrigins.has(url.origin)) {
    heldImages.push(requestId); // Answered later, by letGo().
    return;
  }
  if (pausePaths.has(url.pathname) && resourceType === 'Document' && allowedOrigins.has(url.origin) && ['GET', 'POST'].includes(request.method)) {
    pauseRequests.push({ method: request.method, path: url.pathname, url: request.url, body: request.postData });
    return command('Fetch.fulfillRequest', { requestId, responseCode: 200,
      responseHeaders: [{ name: 'Content-Type', value: 'text/html; charset=utf-8' }], body: Buffer.from(pages.get(url.pathname)).toString('base64') });
  }
  const icon = url.pathname.endsWith('/favicon.ico') && resourceType === 'Other'; // Monit's <link rel='shortcut icon' href='favicon.ico'>, relative to the page (also under /monit/).
  const document = pages.has(url.pathname) && resourceType === 'Document';
  const post = request.method === 'POST' && document; // A form submission to a fixture address.
  if (!allowedOrigins.has(url.origin) || !(post || (request.method === 'GET' && (icon || document)))) {
    failures.push('Unexpected fixture request: ' + request.method + ' ' + request.url);
    return command('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' });
  }
  if (post) {
    posts.push({ path: url.pathname, body: request.postData });
    return command('Fetch.fulfillRequest', { requestId, responseCode: 200,
      responseHeaders: [{ name: 'Content-Type', value: 'text/html; charset=utf-8' }], body: Buffer.from(postedPage).toString('base64') });
  }
  if (document && guarded.has(url.pathname) && permit !== url.pathname)
    return command('Fetch.fulfillRequest', { requestId, responseCode: 204, responseHeaders: [] });
  if (document) { requests.push(request.url); permit = null; }
  const type = { '/plain': 'text/plain', '/xml': 'text/xml' }[url.pathname] || 'text/html';
  await command('Fetch.fulfillRequest', {
    requestId, responseCode: icon ? 204 : ({ '/missing': 403, '/bad': 400 }[url.pathname] || 200),
    responseHeaders: [{ name: 'Content-Type', value: type + '; charset=utf-8' }],
    body: Buffer.from(icon ? '' : pages.get(url.pathname)).toString('base64'),
  }).catch(error => {
    // Monit's pages ask for their favicon after loading; a test that leaves the page at once cancels that request before it is answered. That is not a failure.
    if (!(icon && error.message === 'Invalid InterceptionId.')) throw error;
  });
}
chrome.stdio[4].setEncoding('utf8');
chrome.stdio[4].on('data', chunk => {
  buffer += chunk;
  let end;
  while ((end = buffer.indexOf('\0')) >= 0) {
    const message = JSON.parse(buffer.slice(0, end));
    buffer = buffer.slice(end + 1);
    const call = pending.get(message.id);
    if (call) {
      pending.delete(message.id);
      if (message.error) {
        call.error.message = message.error.message;
        call.reject(call.error);
      } else call.resolve(message.result);
    } else if (message.method === 'Fetch.requestPaused') {
      respond(message.params).catch(error => failures.push(error.message));
    } else if (message.method === 'Page.javascriptDialogOpening') {
      dialogs.push({ type: message.params.type, message: message.params.message });
      command('Page.handleJavaScriptDialog', { accept: dialogAnswer }).catch(error => failures.push(error.message));
    } else if (message.method === 'Runtime.exceptionThrown') {
      failures.push(message.params.exceptionDetails.exception?.description || 'Browser exception');
    }
  }
});
function rejectPending(error) {
  for (const call of pending.values()) call.reject(error);
  pending.clear();
}
chrome.stdio[3].on('error', rejectPending);
chrome.stdio[4].on('error', rejectPending);
chrome.on('close', () => rejectPending(Error('Chrome closed')));
async function evaluate(expression) {
  const result = await command('Runtime.evaluate', { expression, returnByValue: true });
  if (result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description);
  return result.result.value;
}
// A document can disappear between a navigation and a read-only readiness check.
// Retry only that transient DevTools error within the caller's existing timeout.
async function pollDocument(expression) {
  try {
    return await evaluate(expression);
  } catch (error) {
    if (error.name === 'Runtime.evaluate' && error.message === 'Inspected target navigated or closed') return false;
    throw error;
  }
}
async function until(expression) {
  for (let attempt = 0; attempt < 150; attempt++) {
    if (await pollDocument(expression)) return;
    await delay(30);
  }
  throw Error('Timed out waiting for ' + expression);
}
async function visit(path, site = origin) {
  const url = site + path;
  expectedDocuments.push(url);
  if (guarded.has(path)) permit = path;
  await evaluate('window.fixtureReady = false'); // A visit to the address already showing must wait for its own load.
  await command('Page.navigate', { url });
  await until('location.href === ' + JSON.stringify(url) + ' && window.fixtureReady');
}
async function key(name, code, virtualKey) {
  const text = { Enter: '\r', Space: ' ' }[code];
  for (const type of [text ? 'keyDown' : 'rawKeyDown', 'keyUp']) {
    await command('Input.dispatchKeyEvent', { type, key: name, code,
      windowsVirtualKeyCode: virtualKey, text: type === 'keyDown' ? text : undefined });
  }
}
// Expected tab titles of the seven layouts: the overview counts services that are not OK, service, runtime and log pages
// show their breadcrumb (the service also says "(not OK)"), About and the error pages keep Monit's own title.
const pageTitles = {
  '/': '(1 not OK) Monit: fixture-node', '/sample-worker': '(not OK) sample-worker \u00b7 Monit: fixture-node',
  '/_runtime': 'Runtime \u00b7 Monit: fixture-node', '/_viewlog': 'View log \u00b7 Monit: fixture-node',
  '/_about': 'about monit', '/missing': '403 Forbidden', '/bad': 'Bad Request',
};
// The summary line exists on the overview only.
const summaryText = '4 services: 2 OK, 1 failing, 1 initializing \u2014 sample-worker';
const pressed = button + '.getAttribute("aria-pressed")';
const style = (selector, property) => evaluate('getComputedStyle(document.querySelector(' +
  JSON.stringify(selector) + '))[' + JSON.stringify(property) + ']');
function nativeSnapshot() {
  const selectors = 'form, meta[http-equiv], textarea, a';
  return Array.from(document.querySelectorAll(selectors)).filter(el => !el.closest('[data-monit-toolkit]')).map(el => el.outerHTML).join('\n');
}
const tweakAttr = 'data-monit-toolkit-tweaks';
// Every feature id in FEATURES order, and the two that are off by default. Every default-feature expectation below is built from these.
const featureIds = ['hide-promo', 'align-columns', 'status-pills', 'content-width', 'compact-rows', 'tab-status', 'status-summary', 'copy-summary', 'log-tail', 'confirm-actions', 'problems-only', 'row-highlight', 'pills-light', 'jump-to-actions', 'narrow-tables', 'sticky-bar', 'wall-mode', 'refresh-countdown', 'refresh-overdue', 'pause-refresh', 'relative-times', 'service-filter', 'keyboard-shortcuts'];
const offByDefault = ['copy-summary', 'compact-rows', 'problems-only', 'sticky-bar', 'wall-mode', 'refresh-countdown', 'refresh-overdue', 'pause-refresh', 'service-filter', 'keyboard-shortcuts'];
const tweaksOf = ids => featureIds.filter(id => ids.includes(id)).join(' '); // Feature order, not switch order.
const defaultIds = featureIds.filter(id => !offByDefault.includes(id));
const defaultTweaks = tweaksOf(defaultIds);
const compactTweaks = tweaksOf([...defaultIds, 'compact-rows']);
const problemsTweaks = tweaksOf([...defaultIds, 'problems-only']);
const tweaksWithout = (...ids) => defaultTweaks.split(' ').filter(id => !ids.includes(id)).join(' ');
// What the early phase had done by the time <body> appeared.
const none = { theme: null, tweaks: null, style: false };
const applied = theme => ({ theme, tweaks: defaultTweaks, style: true });
const earlyState = () => evaluate('window.earlyState');
const bare = () => evaluate('document.documentElement.attributes.length === 0 && ' +
  'document.getElementById("monit-toolkit-style") === null && ' +
  'document.querySelector("#monit-toolkit-toggle, #monit-toolkit-settings, #monit-toolkit-panel") === null');
const opener = 'document.querySelector("#monit-toolkit-settings")';
const panel = 'document.querySelector("#monit-toolkit-panel")';
const box = setting => 'document.querySelector("#monit-toolkit-panel input[data-setting=\\"' + setting + '\\"]")';
const promo = '#nav td:nth-child(2)';
const stored = name => evaluate('localStorage.getItem(' + JSON.stringify(name) + ')');
const storedSettings = async () => JSON.parse(await stored(settingsKey));
// A real mouse click (move, press, release) at the middle of the element.
async function click(selector) {
  const { x, y } = await evaluate(`(() => {
    const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  })()`);
  for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased'])
    await command('Input.dispatchMouseEvent', { type, x, y, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: 1 });
}
const panelOpen = () => evaluate(opener + '.getAttribute("aria-expanded") === "true" && !' + panel + '.hidden && ' +
  'getComputedStyle(' + panel + ').display !== "none"');
const panelClosed = () => evaluate(opener + '.getAttribute("aria-expanded") === "false" && ' + panel + '.hidden');
const focused = element => evaluate('document.activeElement === ' + element);
// Layout tweaks must hold in whichever theme is showing.
async function tweakChecks(label) {
  assert.equal(await style('#nav td:nth-child(2)', 'visibility'), 'hidden', label + ' promo');
  assert.equal(await style('#nav td:first-child', 'visibility'), 'visible', label + ' home');
  assert.equal(await style('#nav td:last-child', 'visibility'), 'visible', label + ' version cell');
  assert.equal(await evaluate('document.querySelector("#nav td:last-child").contains(' + button + ')'), true, label);
  assert.equal(await style('#monit-toolkit-toggle', 'visibility'), 'visible', label + ' toggle');
  await until('innerWidth > 375');
  const lefts = await evaluate('Array.from(document.querySelectorAll("#header-row tr:first-child > th:nth-child(2)"), th => th.getBoundingClientRect().left)');
  assert.equal(lefts.length, 3, label);
  assert.ok(Math.max(...lefts) - Math.min(...lefts) <= 1, label + ' Status columns aligned: ' + lefts);
  await command('Emulation.setDeviceMetricsOverride', { width: 375, height: 800, deviceScaleFactor: 1, mobile: false });
  await until('innerWidth === 375');
  assert.deepEqual(await evaluate('Array.from(document.querySelectorAll("#header-row tr:first-child > th:first-child"), th => getComputedStyle(th).minWidth)'), ['0px', '0px', '0px'], label + ' narrow');
  await command('Emulation.clearDeviceMetricsOverride');
  await until('innerWidth !== 375'); // Let the viewport settle before the next measurement.
}
// The top bar. In light mode the toggle used to make Monit's bar twice as tall (78px against 39px at 1280px), because the paragraph around
// it keeps its default margins and the button added its own. Measured here, in light and dark, at 1280px and 375px: the bar with our
// button against Monit's own bar on the same page (our style sheet taken out and the button hidden for one synchronous measurement);
// the button and its focus ring inside the bar; a real click on the button's middle reaching it; and, in dark, the height 0.3.26 had.
// darkBarHeights: the dark bar's height in 0.3.26 (it must not change) for each page kind and width.
const darkBarHeights = { overview: { 1280: 51.796875, 375: 71.5 }, service: { 1280: 51.796875, 375: 91 } };
async function barChecks(label, theme, kind) {
  for (const width of [1280, 375]) {
    const at = label + ' ' + width + 'px';
    await command('Emulation.setDeviceMetricsOverride', { width, height: 800, deviceScaleFactor: 1, mobile: false });
    await until('innerWidth === ' + width);
    await evaluate('window.scrollTo(0, 0)');
    assert.equal(await evaluate('document.documentElement.getAttribute("data-monit-toolkit-theme")'), theme, at);
    await evaluate('document.querySelector("#nav a").focus()');
    for (let i = 0; i < 10 && !(await evaluate('document.activeElement === ' + button)); i++) await key('Tab', 'Tab', 9);
    assert.equal(await evaluate('document.activeElement === ' + button), true, at + ' the button takes focus from the keyboard');
    const m = await evaluate(`(() => {
      const nav = document.querySelector('#main table#nav'), toggle = document.querySelector('#monit-toolkit-toggle');
      const rect = el => { const r = el.getBoundingClientRect(); return { top: r.top, left: r.left, bottom: r.bottom, right: r.right, height: r.height }; };
      const ours = nav.getBoundingClientRect().height;
      const sheet = document.getElementById('monit-toolkit-style'), parent = sheet.parentNode, next = sheet.nextSibling;
      sheet.remove(); toggle.style.display = 'none';
      const own = nav.getBoundingClientRect().height; // Monit's own bar: no style of ours, no button.
      toggle.style.display = ''; parent.insertBefore(sheet, next);
      const s = getComputedStyle(toggle), box = rect(toggle), centre = document.elementFromPoint(box.left + (box.right - box.left) / 2, box.top + box.height / 2);
      return { ours, own, nav: rect(nav), box, centre: centre === toggle, ring: parseFloat(s.outlineWidth) + parseFloat(s.outlineOffset), outline: s.outlineStyle,
        wide: document.documentElement.scrollWidth - document.documentElement.clientWidth };
    })()`);
    assert.ok(m.own > 30 && m.own < 45, at + ' Monit\'s own bar is about 39px: ' + m.own);
    if (theme === 'dark') assert.ok(Math.abs(m.ours - darkBarHeights[kind][width]) < 0.5, at + ' the dark bar is as tall as in 0.3.26 (' + darkBarHeights[kind][width] + '): ' + m.ours);
    else if (width === 1280) assert.ok(m.ours <= m.own + 4, at + ' the light bar with the button (' + m.ours + ') is at most 4px taller than Monit\'s own (' + m.own + ')');
    // The button is wholly inside the bar, and so is its focus ring (an outline outside the bar would be cut off by the top of the page or drawn over the banner).
    // The bar's own 1px bottom border is not counted as room.
    assert.ok(m.box.top >= m.nav.top && m.box.bottom <= m.nav.bottom - 1 && m.box.left >= m.nav.left && m.box.right <= m.nav.right, at + ' the button is inside the bar: ' + JSON.stringify([m.box, m.nav]));
    assert.equal(m.outline, 'solid', at);
    assert.ok(m.box.top - m.ring >= Math.max(m.nav.top, 0) && m.box.bottom + m.ring <= m.nav.bottom - 1, at + ' the focus ring is inside the bar: ring ' + m.ring + ' ' + JSON.stringify([m.box, m.nav]));
    assert.ok(m.box.left >= 0 && m.box.right <= width, at + ' the button is inside the window');
    assert.equal(m.centre, true, at + ' the button is what is under its middle');
    const before = await evaluate(pressed);
    await click('#monit-toolkit-toggle');
    assert.notEqual(await evaluate(pressed), before, at + ' a real click on the button switches the theme');
    await click('#monit-toolkit-toggle');
    assert.equal(await evaluate(pressed), before, at);
  }
  await command('Emulation.clearDeviceMetricsOverride');
  await until('innerWidth !== 375 && innerWidth !== 1280');
}
// Status pills. Only the status spans are pills; colour classes on a cell itself are values and stay plain.
const statusSpans = ':is(#header-row, #status-table) td > span:not([data-monit-toolkit])'; // Monit's own status spans; the age spans of relative-times are ours and are not pills.
const plainValues = 'td.right.red-text, td.red-text, td.gray-text, td.red-text pre';
const statusColours = {
  dark: { green: 'rgb(119, 223, 155)', red: 'rgb(255, 148, 148)', yellow: 'rgb(244, 214, 117)', orange: 'rgb(255, 183, 126)', blue: 'rgb(145, 197, 255)', gray: 'rgb(174, 186, 201)' },
  light: { green: 'rgb(0, 255, 0)', red: 'rgb(255, 0, 0)', yellow: 'rgb(255, 255, 0)', orange: 'rgb(255, 136, 0)', blue: 'rgb(0, 0, 255)', gray: 'rgb(153, 153, 153)' },
};
// With pills-light on (the default), light-mode status text is these darker colours; statusColours.light is Monit's own.
const readableLight = { green: 'rgb(7, 92, 32)', red: 'rgb(168, 0, 20)', yellow: 'rgb(102, 84, 0)', orange: 'rgb(147, 55, 0)', blue: 'rgb(23, 51, 196)', gray: 'rgb(80, 80, 80)' };
const alphaOf = colour => {
  const m = colour.match(/\/\s*([\d.]+)\)$/) || colour.match(/^rgba\(.*,\s*([\d.]+)\)$/);
  return m ? Number(m[1]) : 1;
};
const look = selector => evaluate('Array.from(document.querySelectorAll(' + JSON.stringify(selector) + '), el => { const s = getComputedStyle(el); return { cls: el.className, text: el.textContent.trim().slice(0, 20), color: s.color, radius: s.borderTopLeftRadius, bg: s.backgroundColor, border: s.borderTopWidth, display: s.display, padding: s.padding, margin: s.margin, lineHeight: s.lineHeight }; })');
const rowHeights = () => evaluate('Array.from(document.querySelectorAll("#header-row tr, #status-table tr"), r => r.getBoundingClientRect().height)');
// Flip a feature through its panel checkbox (the panel itself can stay closed).
async function setFeature(id, on) {
  if ((await evaluate(box(id) + '.checked')) !== on) await evaluate(box(id) + '.click()');
  assert.equal(await evaluate(box(id) + '.checked'), on);
}
// spanCount: how many status spans the fixture page has; valueCount: how many plain colour-class values.
async function pillChecks(label, theme, spanCount, valueCount) {
  const colours = statusColours[theme]; // Monit's own colours for this theme: what the spans show with the pills off.
  const shown = theme === 'light' ? readableLight : colours; // What they show with the pills on (pills-light is on by default).
  const on = await look(statusSpans);
  assert.equal(on.length, spanCount, label + ' status spans');
  for (const span of on) {
    const name = span.cls.replace('-text', '');
    assert.equal(span.color, shown[name], label + ' ' + span.text + ' keeps its text colour');
    assert.equal(span.display, 'inline-block', label + ' ' + span.text);
    assert.notEqual(span.radius, '0px', label + ' ' + span.text + ' rounded');
    assert.ok(alphaOf(span.bg) > 0, label + ' ' + span.text + ' has a fill: ' + span.bg);
    assert.equal(span.border, '1px', label + ' ' + span.text + ' border');
  }
  const valuesOn = await look(plainValues);
  assert.equal(valuesOn.length, valueCount, label + ' plain colour values');
  for (const value of valuesOn) {
    assert.equal(value.radius, '0px', label + ' ' + value.cls + ' is not a pill');
    assert.equal(value.display === 'inline-block', false, label + ' ' + value.cls);
    if (value.cls) assert.equal(alphaOf(value.bg), 0, label + ' ' + value.cls + ' background stays transparent: ' + value.bg);
  }
  const heightsOn = await rowHeights();
  // All six colour classes become pills when they sit in a status cell (the fixtures only carry some of them).
  await evaluate(`(() => {
    const row = document.querySelector('#header-row tr, #status-table tr').parentNode.appendChild(document.createElement('tr'));
    row.id = 'mt-probe';
    row.append(document.createElement('td'));
    row.firstChild.innerHTML = ${JSON.stringify(Object.keys(colours).map(n => '<span class="' + n + '-text">' + n + '</span>').join(' '))};
  })()`);
  const probed = await look('#mt-probe td > span');
  assert.equal(probed.length, 6, label);
  for (const span of probed) {
    assert.equal(span.color, shown[span.cls.replace('-text', '')], label + ' probe ' + span.cls);
    assert.equal(span.display + (span.radius !== '0px') + (alphaOf(span.bg) > 0), 'inline-blocktruetrue', label + ' probe ' + span.cls);
  }
  await evaluate('document.querySelector("#mt-probe").remove()');
  // Off: the pill styling goes at once, text colour and row height are unchanged, plain values are untouched.
  await setFeature('status-pills', false);
  const off = await look(statusSpans);
  assert.equal(off.length, spanCount, label);
  off.forEach((span, i) => {
    assert.equal(span.color, colours[span.cls.replace('-text', '')], label + ' colour with the feature off is Monit\'s own');
    assert.equal(span.radius, '0px', label + ' ' + span.text + ' pill gone');
    assert.equal(alphaOf(span.bg), 0, label + ' ' + span.text + ' fill gone');
    assert.equal(span.display, 'inline', label + ' ' + span.text);
  });
  assert.deepEqual(await look(plainValues), valuesOn, label + ' plain values do not change with the feature');
  const heightsOff = await rowHeights();
  assert.equal(heightsOff.length, heightsOn.length, label);
  heightsOn.forEach((h, i) => assert.ok(Math.abs(h - heightsOff[i]) <= 1, label + ' row ' + i + ' height with pills ' + h + ', without ' + heightsOff[i]));
  await setFeature('status-pills', true);
  assert.equal((await look(statusSpans))[0].display, 'inline-block', label + ' back on');
  await evaluate('localStorage.removeItem(' + JSON.stringify(settingsKey) + ')'); // Leave this origin's storage as found.
}
// Content width. At 1920px the tables stop at --mt-content-width and stay centred; at 1000px the cap changes nothing.
async function widthChecks(label, columns) {
  const tables = '#header-row, #status-table';
  const measure = () => evaluate(`(() => {
    const view = document.documentElement.clientWidth;
    const box = el => { const r = el.getBoundingClientRect(); return { width: r.width, left: r.left, right: view - r.right }; };
    return {
      view, main: document.querySelector('#main').clientWidth,
      tables: Array.from(document.querySelectorAll(${JSON.stringify(tables)}), box),
      nav: box(document.querySelector('#nav')), footer: box(document.querySelector('#footer')),
      lefts: Array.from(document.querySelectorAll('#header-row tr:first-child > th:nth-child(2)'), th => th.getBoundingClientRect().left),
    };
  })()`);
  const size = async width => {
    await command('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: false });
    await until('innerWidth === ' + width);
  };
  await size(1920);
  // Take <center> out of the picture so the cap's own auto margins have to do the centring.
  await evaluate('document.querySelectorAll("center").forEach(c => { c.style.textAlign = "left"; })');
  const wide = await measure();
  await evaluate('document.querySelectorAll("center").forEach(c => { c.style.textAlign = ""; })');
  assert.equal(wide.tables.length, columns, label);
  for (const t of wide.tables) {
    assert.ok(t.width <= 1400.5 && t.width >= 1399, label + ' table is capped at 1400px: ' + t.width);
    assert.ok(Math.abs(t.left - t.right) <= 1, label + ' table is centred: ' + t.left + ' / ' + t.right);
  }
  assert.ok(wide.nav.width > 1800 && wide.footer.width > 1800, label + ' top bar and footer keep the full width');
  assert.ok(wide.lefts.length === 0 || (Math.max(...wide.lefts) - Math.min(...wide.lefts) <= 1), label + ' Status columns aligned at 1920px: ' + wide.lefts);
  await setFeature('content-width', false);
  const free = await measure();
  for (const t of free.tables) assert.ok(Math.abs(t.width - free.main * 0.95) <= 1, label + ' off: native 95% width: ' + t.width + ' of ' + free.main);
  assert.ok(free.nav.width > 1800 && free.footer.width > 1800, label);
  await setFeature('content-width', true);
  await size(1000);
  const on = await measure();
  await setFeature('content-width', false);
  const off = await measure();
  assert.deepEqual(on.tables.map(t => [t.width, t.left]), off.tables.map(t => [t.width, t.left]), label + ' 1000px is the same with the cap on and off');
  assert.ok(on.tables.every(t => t.width < 1000), label);
  await setFeature('content-width', true);
  await command('Emulation.clearDeviceMetricsOverride');
  await until('innerWidth !== 1000');
  await evaluate('localStorage.removeItem(' + JSON.stringify(settingsKey) + ')');
}
// Compact rows: off by default; only vertical spacing changes, header cells and the banner are trimmed (not flattened),
// and pills are not clipped. The status-table rule is dark-only: in light mode its rows are no taller with the feature on.
async function compactChecks(label, theme, overview) {
  const pads = selector => evaluate('Array.from(document.querySelectorAll(' + JSON.stringify(selector) + '), el => { const s = getComputedStyle(el); return [s.paddingTop, s.paddingBottom, s.paddingLeft, s.paddingRight]; })');
  // [selector, top, bottom] when the feature is on.
  const groups = overview
    ? [['#header-row td', '2px', '2px'], ['#header-row th', '14px', '4px']]
    : theme === 'dark' ? [['#status-table :is(th, td)', '3px', '3px']] : [];
  const bodyRow = overview ? '#header-row tr:has(a[href="sample-worker"])' : '#status-table tr:has(pre)';
  const height = () => evaluate('document.querySelector(' + JSON.stringify(bodyRow) + ').getBoundingClientRect().height');
  // Banner spacing, the gap between stacked tables (previous table's bottom to the next header's text) and page height.
  const shell = () => evaluate(`(() => {
    const css = (selector, property) => getComputedStyle(document.querySelector(selector))[property];
    const tables = Array.from(document.querySelectorAll('#header-row'));
    return {
      bannerMargin: css('#header', 'marginBottom'), h1Top: css('#header h1', 'paddingTop'), h1Bottom: css('#header h1', 'paddingBottom'),
      gaps: tables.slice(1).map((table, i) => {
        const th = table.querySelector('th');
        return th.getBoundingClientRect().top + parseFloat(getComputedStyle(th).paddingTop) - tables[i].getBoundingClientRect().bottom;
      }),
      page: document.documentElement.scrollHeight,
    };
  })()`);
  assert.equal(await evaluate(box('compact-rows') + '.checked'), false, label + ' off by default');
  assert.equal(await evaluate('document.documentElement.getAttribute(' + JSON.stringify(tweakAttr) + ').includes("compact-rows")'), false, label);
  const before = [];
  for (const [selector] of groups) before.push(await pads(selector));
  const heightBefore = await height();
  const shellBefore = overview ? await shell() : null;
  const tableRows = () => evaluate('Array.from(document.querySelectorAll("#status-table tr"), r => r.getBoundingClientRect().height)');
  const tablePads = () => pads('#status-table :is(th, td)');
  const lightTableBefore = !overview && theme === 'light' ? { pads: await tablePads(), rows: await tableRows() } : null;
  if (overview) {
    // The fixture carries Monit's own 30px above each header row and around the banner: the real starting point.
    assert.deepEqual(before[1].map(p => p.slice(0, 2)), before[1].map(() => ['30px', '10px']), label + ' native header padding');
    assert.deepEqual([shellBefore.bannerMargin, shellBefore.h1Top, shellBefore.h1Bottom], ['30px', '30px', '10px'], label);
    assert.equal(shellBefore.gaps.length, 2, label);
    assert.ok(shellBefore.gaps.every(g => g >= 30), label + ' native gaps ' + shellBefore.gaps);
  }
  await setFeature('compact-rows', true);
  for (const [i, [selector, top, bottom]] of groups.entries()) {
    const after = await pads(selector);
    assert.equal(after.length, before[i].length, label + ' ' + selector);
    assert.ok(after.length >= 3, label + ' ' + selector);
    after.forEach((p, n) => {
      assert.deepEqual(p.slice(0, 2), [top, bottom], label + ' compact vertical padding of ' + selector + ', cell ' + n);
      assert.deepEqual(p.slice(2), before[i][n].slice(2), label + ' horizontal padding of ' + selector + ' is left alone, cell ' + n);
    });
  }
  if (overview) {
    const on = await shell();
    assert.deepEqual([on.bannerMargin, on.h1Top, on.h1Bottom], ['12px', '12px', '10px'], label + ' banner trimmed, bottom padding kept');
    on.gaps.forEach((g, i) => {
      assert.ok(g < shellBefore.gaps[i], label + ' gap ' + i + ' is smaller: ' + g + ' vs ' + shellBefore.gaps[i]);
      assert.ok(g >= 12, label + ' tables are not glued together, gap ' + i + ' is ' + g);
    });
    assert.ok(on.page < shellBefore.page, label + ' page is shorter: ' + on.page + ' vs ' + shellBefore.page);
  }
  // In light mode the fixtures' status-table padding is 1px, smaller than 3px: the rule is dark-only, so nothing changes there.
  if (overview || theme === 'dark') assert.ok(await height() < heightBefore, label + ' row is shorter: ' + await height() + ' vs ' + heightBefore);
  else {
    assert.deepEqual(await tablePads(), lightTableBefore.pads, label + ' status-table padding is untouched in light mode');
    const rowsOn = await tableRows();
    assert.equal(rowsOn.length, lightTableBefore.rows.length, label);
    rowsOn.forEach((h, i) => assert.ok(h <= lightTableBefore.rows[i] + .01, label + ' status-table row ' + i + ' is no taller with the feature on: ' + h + ' vs ' + lightTableBefore.rows[i]));
    assert.ok(await height() <= heightBefore, label + ' row is no taller');
  }
  // Pills (on by default) stay inside their cells.
  assert.equal(await evaluate(box('status-pills') + '.checked'), true, label);
  const spans = await evaluate('Array.from(document.querySelectorAll(' + JSON.stringify(statusSpans) + '), el => { const p = el.getBoundingClientRect(), c = el.closest("td").getBoundingClientRect(); return p.top >= c.top - .5 && p.bottom <= c.bottom + .5 && p.left >= c.left - .5 && p.right <= c.right + .5; })');
  assert.ok(spans.length >= 2 && spans.every(Boolean), label + ' pills lie inside their cells: ' + spans);
  await setFeature('compact-rows', false);
  for (const [i, [selector]] of groups.entries()) assert.deepEqual(await pads(selector), before[i], label + ' padding restored');
  assert.equal(await height(), heightBefore, label + ' height restored');
  if (overview) assert.deepEqual(await shell(), shellBefore, label + ' banner, gaps and page height restored');
  await evaluate('localStorage.removeItem(' + JSON.stringify(settingsKey) + ')');
}
// confirm-actions. The submit button of the form whose hidden action field has this value, in Monit's #buttons table.
const goes = action => '#buttons form:has(input[name="action"][value="' + action + '"]) input[type="submit"]';
async function waitFor(check, what) {
  for (let attempt = 0; attempt < 150; attempt++) {
    if (check()) return;
    await delay(30);
  }
  throw Error('Timed out waiting for ' + what);
}
// Presses a submit button with a real click. ask: the exact message of the one confirm dialog that must open, or null for no
// dialog. answer: what that dialog is told. sent: the body of the one POST that must reach the server (to: its path), or null
// when nothing may be sent and the page must stay where it is.
async function pressSubmit(label, selector, { ask, answer = false, sent, to }) {
  dialogAnswer = answer;
  dialogs.length = 0;
  posts.length = 0;
  await evaluate('window.stay = 1; document.querySelector(' + JSON.stringify(selector) + ').scrollIntoView({ block: "center", inline: "center" })');
  await click(selector);
  await waitFor(() => dialogs.length || posts.length, label + ': a dialog or a request');
  if (sent === null) await delay(300); // Long enough for a wrongly released submission to arrive.
  else {
    await waitFor(() => posts.length, label + ': the request');
    await until('document.title === "posted"');
    await delay(150);
  }
  assert.deepEqual(dialogs, ask === null ? [] : [{ type: 'confirm', message: ask }], label + ' dialog');
  assert.deepEqual(posts, sent === null ? [] : [{ path: to, body: sent }], label + ' requests');
  if (sent === null) assert.equal(await evaluate('window.stay === 1 && document.title !== "posted"'), true, label + ' stays on the page');
}
const bodyFor = action => 'securitytoken=fixture-only&action=' + action;
// Colour maths for contrast checks. channels() reads "rgb(r, g, b)" or "rgba(r, g, b, a)".
const channels = colour => colour.match(/[\d.]+/g).slice(0, 3).map(Number);
const lum = rgb => { const [r, g, b] = rgb.map(v => { v /= 255; return v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; }); return .2126 * r + .7152 * g + .0722 * b; };
const contrastOf = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + .05) / (y + .05); }; // Channel arrays.
const contrast = (a, b) => contrastOf(channels(a), channels(b)); // Colour strings.
// [r, g, b, alpha] of a computed colour: rgb(), rgba() or color(srgb r g b / a).
const rgba4 = colour => { const n = colour.match(/-?\d*\.?\d+(?:e-?\d+)?/g).map(Number); return colour.startsWith('color(') ? [n[0] * 255, n[1] * 255, n[2] * 255, n.length > 3 ? n[3] : 1] : [n[0], n[1], n[2], n.length > 3 ? n[3] : 1]; };
const hueOf = ([r, g, b]) => { const mx = Math.max(r, g, b), d = mx - Math.min(r, g, b); if (!d) return null; const h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4; return (h * 60 + 360) % 360; };
async function hover(selector) {
  const point = await evaluate(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); el.scrollIntoView({ block: 'center' });
    const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
  await command('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point });
}
const unhover = () => command('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 0, y: 0 });
// True when the page's #buttons forms are byte-for-byte what the fixture served.
const buttonForms = fixture => evaluate('Array.from(document.querySelectorAll("#buttons form"), f => f.outerHTML).join("\\n") === Array.from(new DOMParser().parseFromString(' +
  JSON.stringify(pages.get(fixture)) + ', "text/html").querySelectorAll("#buttons form"), f => f.outerHTML).join("\\n")');
const timer = setTimeout(() => chrome.kill(), 700000);
try {
  const { targetInfos } = await command('Target.getTargets');
  const targetId = targetInfos.find(t => t.type === 'page').targetId;
  ({ sessionId } = await command('Target.attachToTarget', { targetId, flatten: true }));
  await command('Page.enable');
  await command('Runtime.enable');
  await command('Emulation.setTimezoneOverride', { timezoneId: clockZone });
  await command('Fetch.enable', { patterns: [{ urlPattern: '*' }] });
  await command('Page.addScriptToEvaluateOnNewDocument', { source: `
    if (location.pathname === '/storage')
      Object.defineProperty(window, 'localStorage', { get() { throw Error('storage blocked'); } });
    if (location.pathname === '/nosession')
      Object.defineProperty(window, 'sessionStorage', { get() { throw Error('session storage blocked'); } });
    // Listeners fire in registration order: snapshot, then the script's ready phase, then fixtureReady.
    document.addEventListener('DOMContentLoaded', () => { window.nativeBefore = (${nativeSnapshot})(); window.titleBefore = document.title; window.logBefore = document.querySelector('textarea')?.value ?? null;
      window.rowsBefore = Array.from(document.querySelectorAll('#header-row tr'), tr => getComputedStyle(tr).display);
      window.navBefore = document.querySelector('#nav') ? getComputedStyle(document.querySelector('#nav')).position : null;
      window.barsBefore = ['#nav', '#footer'].map(sel => document.querySelector(sel) ? getComputedStyle(document.querySelector(sel)).display : null); });
    document.addEventListener('DOMContentLoaded', () => { // The date cells of the relative-times pages, as Monit served them.
      window.cellsBefore = Array.from(document.querySelectorAll('td[data-case]'), td => ({ id: td.dataset.case, first: td.firstChild, text: td.firstChild?.nodeValue ?? null,
        html: td.innerHTML, nodes: td.childNodes.length, textContent: td.textContent })); });
    // Counts the keydown listeners that are added to the document and not yet removed (wall-mode must leave none behind).
    window.keyListeners = 0;
    { const add = document.addEventListener.bind(document), remove = document.removeEventListener.bind(document);
      document.addEventListener = (type, ...rest) => { if (type === 'keydown') window.keyListeners++; return add(type, ...rest); };
      document.removeEventListener = (type, ...rest) => { if (type === 'keydown') window.keyListeners--; return remove(type, ...rest); }; }
    // The visibilitychange (document), focus and pageshow (window) listeners that are added and not yet removed (pause-refresh checks its page's age on them).
    window.ageListeners = { visibilitychange: 0, focus: 0, pageshow: 0 };
    for (const [target, types] of [[document, ['visibilitychange']], [window, ['focus', 'pageshow']]]) {
      const add = target.addEventListener.bind(target), remove = target.removeEventListener.bind(target);
      target.addEventListener = (type, ...rest) => { if (types.includes(type)) window.ageListeners[type]++; return add(type, ...rest); };
      target.removeEventListener = (type, ...rest) => { if (types.includes(type)) window.ageListeners[type]--; return remove(type, ...rest); };
    }
    // The pages' clock (see clockBase): Date and performance.now run on from a fixed start, and window.clockSkew moves both forward.
    window.clockSkew = 0;
    window.wallSkew = 0;
    { const RealDate = Date, real = performance.now.bind(performance);
      const wall = () => ${clockBase} + real() + window.clockSkew + window.wallSkew;
      performance.now = () => real() + window.clockSkew;
      window.Date = class extends RealDate { constructor(...args) { if (args.length) super(...args); else super(wall()); } static now() { return wall(); } }; }
    // The timeouts set and neither fired nor cleared (pause-refresh must leave none behind).
    window.timeouts = new Set();
    { const set = window.setTimeout.bind(window), clear = window.clearTimeout.bind(window);
      window.setTimeout = (fn, ...rest) => { const id = set((...args) => { window.timeouts.delete(id); return fn(...args); }, ...rest); window.timeouts.add(id); return id; };
      window.clearTimeout = id => { window.timeouts.delete(id); return clear(id); }; }
    // The intervals set and not yet cleared (refresh-countdown must leave none behind).
    window.intervals = new Set();
    { const set = window.setInterval.bind(window), clear = window.clearInterval.bind(window);
      window.setInterval = (...args) => { const id = set(...args); window.intervals.add(id); return id; };
      window.clearInterval = id => { window.intervals.delete(id); return clear(id); }; }
    // What the page logged with console.error, as [text, ...] per call (an Error shows as "Error: message").
    window.errorLog = [];
    { const real = console.error.bind(console);
      console.error = (...args) => { window.errorLog.push(args.map(a => a instanceof Error ? 'Error: ' + a.message : String(a))); return real(...args); }; }
    // The script is injected at new-document time, so its early phase runs while <html> may not exist. Pages under /pt- get the test copy.
    if (location.pathname.startsWith('/pt-')) (0, eval)(${JSON.stringify(shortSource)});
    else if (location.pathname === '/fx-run') (0, eval)(${JSON.stringify(failRunSource)});
    else if (location.pathname === '/fx-clean') (0, eval)(${JSON.stringify(failCleanSource)});
    else {
    ${source}
    }
    // Registered after the script's own observer, so it sees what the early phase did once <body> exists.
    // Either way it runs before the script's ready phase, which waits for a later DOMContentLoaded listener.
    new MutationObserver((records, probe) => {
      if (!document.body) return;
      probe.disconnect();
      const root = document.documentElement;
      window.earlyState = {
        theme: root.getAttribute('data-monit-toolkit-theme'),
        tweaks: root.getAttribute('data-monit-toolkit-tweaks'),
        style: document.getElementById('monit-toolkit-style') !== null,
      };
    }).observe(document, { childList: true, subtree: true });
    document.addEventListener('DOMContentLoaded', () => { window.fixtureReady = true; });` });
  for (const [i, path] of ['/', '/sample-worker', '/_runtime', '/_about', '/_viewlog', '/missing', '/bad'].entries()) {
    await visit(path);
    // First-ever load of a fresh origin applies nothing early, then marks the address as known.
    assert.deepEqual(await earlyState(), i === 0 ? none : applied('dark'), path);
    if (i === 0) assert.equal(await evaluate('localStorage.getItem(' + JSON.stringify(pref) + ')'), 'dark');
    assert.equal(await evaluate(pressed), 'true', path);
    assert.equal(await style('body', 'backgroundColor'), 'rgb(17, 20, 24)', path);
    assert.equal(await evaluate('window.nativeBefore === (' + nativeSnapshot + ')()'), true, path);
    assert.equal(await evaluate(button + '.form'), null, path);
    assert.equal(await evaluate('document.documentElement.getAttribute(' + JSON.stringify(tweakAttr) + ')'), defaultTweaks, path);
    // Settings button: one, in the bottom-right corner; panel: one, hidden, wired to the button.
    assert.equal(await evaluate('document.querySelectorAll("#monit-toolkit-settings").length'), 1, path);
    assert.equal(await evaluate('document.querySelectorAll("#monit-toolkit-panel").length'), 1, path);
    assert.equal(await panelClosed(), true, path);
    assert.equal(await evaluate(opener + '.getAttribute("aria-controls") === ' + panel + '.id && ' +
      opener + '.getAttribute("aria-haspopup") === "dialog" && ' + opener + '.type === "button" && ' + opener + '.form === null && ' +
      opener + '.getAttribute("aria-label") === "Monit Toolkit settings" && ' + panel + '.getAttribute("role") === "dialog"'), true, path);
    const corner = await evaluate('(() => { const r = ' + opener + '.getBoundingClientRect(); return { right: innerWidth - r.right, bottom: innerHeight - r.bottom, size: r.width }; })()');
    assert.ok(corner.right >= 8 && corner.right <= 30 && corner.bottom >= 8 && corner.bottom <= 16 && corner.size > 16, path + ' corner ' + JSON.stringify(corner));
    assert.equal(await evaluate('getComputedStyle(' + opener + ').position + document.querySelectorAll("#monit-toolkit-settings svg").length'), 'fixed1', path);
    const titleNow = await evaluate('document.title');
    assert.equal(titleNow, pageTitles[path], path + ' tab title');
    assert.equal(await evaluate('document.getElementById("monit-toolkit-summary")?.textContent ?? null'), path === '/' ? summaryText : null, path + ' summary');
    await evaluate(source);
    assert.equal(await evaluate('document.title'), titleNow, path + ' a second injection leaves the title alone');
    assert.equal(await evaluate('document.querySelectorAll("#monit-toolkit-summary").length'), path === '/' ? 1 : 0, path + ' one summary at most');
    assert.equal(await evaluate('document.querySelector("#monit-toolkit-log-notice")'), null, path + ' no log notice');
    assert.equal(await evaluate('(document.querySelector("textarea")?.value ?? null) === window.logBefore'), true, path + ' log text untouched');
    assert.equal(await evaluate('document.querySelectorAll("#monit-toolkit-settings, #monit-toolkit-panel").length'), 2, path);
    assert.equal(await evaluate('document.querySelectorAll("#monit-toolkit-toggle").length'), 1);
    assert.equal(await evaluate('document.querySelectorAll("#monit-toolkit-style").length'), 1);
    if (path === '/') {
      assert.deepEqual(await evaluate('Array.from(document.querySelectorAll("#header-row"), t => getComputedStyle(t.querySelector("td")).paddingTop)'), ['6px', '6px', '6px']);
      const metric = 'td.right.red-text';
      const idleMetric = 'tr:has(a[href="sample-idle"]) td.right';
      const highlight = 'rgb(48, 61, 77)';
      const point = await evaluate(`(() => {
        const cell = document.querySelector('td.right.red-text');
        cell.scrollIntoView({ block: 'center' });
        const { x, y, width, height } = cell.getBoundingClientRect();
        return { x: x + width / 2, y: y + height / 2 };
      })()`);
      await command('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point });
      assert.equal(await style(metric, 'backgroundColor'), highlight);
      assert.equal(await style(metric, 'color'), 'rgb(255, 148, 148)');
      await command('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 0, y: 0 });
      await evaluate(`document.querySelector('#header-row a[href="sample-worker"]').focus()`); // Monit's link: the summary has one of its own now.
      await key('Tab', 'Tab', 9);
      assert.equal(await style(idleMetric, 'backgroundColor'), highlight);
      assert.notEqual(await style(metric, 'backgroundColor'), highlight);
      await evaluate(button + '.click()');
      assert.notEqual(await style(idleMetric, 'backgroundColor'), highlight);
      await evaluate(button + '.click()');
      await tweakChecks('dark');
      await pillChecks('overview dark', 'dark', 4, 1);
      await widthChecks('overview dark', 3);
      await compactChecks('overview dark', 'dark', true);
      await barChecks('overview dark', 'dark', 'overview');
      await evaluate(button + '.click()');
      assert.equal(await evaluate(pressed), 'false');
      await tweakChecks('light');
      await pillChecks('overview light', 'light', 4, 1);
      await widthChecks('overview light', 3);
      await compactChecks('overview light', 'light', true);
      await barChecks('overview light', 'light', 'overview');
      await evaluate(button + '.click()');
      assert.equal(await evaluate(pressed), 'true');
    }
    if (path === '/sample-worker') {
      assert.equal(await style('td.red-text pre', 'color'), 'rgb(255, 148, 148)');
      await pillChecks('service dark', 'dark', 2, 3); // Two statuses in one cell: both are pills.
      await widthChecks('service dark', 1);
      await compactChecks('service dark', 'dark', false);
      await barChecks('service dark', 'dark', 'service');
      await evaluate(button + '.click()');
      assert.equal(await evaluate(pressed), 'false');
      await pillChecks('service light', 'light', 2, 3);
      await widthChecks('service light', 1);
      await compactChecks('service light', 'light', false);
      await barChecks('service light', 'light', 'service');
      await evaluate(button + '.click()');
      assert.equal(await evaluate(pressed), 'true');
    }
    if (path === '/_runtime') assert.equal(await style('td[style="color:red;"]', 'color'), 'rgb(255, 148, 148)');
    if (path === '/_viewlog') {
      await command('Emulation.setDeviceMetricsOverride', { width: 375, height: 800, deviceScaleFactor: 1, mobile: false });
      assert.equal(await evaluate('document.querySelector("textarea").getBoundingClientRect().right <= innerWidth'), true);
      assert.match(await style('textarea', 'fontFamily'), /monospace/);
      await command('Emulation.clearDeviceMetricsOverride');
    }
  }
  await visit('/');
  assert.deepEqual(await earlyState(), applied('dark'));
  for (let i = 0; i < 10 && !(await evaluate('document.activeElement === ' + button)); i++)
    await key('Tab', 'Tab', 9);
  assert.equal(await evaluate('document.activeElement === ' + button), true);
  assert.equal(await style('#monit-toolkit-toggle', 'outlineStyle'), 'solid');
  await key('Enter', 'Enter', 13);
  assert.equal(await evaluate(pressed), 'false');
  assert.equal(await style('body', 'backgroundColor'), 'rgb(255, 255, 255)');
  await key(' ', 'Space', 32);
  assert.equal(await evaluate(pressed), 'true');
  await evaluate(button + '.click()');
  assert.equal(await evaluate('localStorage.getItem(' + JSON.stringify(pref) + ')'), 'light');
  await visit('/_about');
  assert.deepEqual(await earlyState(), applied('light'));
  assert.equal(await evaluate(pressed), 'false');
  assert.equal(await style('body', 'backgroundColor'), 'rgb(255, 255, 255)');
  await visit('/refresh');
  assert.deepEqual(await earlyState(), applied('light'));
  const firstLoad = await evaluate('performance.timeOrigin');
  expectedDocuments.push(origin + '/refresh');
  await until('window.fixtureReady && performance.timeOrigin !== ' + firstLoad);
  assert.deepEqual(await earlyState(), applied('light')); // The reloaded page is themed before the body too.
  assert.equal(await evaluate(pressed), 'false');
  assert.equal(requests.filter(url => url === origin + '/refresh').length, 2);
  await visit('/storage');
  assert.deepEqual(await earlyState(), none); // Blocked storage: never known.
  assert.equal(await evaluate(pressed), 'true');
  await evaluate(button + '.click()');
  assert.equal(await evaluate(pressed), 'false');
  // Blocked storage: the panel still opens and a switch works for this page.
  await evaluate(opener + '.click()');
  assert.equal(await panelOpen(), true);
  await evaluate(box('hide-promo') + '.click()');
  assert.equal(await style(promo, 'visibility'), 'visible');
  assert.equal(await evaluate('document.documentElement.getAttribute(' + JSON.stringify(tweakAttr) + ')'), tweaksWithout('hide-promo'));
  await evaluate(box('theme') + '.click()');
  assert.equal(await evaluate(pressed), 'true');
  for (const site of otherOrigins) {
    await visit('/', site);
    assert.deepEqual(await earlyState(), none, site); // Fresh origin.
    assert.equal(await evaluate('localStorage.getItem(' + JSON.stringify(pref) + ')'), 'dark', site);
    assert.equal(await evaluate(pressed), 'true', site);
    assert.equal(await style('body', 'backgroundColor'), 'rgb(17, 20, 24)', site);
  }
  for (const path of ['/monit/', '/monit/_about']) {
    await visit(path);
    assert.deepEqual(await earlyState(), applied('light'), path);
    assert.equal(await evaluate(pressed), 'false', path); // Stored light on this origin.
    assert.equal(await evaluate('document.querySelectorAll("#monit-toolkit-style").length'), 1, path);
  }
  // Settings panel, on its own origin so its storage starts empty.
  const mapOf = (promoOn, alignOn, pillsOn, widthOn, compactOn, rest = {}) => ({ 'hide-promo': promoOn, 'align-columns': alignOn, 'status-pills': pillsOn, 'content-width': widthOn, 'compact-rows': compactOn, 'tab-status': true, 'status-summary': true, 'copy-summary': false, 'log-tail': true, 'confirm-actions': true, 'problems-only': false, 'row-highlight': true, 'pills-light': true, 'jump-to-actions': true, 'narrow-tables': true, 'sticky-bar': false, 'wall-mode': false, 'refresh-countdown': false, 'refresh-overdue': false, 'pause-refresh': false, 'relative-times': true, 'service-filter': false, 'keyboard-shortcuts': false, ...rest });
  await visit('/', settingsOrigin);
  assert.deepEqual(await earlyState(), none); // Fresh origin.
  assert.equal(await stored(settingsKey), null); // Nothing written until a switch is used.
  assert.equal(await panelClosed(), true);
  const panelGroups = {
    'Look': ['theme', 'hide-promo', 'status-pills', 'row-highlight', 'pills-light'],
    'Layout': ['align-columns', 'content-width', 'compact-rows', 'narrow-tables', 'sticky-bar', 'wall-mode'],
    'Overview': ['tab-status', 'status-summary', 'copy-summary', 'problems-only', 'relative-times', 'service-filter'],
    'Actions and tools': ['log-tail', 'confirm-actions', 'jump-to-actions', 'refresh-countdown', 'refresh-overdue', 'pause-refresh', 'keyboard-shortcuts'],
  };
  assert.deepEqual(await evaluate(`Array.from(document.querySelectorAll('#monit-toolkit-panel fieldset'), group =>
    [group.querySelector('legend').textContent, Array.from(group.querySelectorAll('input'), i => i.dataset.setting)])`),
    Object.entries(panelGroups), 'settings have named groups in keyboard order');
  assert.deepEqual(Object.values(panelGroups).flat().sort(), ['theme', ...featureIds].sort());
  assert.deepEqual(await evaluate(`Array.from(document.querySelectorAll('#monit-toolkit-panel input'), i => i.checked)`),
    Object.values(panelGroups).flat().map(id => !offByDefault.includes(id)));
  assert.equal(await evaluate('document.querySelectorAll("#monit-toolkit-panel label > input[type=checkbox]").length'), featureIds.length + 1); // Dark mode and every feature.
  assert.equal(await evaluate('document.documentElement.getAttribute(' + JSON.stringify(tweakAttr) + ').includes("compact-rows")'), false); // Not in the defaults.
  assert.equal(await evaluate('document.querySelector("#monit-toolkit-panel button").type + document.querySelector("#monit-toolkit-panel button").textContent'), 'buttonReset to defaults');
  assert.equal(await evaluate('document.querySelectorAll("#monit-toolkit-panel form, #monit-toolkit-panel a, #monit-toolkit-panel textarea").length'), 0);
  const metaVersion = source.match(/^\/\/ @version\s+(\S+)$/m)[1];
  assert.equal(source.match(/const VERSION = '([^']+)'/)[1], metaVersion);
  assert.equal(await evaluate('document.querySelector("#monit-toolkit-panel .mt-version").textContent'), metaVersion);
  // Simulate a later write from another tab before this tab saves its stale settings.
  await evaluate(`localStorage.setItem("${settingsKey}", '{"compact-rows":true,"unknown":true}')`);
  await evaluate(box('hide-promo') + '.click()');
  assert.deepEqual(await storedSettings(), mapOf(false, true, true, true, true), 'keep the other tab’s switch');
  await visit('/', settingsOrigin);
  assert.equal(await evaluate(box('compact-rows') + '.checked'), true);
  assert.equal(await evaluate(box('hide-promo') + '.checked'), false);
  // A reset in another tab must also survive an unrelated edit here.
  await evaluate(`localStorage.removeItem("${settingsKey}")`);
  await evaluate(box('align-columns') + '.click()');
  assert.deepEqual(await storedSettings(), mapOf(true, false, true, true, false), 'keep the other tab’s reset');
  await evaluate('document.querySelector("#monit-toolkit-panel button").click()');
  await visit('/', settingsOrigin);
  // Mouse: click opens with focus on the first checkbox; Escape closes and returns focus to the button.
  await click('#monit-toolkit-settings');
  assert.equal(await panelOpen(), true);
  assert.equal(await focused(box('theme')), true);
  await key('Escape', 'Escape', 27);
  assert.equal(await panelClosed(), true);
  assert.equal(await focused(opener), true);
  // A second click on the button closes it; a pointer press elsewhere closes it too.
  await click('#monit-toolkit-settings');
  assert.equal(await panelOpen(), true);
  await click('#monit-toolkit-settings');
  assert.equal(await panelClosed(), true);
  await click('#monit-toolkit-settings');
  assert.equal(await panelOpen(), true);
  await click('#monit-toolkit-panel .mt-title'); // Inside the panel: stays open.
  assert.equal(await panelOpen(), true);
  for (const type of ['mousePressed', 'mouseReleased'])
    await command('Input.dispatchMouseEvent', { type, x: 2, y: 2, button: 'left', clickCount: 1 });
  assert.equal(await panelClosed(), true);
  // Keyboard alone: Tab to the button, Enter opens, Tab to the next checkbox, Space switches it.
  await evaluate('document.activeElement.blur()');
  for (let i = 0; i < 80 && !(await focused(opener)); i++) await key('Tab', 'Tab', 9);
  assert.equal(await focused(opener), true);
  assert.equal(await style('#monit-toolkit-settings', 'outlineStyle'), 'solid');
  await key('Enter', 'Enter', 13);
  assert.equal(await panelOpen(), true);
  assert.equal(await focused(box('theme')), true);
  await key('Tab', 'Tab', 9);
  assert.equal(await focused(box('hide-promo')), true);
  assert.equal(await style(promo, 'visibility'), 'hidden');
  await key(' ', 'Space', 32);
  assert.equal(await evaluate(box('hide-promo') + '.checked'), false);
  assert.equal(await style(promo, 'visibility'), 'visible'); // Applied at once.
  assert.equal(await style('#nav td:first-child', 'visibility'), 'visible');
  assert.deepEqual(await storedSettings(), mapOf(false, true, true, true, false));
  assert.equal(await evaluate('document.documentElement.getAttribute(' + JSON.stringify(tweakAttr) + ')'), tweaksWithout('hide-promo'));
  assert.equal(await stored(pref), 'dark'); // The theme key is untouched by feature switches.
  // Next load: the switched-off feature never flashes on.
  await visit('/', settingsOrigin);
  assert.deepEqual(await earlyState(), { theme: 'dark', tweaks: tweaksWithout('hide-promo'), style: true });
  assert.equal(await style(promo, 'visibility'), 'visible');
  assert.equal(await evaluate(box('hide-promo') + '.checked'), false);
  assert.equal(await evaluate(box('align-columns') + '.checked'), true);
  await evaluate(box('hide-promo') + '.click()'); // Back on.
  assert.equal(await style(promo, 'visibility'), 'hidden');
  assert.deepEqual(await storedSettings(), mapOf(true, true, true, true, false));
  assert.equal(await evaluate('document.documentElement.getAttribute(' + JSON.stringify(tweakAttr) + ')'), defaultTweaks);
  // All off: the attribute disappears and the next load applies none.
  await evaluate(box('hide-promo') + '.click()');
  await evaluate(box('align-columns') + '.click()');
  await evaluate(box('status-pills') + '.click()');
  await evaluate(box('content-width') + '.click()');
  await evaluate(box('tab-status') + '.click()');
  await evaluate(box('status-summary') + '.click()');
  await evaluate(box('log-tail') + '.click()');
  await evaluate(box('confirm-actions') + '.click()');
  await evaluate(box('row-highlight') + '.click()');
  await evaluate(box('pills-light') + '.click()');
  await evaluate(box('jump-to-actions') + '.click()');
  await evaluate(box('narrow-tables') + '.click()');
  await evaluate(box('relative-times') + '.click()');
  assert.equal(await evaluate('document.documentElement.hasAttribute(' + JSON.stringify(tweakAttr) + ')'), false);
  assert.deepEqual(await storedSettings(), mapOf(false, false, false, false, false, { 'tab-status': false, 'status-summary': false, 'log-tail': false, 'confirm-actions': false, 'row-highlight': false, 'pills-light': false, 'jump-to-actions': false, 'narrow-tables': false, 'relative-times': false }));
  await visit('/', settingsOrigin);
  assert.deepEqual(await earlyState(), { theme: 'dark', tweaks: null, style: true });
  assert.equal(await evaluate('document.documentElement.hasAttribute(' + JSON.stringify(tweakAttr) + ')'), false);
  assert.equal(await style(promo, 'visibility'), 'visible');
  // Dark mode checkbox and top-bar button stay in step, both directions.
  const inStep = async dark => {
    assert.equal(await evaluate(box('theme') + '.checked'), dark);
    assert.equal(await evaluate(pressed), String(dark));
    assert.equal(await stored(pref), dark ? 'dark' : 'light');
    assert.equal(await style('body', 'backgroundColor'), dark ? 'rgb(17, 20, 24)' : 'rgb(255, 255, 255)');
  };
  await inStep(true);
  await evaluate(box('theme') + '.click()'); await inStep(false); // Panel to top bar.
  await evaluate(button + '.click()'); await inStep(true); // Top bar to panel.
  await evaluate(button + '.click()'); await inStep(false);
  await evaluate(box('theme') + '.click()'); await inStep(true);
  // The panel is readable in both themes: text differs from its own background.
  for (const theme of ['dark', 'light']) {
    if (theme === 'light') await evaluate(button + '.click()');
    await evaluate(opener + '.click()');
    const [bg, fg, hint] = await evaluate('(() => { const s = getComputedStyle(' + panel + '); return [s.backgroundColor, s.color, getComputedStyle(' + panel + '.querySelector(".mt-hint")).color]; })()');
    assert.notEqual(bg, fg, theme);
    assert.equal(bg, theme === 'dark' ? 'rgb(25, 30, 37)' : 'rgb(255, 255, 255)', theme);
    assert.notEqual(bg, hint, theme);
    await evaluate(opener + '.click()');
    if (theme === 'light') await evaluate(button + '.click()');
  }
  await inStep(true);
  // Reset to defaults: features back on, settings key removed, dark again, address still known.
  await evaluate(box('theme') + '.click()');
  await evaluate(opener + '.click()');
  await evaluate(box('compact-rows') + '.click()'); // Switched on (the defaults are still off here), so Reset has something to turn off.
  await evaluate(box('problems-only') + '.click()');
  assert.equal(await evaluate('document.documentElement.getAttribute(' + JSON.stringify(tweakAttr) + ')'), 'compact-rows problems-only'); // Row highlight, Readable pills, Jump to actions and Narrow-window tables are still off from the step above.
  await evaluate('document.querySelector("#monit-toolkit-panel button").click()');
  assert.equal(await evaluate(box('hide-promo') + '.checked && ' + box('align-columns') + '.checked && ' + box('status-pills') + '.checked && ' + box('content-width') + '.checked && ' + box('tab-status') + '.checked && ' + box('status-summary') + '.checked && ' + box('log-tail') + '.checked && ' + box('confirm-actions') + '.checked && ' + box('row-highlight') + '.checked && ' + box('pills-light') + '.checked && ' + box('jump-to-actions') + '.checked && ' + box('narrow-tables') + '.checked && ' + box('relative-times') + '.checked'), true);
  assert.equal(await evaluate(box('compact-rows') + '.checked'), false); // Reset turns the off-by-default features back off.
  assert.equal(await evaluate(box('problems-only') + '.checked'), false);
  assert.equal(await evaluate('document.querySelector("#monit-toolkit-problems")'), null);
  assert.equal(await stored(settingsKey), null);
  await inStep(true);
  assert.equal(await evaluate('document.documentElement.getAttribute(' + JSON.stringify(tweakAttr) + ')'), defaultTweaks);
  assert.equal(await style(promo, 'visibility'), 'hidden');
  await visit('/', settingsOrigin);
  assert.deepEqual(await earlyState(), applied('dark'));
  // Status pills through the panel: off at once, remembered, off before the first paint on reload, back on.
  const pill = 'document.querySelector("#header-row td > span")';
  assert.equal(await evaluate('getComputedStyle(' + pill + ').display'), 'inline-block');
  await evaluate(box('status-pills') + '.click()');
  assert.equal(await evaluate('getComputedStyle(' + pill + ').display + getComputedStyle(' + pill + ').borderTopLeftRadius'), 'inline0px');
  assert.deepEqual(await storedSettings(), mapOf(true, true, false, true, false));
  await visit('/', settingsOrigin);
  assert.deepEqual(await earlyState(), { theme: 'dark', tweaks: tweaksWithout('status-pills'), style: true });
  assert.equal(await evaluate(box('status-pills') + '.checked'), false);
  assert.equal(await evaluate('getComputedStyle(' + pill + ').display'), 'inline');
  await evaluate(box('status-pills') + '.click()');
  assert.equal(await evaluate('getComputedStyle(' + pill + ').display'), 'inline-block');
  await evaluate('localStorage.removeItem(' + JSON.stringify(settingsKey) + ')');
  // Content width through the panel: off at once, remembered, off before the first paint on reload.
  const tableMax = 'getComputedStyle(document.querySelector("#header-row")).maxWidth';
  assert.equal(await evaluate(tableMax), '1400px');
  await evaluate(box('content-width') + '.click()');
  assert.equal(await evaluate(tableMax), 'none');
  assert.deepEqual(await storedSettings(), mapOf(true, true, true, false, false));
  await visit('/', settingsOrigin);
  assert.deepEqual(await earlyState(), { theme: 'dark', tweaks: tweaksWithout('content-width'), style: true });
  assert.equal(await evaluate(box('content-width') + '.checked'), false);
  assert.equal(await evaluate(tableMax), 'none');
  await evaluate(box('content-width') + '.click()');
  assert.equal(await evaluate(tableMax), '1400px');
  await evaluate('localStorage.removeItem(' + JSON.stringify(settingsKey) + ')');
  // Compact rows through the panel: unchecked on a fresh address, applies at once, remembered, early on reload.
  const cellPad = 'getComputedStyle(document.querySelector("#header-row td")).paddingTop';
  assert.equal(await evaluate(box('compact-rows') + '.checked'), false);
  assert.equal(await evaluate(cellPad), '6px');
  await evaluate(box('compact-rows') + '.click()');
  assert.equal(await evaluate(cellPad), '2px');
  assert.deepEqual(await storedSettings(), mapOf(true, true, true, true, true));
  assert.equal(await evaluate('document.documentElement.getAttribute(' + JSON.stringify(tweakAttr) + ')'), compactTweaks);
  await visit('/', settingsOrigin);
  assert.deepEqual(await earlyState(), { theme: 'dark', tweaks: compactTweaks, style: true });
  assert.equal(await evaluate(box('compact-rows') + '.checked'), true);
  assert.equal(await evaluate(cellPad), '2px');
  await evaluate(box('compact-rows') + '.click()');
  assert.equal(await evaluate(cellPad), '6px');
  await evaluate('localStorage.removeItem(' + JSON.stringify(settingsKey) + ')');
  // Row highlight (same origin, empty settings): the overview row under the pointer or keyboard focus is tinted, in dark and light.
  // The dark tint is the 0.3.13 colour; the light tint differs from the plain (white) and striped rows and keeps text readable.
  const darkTint = 'rgb(48, 61, 77)';
  const lightTint = 'rgb(212, 229, 250)';
  const rowOf = link => '#header-row tr:has(a[href="' + link + '"])';
  const cellColours = link => evaluate('Array.from(document.querySelectorAll(' + JSON.stringify(rowOf(link) + ' > td') + '), td => getComputedStyle(td).backgroundColor)');
  // Idle, pointer on the row, then keyboard focus on its link: the cells' background in each state.
  async function rowStates(link) {
    await unhover();
    await evaluate('document.activeElement.blur()');
    const idle = await cellColours(link);
    await hover(rowOf(link) + ' > td:last-child');
    const pointer = await cellColours(link);
    await unhover();
    assert.deepEqual(await cellColours(link), idle, link + ' pointer gone');
    await evaluate('document.querySelector(' + JSON.stringify('#header-row a[href="' + link + '"]') + ').focus()');
    const keyboard = await cellColours(link);
    await evaluate('document.activeElement.blur()');
    return { idle, pointer, keyboard };
  }
  await visit('/', settingsOrigin);
  assert.equal(await evaluate(box('row-highlight') + '.checked'), true, 'row highlight is on by default');
  assert.equal(source.split('#d4e5fa').length, 2, 'the light tint is defined once');
  assert.equal(await evaluate('getComputedStyle(document.documentElement).getPropertyValue("--mt-row-highlight").trim()'), '#d4e5fa');
  const headerRowColours = () => evaluate('Array.from(document.querySelectorAll("#header-row tr:has(th)"), tr => [getComputedStyle(tr).backgroundColor, getComputedStyle(tr.querySelector("th")).backgroundColor].join())');
  for (const theme of ['dark', 'light']) {
    if (theme === 'light') await evaluate(box('theme') + '.click()');
    const tint = theme === 'dark' ? darkTint : lightTint;
    for (const on of [true, false]) {
      await setFeature('row-highlight', on);
      for (const [link, kind] of [['sample-idle', 'plain'], ['sample-worker', 'striped']]) {
        const label = theme + ' ' + kind + ' row, row highlight ' + (on ? 'on' : 'off');
        const { idle, pointer, keyboard } = await rowStates(link);
        assert.ok(idle.length >= 3 && idle.every(c => c !== tint), label + ' idle cells are not tinted: ' + idle);
        if (on) {
          assert.deepEqual(pointer, idle.map(() => tint), label + ' pointer tints every cell');
          assert.deepEqual(keyboard, idle.map(() => tint), label + ' keyboard focus tints every cell');
        } else {
          assert.deepEqual(pointer, idle, label + ' pointer changes nothing');
          assert.deepEqual(keyboard, idle, label + ' keyboard focus changes nothing');
        }
      }
      // Header rows are never tinted, however they are reached.
      const headers = await headerRowColours();
      await hover('#header-row th');
      assert.deepEqual(await headerRowColours(), headers, theme + ' header row under the pointer');
      await unhover();
    }
    await setFeature('row-highlight', true);
    if (theme === 'light') {
      // The tint differs from both of Monit's row backgrounds, and Monit's text and links stay readable on it.
      const stripe = await evaluate('getComputedStyle(document.querySelector("#header-row tr.stripe")).backgroundColor');
      assert.equal(stripe, 'rgb(237, 245, 255)');
      assert.notEqual(lightTint, 'rgb(255, 255, 255)');
      assert.notEqual(lightTint, stripe);
      assert.ok(contrast(lightTint, 'rgb(255, 255, 255)') > 1.2 && contrast(lightTint, stripe) > 1.1, 'the tint is visible against white and the stripe');
      const { text, link } = await evaluate(`(() => ({ text: getComputedStyle(document.querySelector('#header-row tr:has(a[href="sample-idle"]) td.right')).color,
        link: getComputedStyle(document.querySelector('#header-row a[href="sample-idle"]')).color }))()`);
      assert.ok(contrast(text, lightTint) >= 4.5, 'text ' + text + ' on the light tint: ' + contrast(text, lightTint));
      assert.ok(contrast(link, lightTint) >= 4.5, 'link ' + link + ' on the light tint: ' + contrast(link, lightTint));
    }
  }
  await evaluate(box('theme') + '.click()'); // The loop ended in light: back to dark, the default.
  assert.equal(await stored(pref), 'dark');
  // Panel switch, persistence and Reset. Off before the first paint on reload: the early attribute lacks it and no tint comes back.
  await visit('/', settingsOrigin);
  await setFeature('row-highlight', false);
  assert.equal((await storedSettings())['row-highlight'], false);
  await visit('/', settingsOrigin);
  assert.equal((await earlyState()).tweaks.includes('row-highlight'), false, 'no tint attribute before the first paint');
  assert.equal(await evaluate(box('row-highlight') + '.checked'), false);
  assert.deepEqual((await rowStates('sample-worker')).pointer, (await rowStates('sample-worker')).idle, 'no tint after reload');
  await evaluate('document.querySelector("#monit-toolkit-panel button").click()'); // Reset to defaults.
  assert.equal(await evaluate(box('row-highlight') + '.checked'), true);
  assert.equal(await stored(settingsKey), null);
  assert.equal(await evaluate('document.documentElement.getAttribute(' + JSON.stringify(tweakAttr) + ')'), defaultTweaks);
  assert.equal((await rowStates('sample-worker')).pointer.every(c => c === darkTint), true, 'tint is back after Reset');
  // The panel, with a checkbox for Dark mode and one per feature, fits an 800x600 window or scrolls inside itself.
  await command('Emulation.setDeviceMetricsOverride', { width: 800, height: 600, deviceScaleFactor: 1, mobile: false });
  await until('innerWidth === 800 && innerHeight === 600');
  if (!(await panelOpen())) await evaluate(opener + '.click()');
  const fits = await evaluate(`(() => {
    const p = document.querySelector('#monit-toolkit-panel'), r = p.getBoundingClientRect();
    const inside = el => { const b = el.getBoundingClientRect(), q = p.getBoundingClientRect(); return b.top >= q.top - .5 && b.bottom <= q.bottom + .5 && b.top >= 0 && b.bottom <= innerHeight; };
    const targets = [...p.querySelectorAll('input[type="checkbox"]'), p.querySelector('button')];
    const reached = targets.map(el => { el.scrollIntoView({ block: 'nearest' }); return inside(el); });
    return { within: r.top >= 0 && r.left >= 0 && r.bottom <= innerHeight && r.right <= innerWidth, scrolls: p.scrollHeight > p.clientHeight,
      overflow: getComputedStyle(p).overflowY, count: targets.length, reached };
  })()`);
  assert.equal(fits.within, true, 'the panel lies inside an 800x600 window: ' + JSON.stringify(fits));
  assert.ok(!fits.scrolls || fits.overflow === 'auto', 'the panel scrolls inside itself when it is taller than the window');
  assert.equal(fits.count, featureIds.length + 2, 'Dark mode, every feature and the Reset button');
  assert.deepEqual(fits.reached, fits.reached.map(() => true), 'every checkbox and the Reset button can be scrolled into view inside the panel');
  await command('Emulation.clearDeviceMetricsOverride');
  await until('innerWidth !== 800');
  await evaluate('localStorage.removeItem(' + JSON.stringify(settingsKey) + ')');
  // Readable pills in light mode (same origin, empty settings). Only with the theme light, Status pills on and this switch on.
  const pillLook = () => evaluate(`(() => Array.from(document.querySelectorAll(${JSON.stringify(statusSpans)}), el => {
    const s = getComputedStyle(el), chain = [];
    for (let e = el.parentElement; e; e = e.parentElement) chain.push(getComputedStyle(e).backgroundColor);
    return { cls: el.className, color: s.color, bg: s.backgroundColor, border: s.borderTopColor, display: s.display, chain };
  }))()`);
  // Reads every status span: its text colour is `expected[name]`; the fill and border derive from that colour; the text is at least
  // 4.5:1 against the fill blended over the cell's own background. Returns what it saw.
  async function pillReport(label, expected) {
    const seen = { classes: new Set(), cells: new Set(), lowest: Infinity, count: 0 };
    for (const span of await pillLook()) {
      const name = span.cls.replace('-text', '');
      assert.equal(span.color, expected[name], label + ' ' + name + ' text colour');
      const text = channels(span.color), fill = rgba4(span.bg), border = rgba4(span.border);
      assert.ok(Math.abs(fill[3] - .14) < .01 && fill.slice(0, 3).every((v, i) => Math.abs(v - text[i]) <= 1.5), label + ' ' + name + ' fill derives from the text: ' + span.bg);
      assert.ok(Math.abs(border[3] - .45) < .01 && border.slice(0, 3).every((v, i) => Math.abs(v - text[i]) <= 1.5), label + ' ' + name + ' border derives from the text: ' + span.border);
      const cell = span.chain.find(c => alphaOf(c) > 0) ?? 'rgb(255, 255, 255)';
      const under = channels(cell);
      const effective = under.map((v, i) => fill[3] * fill[i] + (1 - fill[3]) * v);
      seen.lowest = Math.min(seen.lowest, contrastOf(text, effective));
      seen.classes.add(name);
      seen.cells.add(cell);
      seen.count++;
    }
    return seen;
  }
  const nativeLight = statusColours.light; // Monit's own light colours.
  const metricColours = () => look(plainValues);
  await visit('/', settingsOrigin);
  assert.equal(await evaluate(box('pills-light') + '.checked'), true, 'readable pills are on by default');
  assert.equal(await evaluate('document.documentElement.getAttribute(' + JSON.stringify(tweakAttr) + ')'), defaultTweaks);
  // The six colours are variables, and each keeps its meaning: green green, blue blue, gray gray, and red, orange and yellow
  // are warm and at least 15 degrees apart.
  const hue = Object.fromEntries(Object.entries(readableLight).map(([k, v]) => [k, hueOf(channels(v))]));
  assert.ok(hue.green > 100 && hue.green < 170 && hue.blue > 200 && hue.blue < 260 && hue.gray === null, 'green, blue and gray keep their hues: ' + JSON.stringify(hue));
  assert.ok(hue.red >= 340 || hue.red <= 10, 'red is red: ' + hue.red);
  assert.ok(hue.orange > 10 && hue.orange < 40 && hue.yellow > 40 && hue.yellow < 65, 'orange and yellow are warm: ' + JSON.stringify(hue));
  assert.ok(Math.min(Math.abs(hue.orange - (hue.red < 100 ? hue.red : hue.red - 360)), Math.abs(hue.yellow - hue.orange)) >= 15, 'red, orange and yellow are distinguishable: ' + JSON.stringify(hue));
  assert.equal(await evaluate('["green", "red", "orange", "yellow", "blue", "gray"].map(n => getComputedStyle(document.documentElement).getPropertyValue("--mt-pill-" + n).trim()).join()'), '#075c20,#a80014,#933700,#665400,#1733c4,#505050');
  await evaluate(box('theme') + '.click()'); // Light.
  for (const [path, classes, both] of [['/', ['green', 'red', 'blue'], false], ['/sample-worker', ['orange', 'red'], false], ['/pills-all', Object.keys(readableLight), true], ['/svc-pills', Object.keys(readableLight), true]]) {
    await visit(path, settingsOrigin);
    assert.equal(await evaluate('document.documentElement.getAttribute("data-monit-toolkit-theme")'), 'light', path);
    const seen = await pillReport('light ' + path, readableLight);
    assert.deepEqual([...seen.classes].sort(), [...classes].sort(), path + ' colour classes present');
    assert.ok(seen.lowest >= 4.5, path + ' lowest contrast ' + seen.lowest);
    if (both) assert.deepEqual([...seen.cells].sort(), ['rgb(237, 245, 255)', 'rgb(255, 255, 255)'], path + ' measured over a plain and a striped cell');
    // Metric values (colour classes on a cell itself) are Monit's own, except the gray one (0.3.31): Monit's #999 is 2.8:1 on white, so with pills-light on
    // a td.gray-text is #808080 (3.9:1 on white; the stripe is lighter than white only by a few percent and the bench measures it). Red stays Monit's own.
    const metrics = await metricColours();
    const darkGray = 'rgb(128, 128, 128)';
    for (const m of metrics) if (m.cls) assert.equal(m.color, m.cls.includes('red-text') ? nativeLight.red : darkGray, path + ' metric ' + m.cls + ' colour');
    if (path === '/') assert.equal(metrics.length, 1, path + ' one metric value');
    if (path === '/pills-all') {
      // Off: Monit's own colours, pill styling intact. Status pills off: Monit's own colours, no pill. Both back on: readable.
      await setFeature('pills-light', false);
      await pillReport('light ' + path + ' pills-light off', nativeLight);
      // Switched off: Monit's own colours, gray cell included.
      assert.deepEqual(await metricColours(), metrics.map(m => ({ ...m, color: m.cls && m.cls.includes('red-text') ? nativeLight.red : nativeLight.gray })), 'metric values are Monit\'s own with pills-light off');
      await setFeature('status-pills', false); // The gray cell does not depend on Status pills.
      assert.deepEqual(await metricColours(), metrics.map(m => ({ ...m, color: m.cls && m.cls.includes('red-text') ? nativeLight.red : nativeLight.gray })), 'still Monit\'s own');
      await setFeature('pills-light', true);
      assert.deepEqual(await metricColours(), metrics, 'gray cell darkened with pills-light on, even with Status pills off');
      await setFeature('status-pills', true);
      await setFeature('status-pills', false);
      const plain = await pillLook();
      assert.ok(plain.length >= 12 && plain.every(sp => sp.color === nativeLight[sp.cls.replace('-text', '')] && sp.display === 'inline'), 'Status pills off: Monit\'s own colours, no pills');
      await setFeature('pills-light', false);
      await setFeature('pills-light', true);
      assert.ok((await pillLook()).every(sp => sp.color === nativeLight[sp.cls.replace('-text', '')]), 'pills-light does nothing without Status pills');
      await setFeature('status-pills', true);
      await pillReport('light ' + path + ' back on', readableLight);
      // Dark mode: the colours are 0.3.14's, with this switch on or off.
      await evaluate(box('theme') + '.click()');
      await pillReport('dark ' + path, statusColours.dark);
      await setFeature('pills-light', false);
      await pillReport('dark ' + path + ' switch off', statusColours.dark);
      await setFeature('pills-light', true);
      await evaluate(box('theme') + '.click()');
    }
  }
  // Panel switch, persistence and Reset. Off before the first paint on reload.
  await visit('/pills-all', settingsOrigin);
  await setFeature('pills-light', false);
  assert.equal((await storedSettings())['pills-light'], false);
  await visit('/pills-all', settingsOrigin);
  assert.equal((await earlyState()).tweaks.includes('pills-light'), false, 'no pills-light attribute before the first paint');
  assert.equal(await evaluate(box('pills-light') + '.checked'), false);
  await pillReport('light after reload, switched off', nativeLight);
  await evaluate('document.querySelector("#monit-toolkit-panel button").click()'); // Reset to defaults: dark again, pills-light on.
  assert.equal(await evaluate(box('pills-light') + '.checked'), true);
  assert.equal(await stored(settingsKey), null);
  await evaluate(box('theme') + '.click()');
  await pillReport('light after reset', readableLight);
  await evaluate(box('theme') + '.click()');
  await evaluate('localStorage.removeItem(' + JSON.stringify(settingsKey) + ')');
  // Jump to actions (same origin, empty settings): a long action page gets one link of ours that scrolls the buttons into view.
  const jumpCount = () => evaluate('document.querySelectorAll("#monit-toolkit-jump").length');
  const buttonsSeen = 'document.querySelector("#buttons").getBoundingClientRect().top >= 0 && document.querySelector("#buttons").getBoundingClientRect().bottom <= innerHeight';
  const toTop = async () => {
    await evaluate('window.scrollTo({ top: 0, behavior: "instant" })');
    await until('scrollY === 0 && document.querySelector("#buttons").getBoundingClientRect().top > innerHeight');
  };
  // After a jump: the buttons are in view, the address is exactly as it was, no hashchange, no entry in the history, focus is not in the buttons.
  const jumpedClean = async label => {
    await until(buttonsSeen);
    for (let last = -1, y = await evaluate('scrollY'); y !== last; y = await evaluate('scrollY')) { // A smooth scroll may still be running.
      last = y;
      await delay(120);
    }
    assert.deepEqual(await evaluate('({ href: location.href, hash: location.hash, hashes: window.hashes, history: history.length })'),
      { href: await evaluate('window.hrefBefore'), hash: '', hashes: 0, history: await evaluate('window.historyBefore') }, label + ' address untouched');
    assert.equal(await evaluate('document.querySelector("#buttons").contains(document.activeElement)'), false, label + ' focus is not in the buttons');
    assert.equal(await evaluate('window.nativeBefore === (' + nativeSnapshot + ')()'), true, label + ' native markup');
  };
  await visit('/svc-tall', settingsOrigin);
  assert.equal(await evaluate(box('jump-to-actions') + '.checked'), true, 'on by default');
  assert.equal(await jumpCount(), 1);
  assert.equal(await evaluate('document.querySelector("#buttons").getBoundingClientRect().top > innerHeight'), true, 'the buttons start below the window');
  assert.deepEqual(await evaluate(`(() => { const p = document.querySelector('#monit-toolkit-jump'), a = p.querySelector('a');
    return { tag: p.tagName, next: p.nextElementSibling.id, marked: [p, a].every(e => e.hasAttribute('data-monit-toolkit')), links: p.querySelectorAll('a').length,
      href: a.getAttribute('href'), text: a.textContent, kids: p.children.length, inMain: !!p.closest('#main') }; })()`),
    { tag: 'P', next: 'status-table', marked: true, links: 1, href: '#buttons', text: 'Actions ↓', kids: 1, inMain: true });
  assert.equal(await evaluate('window.nativeBefore === (' + nativeSnapshot + ')()'), true, 'native markup, ours ignored');
  assert.equal(await buttonForms('/svc-tall'), true, 'forms are as served');
  const armJump = () => evaluate('window.hrefBefore = location.href; window.historyBefore = history.length; window.hashes = 0; addEventListener("hashchange", () => window.hashes++)');
  await armJump();
  // Mouse.
  await click('#monit-toolkit-jump a');
  await jumpedClean('mouse');
  assert.equal(await evaluate('(() => { const r = document.querySelector("#buttons").getBoundingClientRect(); return Math.abs((r.top + r.bottom) / 2 - innerHeight / 2) < 3 || scrollY + innerHeight >= document.documentElement.scrollHeight - 1; })()'), true, 'the buttons are centred, or the page ends first');
  // Keyboard, on a fresh load (the mouse click moved the focus starting point): Tab reaches the link, Enter does the same.
  await visit('/svc-tall', settingsOrigin);
  await armJump();
  for (let i = 0; i < 12 && !(await focused('document.querySelector("#monit-toolkit-jump a")')); i++) await key('Tab', 'Tab', 9);
  assert.equal(await focused('document.querySelector("#monit-toolkit-jump a")'), true, 'Tab reaches the link');
  assert.equal(await style('#monit-toolkit-jump a', 'outlineStyle'), 'solid', 'a visible focus ring');
  await key('Enter', 'Enter', 13);
  await jumpedClean('keyboard');
  // Reduced motion: the scroll is instant (checked in the same task as the click).
  await command('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  await toTop();
  assert.equal(await evaluate('(() => { document.querySelector("#monit-toolkit-jump a").click(); return ' + buttonsSeen + '; })()'), true, 'reduced motion: instant');
  await jumpedClean('reduced motion');
  await command('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] });
  // Readable and quiet in both themes: link colour against the page, small, centred.
  await toTop();
  for (const theme of ['dark', 'light']) {
    if (theme === 'light') await evaluate(box('theme') + '.click()');
    const look = await evaluate(`(() => { const p = document.querySelector('#monit-toolkit-jump'), s = getComputedStyle(p), a = getComputedStyle(p.querySelector('a'));
      return { link: a.color, bg: getComputedStyle(document.body).backgroundColor, size: s.fontSize, align: s.textAlign, inContent: p.getBoundingClientRect().width <= document.querySelector('#main').clientWidth }; })()`);
    assert.ok(contrast(look.link, look.bg) >= 4.5, theme + ' link ' + look.link + ' on ' + look.bg + ': ' + contrast(look.link, look.bg));
    assert.deepEqual([look.size, look.align, look.inContent], ['13px', 'center', true], theme);
  }
  await evaluate(box('theme') + '.click()');
  // Switch off: gone at once, remembered, off after a reload and before the first paint; back on; reset.
  await toTop();
  await evaluate(box('jump-to-actions') + '.click()');
  assert.equal(await jumpCount(), 0);
  assert.equal(await evaluate('document.querySelectorAll("[data-monit-toolkit]").length'), 0, 'nothing of ours is left');
  assert.equal((await storedSettings())['jump-to-actions'], false);
  await visit('/svc-tall', settingsOrigin);
  assert.equal(await jumpCount(), 0);
  assert.equal((await earlyState()).tweaks.includes('jump-to-actions'), false);
  assert.equal(await evaluate(box('jump-to-actions') + '.checked'), false);
  await evaluate(box('jump-to-actions') + '.click()');
  assert.equal(await jumpCount(), 1);
  await evaluate(source); // A second injection adds nothing.
  assert.equal(await jumpCount(), 1);
  await evaluate(box('jump-to-actions') + '.click()');
  await evaluate('document.querySelector("#monit-toolkit-panel button").click()'); // Reset starts it.
  assert.equal(await jumpCount(), 1);
  assert.equal(await stored(settingsKey), null);
  // Placement without a status table: directly before the buttons, or before the block that holds them.
  for (const [path, next] of [['/svc-tall-nostatus', 'buttons'], ['/svc-tall-nested', 'buttons-wrap']]) {
    await visit(path, settingsOrigin);
    assert.equal(await jumpCount(), 1, path);
    assert.equal(await evaluate('document.querySelector("#monit-toolkit-jump").nextElementSibling.id'), next, path);
    assert.equal(await evaluate('window.nativeBefore === (' + nativeSnapshot + ')()'), true, path);
  }
  await visit('/runtime-tall', settingsOrigin);
  assert.equal(await jumpCount(), 1, 'a tall Runtime page');
  assert.equal(await evaluate('document.querySelector("#monit-toolkit-jump").nextElementSibling.id'), 'status-table');
  assert.equal(await buttonForms('/runtime-tall'), true);
  // The check is made as the feature starts. Chrome's window here is 780x380 and the short service page's buttons begin at about
  // 417px, so that page gets the link; in a window that shows its buttons it gets none. Everything else gets none at either size.
  await visit('/sample-worker', settingsOrigin);
  assert.equal(await evaluate('innerHeight < document.querySelector("#buttons").getBoundingClientRect().top'), true);
  assert.equal(await jumpCount(), 1, 'the short service page in the 380px-high window');
  await command('Emulation.setDeviceMetricsOverride', { width: 1000, height: 800, deviceScaleFactor: 1, mobile: false });
  await until('innerHeight === 800');
  for (const path of ['/sample-worker', '/_runtime', '/svc-readonly', '/runtime-readonly', '/svc-tall-readonly', '/svc-tall-noform', '/', '/_viewlog', '/_about', '/missing', '/bad', '/lookalike-buttons', '/lookalike-nav']) {
    await visit(path, settingsOrigin);
    assert.equal(await jumpCount(), 0, path + ' has no jump link');
  }
  await visit('/svc-tall', settingsOrigin);
  assert.equal(await jumpCount(), 1, 'a tall page still gets it in a tall window');
  await command('Emulation.clearDeviceMetricsOverride');
  await until('innerHeight !== 800');
  for (const path of ['/', '/_viewlog', '/_about', '/missing', '/bad', '/lookalike-buttons', '/lookalike-nav', '/_runtime', '/svc-readonly', '/svc-tall-readonly', '/svc-tall-noform']) {
    await visit(path, settingsOrigin);
    assert.equal(await jumpCount(), 0, path + ' has no jump link at any window size');
  }
  await evaluate('localStorage.removeItem(' + JSON.stringify(settingsKey) + ')');
  // Tab status (on a dedicated origin with empty settings). The title is Monit's own title plus what we add.
  const monitTitle = 'Monit: fixture-node';
  const title = () => evaluate('document.title');
  await visit('/', settingsOrigin);
  assert.equal(await evaluate('window.titleBefore'), monitTitle);
  assert.equal(await title(), '(1 not OK) ' + monitTitle);
  assert.equal(await evaluate(box('tab-status') + '.checked'), true);
  // Off: the exact original title is back at once, the choice is remembered, and the next load never sets it.
  await evaluate(box('tab-status') + '.click()');
  assert.equal(await title(), monitTitle);
  assert.equal((await storedSettings())['tab-status'], false);
  await visit('/', settingsOrigin);
  assert.equal(await title(), monitTitle);
  assert.equal((await earlyState()).tweaks.includes('tab-status'), false);
  assert.equal(await evaluate(box('tab-status') + '.checked'), false);
  // Back on through the panel: set again, and once only. Reset to defaults reconciles it as well.
  await evaluate(box('tab-status') + '.click()');
  assert.equal(await title(), '(1 not OK) ' + monitTitle);
  await evaluate(box('tab-status') + '.click()');
  assert.equal(await title(), monitTitle);
  await evaluate('document.querySelector("#monit-toolkit-panel button").click()');
  assert.equal(await title(), '(1 not OK) ' + monitTitle);
  assert.equal(await evaluate(box('tab-status') + '.checked'), true);
  await evaluate(source); // A second injection starts nothing and does not double the prefix.
  assert.equal(await title(), '(1 not OK) ' + monitTitle);
  await evaluate(box('tab-status') + '.click()');
  assert.equal(await title(), monitTitle); // A single cleanup is enough, so only one run was ever active.
  await evaluate('localStorage.removeItem(' + JSON.stringify(settingsKey) + ')');
  // The count follows the page: an all-OK overview keeps Monit's title; orange and yellow count as not OK, gray and blue do not;
  // a service with several failing statuses counts once.
  for (const [path, expected] of [
    ['/all-ok', monitTitle], ['/mixed', '(1 not OK) ' + monitTitle], ['/many', '(3 not OK) ' + monitTitle],
    ['/svc-ok', 'sample-worker · ' + monitTitle], ['/svc-red', '(not OK) sample-worker · ' + monitTitle],
    ['/svc-orange', '(not OK) sample-worker · ' + monitTitle], ['/svc-yellow', '(not OK) sample-worker · ' + monitTitle],
    ['/runtime-empty', monitTitle],
  ]) {
    await visit(path, settingsOrigin);
    assert.equal(await title(), expected, path);
    assert.equal(await evaluate('window.nativeBefore === (' + nativeSnapshot + ')()'), true, path);
  }
  // Status summary (same origin, empty settings): the counts under the banner, our own element, quiet in both themes.
  const summaryNow = () => evaluate('document.querySelector("#monit-toolkit-summary")?.textContent ?? null');
  await visit('/', settingsOrigin);
  assert.equal(await summaryNow(), summaryText);
  assert.equal(await evaluate(box('status-summary') + '.checked'), true);
  const shape = await evaluate(`(() => {
    const line = document.querySelector('#monit-toolkit-summary');
    const links = Array.from(line.querySelectorAll('a'), a => [a.getAttribute('href'), a.href]);
    const nativeLink = document.querySelector('#header-row a[href="sample-worker"]');
    return {
      count: document.querySelectorAll('#monit-toolkit-summary').length, tag: line.tagName, role: line.getAttribute('role'),
      marked: line.hasAttribute('data-monit-toolkit') && Array.from(line.querySelectorAll('*')).every(e => e.hasAttribute('data-monit-toolkit')),
      links, nativeHref: nativeLink.href, placed: line.previousElementSibling.id === 'header' && line.nextElementSibling.id === 'header-row',
      before: !!(line.compareDocumentPosition(document.querySelector('#header-row')) & Node.DOCUMENT_POSITION_FOLLOWING),
      markup: line.innerHTML.includes('&lt;') || line.children.length,
    };
  })()`);
  assert.equal(shape.count, 1);
  assert.equal(shape.tag + shape.role, 'DIVstatus');
  assert.equal(shape.marked, true, 'every element of the summary carries data-monit-toolkit');
  assert.deepEqual(shape.links, [['sample-worker', shape.nativeHref]], 'one link, resolving like the row link');
  assert.equal(shape.placed && shape.before, true, 'between the banner and the first table');
  // Colours and size in both themes: text differs from the page background, the failing parts use the theme red.
  const summaryLook = () => evaluate(`(() => {
    const line = document.querySelector('#monit-toolkit-summary');
    const css = el => getComputedStyle(el);
    return { text: css(line).color, bg: css(document.body).backgroundColor, bad: css(line.querySelector('span.mt-bad')).color,
      link: css(line.querySelector('a')).color, size: css(line).fontSize, align: css(line).textAlign };
  })()`);
  for (const [theme, bg, text, red] of [['dark', 'rgb(17, 20, 24)', 'rgb(174, 186, 201)', 'rgb(255, 148, 148)'], ['light', 'rgb(255, 255, 255)', 'rgb(75, 88, 103)', 'rgb(179, 38, 30)']]) {
    if (theme === 'light') await evaluate(box('theme') + '.click()');
    const look = await summaryLook();
    assert.deepEqual([look.bg, look.text, look.bad, look.link, look.size, look.align], [bg, text, red, red, '13px', 'center'], theme);
    assert.notEqual(look.text, look.bg, theme + ' text is readable on the page background');
    assert.notEqual(look.bad, look.bg, theme + ' failing text is readable');
  }
  await evaluate(box('theme') + '.click()');
  // It restyles nothing of Monit's: banner and table styles, and the banner's box, are the same with it on and off.
  const nativeLook = () => evaluate(`JSON.stringify(Array.from(document.querySelectorAll('#header, #header h1, #header-row, #header-row th, #header-row td, #nav, #footer'), el => {
    const s = getComputedStyle(el), r = el.getBoundingClientRect();
    return [el.tagName, s.color, s.backgroundColor, s.padding, s.margin, s.fontSize, s.width, s.display, s.borderTopWidth, el.matches('#header') ? [r.top, r.left, r.width, r.height] : r.width];
  }))`);
  const withSummary = await nativeLook();
  // Off: gone at once, remembered, and the next load never adds it. Then back on, exactly one.
  await evaluate(box('status-summary') + '.click()');
  assert.equal(await summaryNow(), null);
  assert.equal(await evaluate('document.querySelectorAll("[data-monit-toolkit]:not(.mt-ago)").length'), 0); // The age span of relative-times (on by default) is ours too, and stays.
  assert.equal((await storedSettings())['status-summary'], false);
  assert.equal(await nativeLook(), withSummary, 'Monit elements look the same without the summary');
  await visit('/', settingsOrigin);
  assert.equal(await summaryNow(), null);
  assert.equal((await earlyState()).tweaks.includes('status-summary'), false);
  assert.equal(await evaluate(box('status-summary') + '.checked'), false);
  assert.equal(await evaluate('window.nativeBefore === (' + nativeSnapshot + ')()'), true);
  await evaluate(box('status-summary') + '.click()');
  assert.equal(await summaryNow(), summaryText);
  assert.equal(await evaluate('document.querySelectorAll("#monit-toolkit-summary").length'), 1);
  await evaluate(box('status-summary') + '.click()');
  await evaluate('document.querySelector("#monit-toolkit-panel button").click()'); // Reset starts it.
  assert.equal(await summaryNow(), summaryText);
  await evaluate(source); // A second injection adds nothing.
  assert.equal(await evaluate('document.querySelectorAll("#monit-toolkit-summary").length'), 1);
  await evaluate('localStorage.removeItem(' + JSON.stringify(settingsKey) + ')');
  for (const [path, expected, links] of [
    ['/all-ok', '4 services: 4 OK', []], ['/one', '1 service: 1 OK', []],
    ['/mixed', '4 services: 2 OK, 1 changed, 1 not monitored — sample-worker', ['sample-worker']],
    ['/many', '4 services: 1 OK, 1 failing, 2 changed — sample-worker, sample-idle, sample-check', ['sample-worker', 'sample-idle', 'sample-check']],
    ['/other', '4 services: 2 OK, 1 failing, 1 other — sample-worker', ['sample-worker']],
  ]) {
    await visit(path, settingsOrigin);
    assert.equal(await summaryNow(), expected, path);
    assert.deepEqual(await evaluate('Array.from(document.querySelectorAll("#monit-toolkit-summary a"), a => a.getAttribute("href"))'), links, path);
    assert.equal(await evaluate('window.nativeBefore === (' + nativeSnapshot + ')()'), true, path);
  }
  for (const path of ['/svc-ok', '/svc-red', '/runtime-empty']) {
    await visit(path, settingsOrigin);
    assert.equal(await summaryNow(), null, path);
  }
  // Capture clipboard writes without touching the machine's clipboard.
  await visit('/', settingsOrigin);
  const copy = 'document.querySelector("#monit-toolkit-summary button")';
  assert.equal(await evaluate(copy), null);
  await evaluate(`window.writes = [];
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
      writeText: async text => { window.writes.push(text); }
    } });`);
  await setFeature('copy-summary', true);
  assert.deepEqual(await evaluate('window.writes'), []);
  await evaluate(copy + '.click()');
  await until(copy + '.textContent === "Copied"');
  assert.deepEqual(await evaluate('window.writes'), ['4 services: 2 OK, 1 failing, 1 initializing']);
  await setFeature('status-summary', false);
  assert.equal(await evaluate(copy), null);
  await setFeature('status-summary', true);
  assert.equal(await evaluate(copy + '.textContent'), 'Copy counts');
  await evaluate('navigator.clipboard.writeText = async () => { throw Error("blocked"); }; window.prompt = (_, text) => window.manual = text;');
  await evaluate(copy + '.click()');
  await until('window.manual !== undefined');
  assert.equal(await evaluate('window.manual'), '4 services: 2 OK, 1 failing, 1 initializing');
  await visit('/many', settingsOrigin);
  await evaluate('Object.defineProperty(navigator, "clipboard", { value: undefined }); window.prompt = (_, text) => window.manual = text;');
  await evaluate(copy + '.click()');
  assert.equal(await evaluate('window.manual'), '4 services: 1 OK, 1 failing, 2 changed');
  await setFeature('copy-summary', false);
  assert.equal(await evaluate(copy), null);
  await evaluate('localStorage.removeItem(' + JSON.stringify(settingsKey) + ')');
  // Log tail (same origin, empty settings): the text area opens at its end; a notice appears only near Monit's 1 MiB limit.
  const notice = 'document.querySelector("#monit-toolkit-log-notice")';
  const tail = () => evaluate('(() => { const a = document.querySelector("textarea"); return { top: a.scrollTop, gap: a.scrollHeight - a.scrollTop - a.clientHeight, room: a.scrollHeight - a.clientHeight }; })()');
  const atEnd = async label => {
    const t = await tail();
    assert.ok(t.room > 100, label + ' the text area overflows: ' + JSON.stringify(t));
    assert.ok(Math.abs(t.gap) <= 2, label + ' scrolled to the end: ' + JSON.stringify(t));
  };
  await visit('/_viewlog', settingsOrigin);
  assert.deepEqual(await tail(), { top: 0, gap: 0, room: 0 }); // The tiny fixture does not overflow, so there is nothing to scroll.
  assert.equal(await evaluate(notice), null);
  await visit('/log-400', settingsOrigin);
  await atEnd('400 lines');
  assert.equal(await evaluate(notice), null);
  assert.equal(await evaluate('(document.querySelector("textarea").value === window.logBefore) && document.querySelector("textarea").value.split("\\n").length'), 400);
  assert.equal(await evaluate('window.nativeBefore === (' + nativeSnapshot + ')()'), true);
  // It scrolls once: the reader can scroll up and nothing pulls the view back.
  await evaluate('document.querySelector("textarea").scrollTop = 0');
  await delay(400);
  assert.equal((await tail()).top, 0);
  // Off from the panel: the scroll position is left alone, and the next load starts at the top.
  await evaluate('document.querySelector("textarea").scrollTop = 1e6');
  await evaluate(box('log-tail') + '.click()');
  await atEnd('after switching off');
  assert.equal((await storedSettings())['log-tail'], false);
  await visit('/log-400', settingsOrigin);
  assert.equal((await earlyState()).tweaks.includes('log-tail'), false);
  assert.equal((await tail()).top, 0);
  // Back on from the panel: scrolls to the end again.
  await evaluate(box('log-tail') + '.click()');
  await atEnd('after switching on');
  await evaluate('localStorage.removeItem(' + JSON.stringify(settingsKey) + ')');
  // At the limit: the notice sits directly before Monit's form, once, and the text is as Monit sent it.
  await visit('/log-1m', settingsOrigin);
  await atEnd('1 MiB');
  assert.equal(await evaluate('document.querySelectorAll("#monit-toolkit-log-notice").length'), 1);
  const logWarning = 'Monit shows up to the first 1 MiB of this log. Newer lines may be missing.';
  assert.equal(await evaluate(notice + '.textContent'), logWarning);
  assert.equal(await evaluate(notice + '.tagName + ' + notice + '.hasAttribute("data-monit-toolkit") + (' + notice + '.nextElementSibling === document.querySelector("form"))'), 'Ptruetrue');
  assert.equal(await evaluate('document.querySelector("textarea").value === window.logBefore && window.logBefore.length'), 1048576);
  assert.equal(await evaluate('window.nativeBefore === (' + nativeSnapshot + ')()'), true);
  assert.equal(await evaluate('getComputedStyle(' + notice + ').color !== getComputedStyle(document.body).backgroundColor'), true);
  await evaluate(source); // A second injection adds no second notice.
  assert.equal(await evaluate('document.querySelectorAll("#monit-toolkit-log-notice").length'), 1);
  await evaluate(box('log-tail') + '.click()');
  assert.equal(await evaluate(notice), null); // Cleanup removes it at once, and leaves the scroll position alone.
  await atEnd('1 MiB, switched off');
  await evaluate(box('log-tail') + '.click()');
  assert.equal(await evaluate('document.querySelectorAll("#monit-toolkit-log-notice").length'), 1);
  await evaluate('localStorage.removeItem(' + JSON.stringify(settingsKey) + ')');
  // The threshold counts bytes: exactly 1,040,000 bytes shows the notice, one byte fewer does not, and multi-byte text counts as bytes.
  for (const [path, shown] of [['/log-edge', true], ['/log-below', false], ['/log-utf8', true], ['/log-utf8-below', false]]) {
    await visit(path, settingsOrigin);
    assert.equal(await evaluate(notice + '?.textContent ?? null'), shown ? logWarning : null, path);
    await atEnd(path);
  }
  // A log page without a text area (logging off): nothing happens, no error.
  await visit('/log-off', settingsOrigin);
  assert.equal(await evaluate('document.querySelector("[data-monit-toolkit]")'), null);
  assert.equal(await evaluate('window.nativeBefore === (' + nativeSnapshot + ')()'), true);
  // Problems only (same origin, empty settings): OK rows and all-OK tables are hidden, the bar says how many are shown.
  const barText = () => evaluate('document.querySelector("#monit-toolkit-problems span")?.textContent ?? null');
  const rowShown = () => evaluate('Array.from(document.querySelectorAll("#header-row tr:not(:has(th))"), tr => tr.querySelector("a").textContent + ":" + getComputedStyle(tr).display)');
  const tableShown = () => evaluate('Array.from(document.querySelectorAll("#header-row"), t => getComputedStyle(t).display)');
  const marks = () => evaluate('document.querySelectorAll("[data-monit-toolkit-show]").length');
  const allRows = names => names.map(name => name + ':table-row');
  const everyRow = ['fixture-node', 'sample-worker', 'sample-idle', 'sample-check'];
  const useSettings = json => evaluate('localStorage.setItem(' + JSON.stringify(settingsKey) + ', ' + JSON.stringify(json) + ')');
  await visit('/', settingsOrigin);
  assert.equal(await evaluate(box('problems-only') + '.checked'), false); // Off by default.
  assert.equal(await evaluate('document.documentElement.getAttribute(' + JSON.stringify(tweakAttr) + ').includes("problems-only")'), false);
  assert.equal(await evaluate('document.querySelector("#monit-toolkit-problems")'), null);
  assert.deepEqual(await rowShown(), allRows(everyRow));
  assert.deepEqual(await tableShown(), ['table', 'table', 'table']);
  assert.equal(await marks(), 0);
  const quiet = { title: await title(), summary: await summaryNow() };
  await evaluate(box('problems-only') + '.click()');
  assert.deepEqual(await rowShown(), ['fixture-node:none', 'sample-worker:table-row', 'sample-idle:table-row', 'sample-check:none']);
  assert.deepEqual(await tableShown(), ['none', 'table', 'none']); // The System and Program tables go, header included.
  assert.equal(await barText(), 'Showing 2 of 4 services');
  assert.equal(await evaluate('(() => { const bar = document.querySelector("#monit-toolkit-problems"), b = bar.querySelector("button"); return [bar.tagName, bar.getAttribute("role"), bar.hasAttribute("data-monit-toolkit"), b.type, b.textContent, b.hasAttribute("data-monit-toolkit"), bar.previousElementSibling.id, document.querySelectorAll("#monit-toolkit-problems").length].join(); })()'), 'DIV,status,true,button,Show all,true,monit-toolkit-summary,1');
  assert.equal(await marks(), 1); // Only the Process table needed a mark; nothing was removed or reordered.
  assert.equal(await evaluate('document.querySelectorAll("#header-row tr").length'), 7);
  assert.equal(await title(), quiet.title); // Hiding rows changes neither the tab title nor the summary.
  assert.equal(await summaryNow(), quiet.summary);
  assert.equal(await evaluate('window.nativeBefore === (' + nativeSnapshot + ')()'), true);
  assert.deepEqual(await storedSettings(), mapOf(true, true, true, true, false, { 'problems-only': true }));
  // The bar follows the summary when that comes and goes, and sits after the banner without it.
  await evaluate(box('status-summary') + '.click()');
  assert.equal(await evaluate('document.querySelector("#monit-toolkit-problems").previousElementSibling.id'), 'header');
  await evaluate(box('status-summary') + '.click()');
  assert.equal(await evaluate('document.querySelector("#monit-toolkit-problems").previousElementSibling.id'), 'monit-toolkit-summary');
  assert.equal(await evaluate('document.querySelector("#monit-toolkit-summary").previousElementSibling.id'), 'header');
  // Next load: the attribute is there from the first moment and the OK rows are hidden before the script runs.
  await visit('/', settingsOrigin);
  assert.deepEqual(await earlyState(), { theme: 'dark', tweaks: problemsTweaks, style: true });
  assert.deepEqual(await evaluate('window.rowsBefore'), ['table-row', 'none', 'table-row', 'table-row', 'table-row', 'table-row', 'none']);
  assert.equal(await barText(), 'Showing 2 of 4 services');
  // Show all: the same as unticking the panel box. Persisted, box unticked, everything back at once, nothing left behind.
  await click('#monit-toolkit-problems button');
  assert.equal(await evaluate(box('problems-only') + '.checked'), false);
  assert.equal((await storedSettings())['problems-only'], false);
  assert.deepEqual(await rowShown(), allRows(everyRow));
  assert.deepEqual(await tableShown(), ['table', 'table', 'table']);
  assert.equal(await evaluate('document.querySelector("#monit-toolkit-problems")'), null);
  assert.equal(await marks(), 0);
  assert.equal(await evaluate('document.documentElement.getAttribute(' + JSON.stringify(tweakAttr) + ')'), defaultTweaks);
  assert.equal(await summaryNow(), quiet.summary);
  await visit('/', settingsOrigin);
  assert.deepEqual(await earlyState(), { theme: 'dark', tweaks: defaultTweaks, style: true });
  assert.deepEqual(await rowShown(), allRows(everyRow));
  // Reset to defaults turns it off as well.
  await evaluate(box('problems-only') + '.click()');
  assert.equal(await barText(), 'Showing 2 of 4 services');
  await evaluate('document.querySelector("#monit-toolkit-panel button").click()');
  assert.equal(await evaluate('document.querySelector("#monit-toolkit-problems")'), null);
  assert.deepEqual(await rowShown(), allRows(everyRow));
  assert.equal(await stored(settingsKey), null);
  // Everything OK: no rows at all, the bar says so and has the way back. A second injection adds no second bar.
  await useSettings('{"problems-only":true}');
  await visit('/all-ok', settingsOrigin);
  assert.equal(await barText(), 'All 4 services OK');
  assert.deepEqual(await rowShown(), everyRow.map(name => name + ':none'));
  assert.deepEqual(await tableShown(), ['none', 'none', 'none']);
  assert.equal(await marks(), 0);
  assert.equal(await title(), monitTitle);
  await evaluate(source);
  assert.equal(await evaluate('document.querySelectorAll("#monit-toolkit-problems").length'), 1);
  await click('#monit-toolkit-problems button');
  assert.deepEqual(await rowShown(), allRows(everyRow));
  assert.equal((await storedSettings())['problems-only'], false);
  // "OK - restart pending" is not OK: its row, and its table, stay. A row with no colour class stays too, even alone in its table.
  await useSettings('{"problems-only":true}');
  await visit('/pending', settingsOrigin);
  assert.deepEqual(await rowShown(), ['fixture-node:none', 'sample-worker:table-row', 'sample-idle:table-row', 'sample-check:table-row']);
  assert.deepEqual(await tableShown(), ['none', 'table', 'table']);
  assert.equal(await barText(), 'Showing 3 of 4 services');
  assert.equal(await marks(), 3); // The pending row and two tables.
  assert.equal(await title(), '(1 not OK) ' + monitTitle);
  await evaluate(box('problems-only') + '.click()');
  assert.equal(await marks(), 0);
  await visit('/other', settingsOrigin);
  await evaluate(box('problems-only') + '.click()');
  assert.deepEqual(await rowShown(), ['fixture-node:none', 'sample-worker:table-row', 'sample-idle:table-row', 'sample-check:none']);
  assert.equal(await barText(), 'Showing 2 of 4 services');
  await visit('/other-only', settingsOrigin); // The switch, stored on by the step above, is still on.
  assert.equal(await evaluate(box('problems-only') + '.checked'), true);
  assert.deepEqual(await rowShown(), ['fixture-node:table-row']);
  assert.deepEqual(await tableShown(), ['table']);
  assert.equal(await barText(), 'Showing 1 of 1 service');
  await useSettings('{"problems-only":true}');
  // Other pages are unaffected with the feature on: no bar, no marks, rows and titles as before.
  for (const path of ['/sample-worker', '/_runtime', '/_viewlog', '/_about', '/missing']) {
    await visit(path, settingsOrigin);
    assert.equal(await evaluate('document.documentElement.getAttribute(' + JSON.stringify(tweakAttr) + ').includes("problems-only")'), true, path);
    assert.equal(await evaluate('document.querySelector("#monit-toolkit-problems")'), null, path);
    assert.equal(await marks(), 0, path);
    assert.equal(await title(), pageTitles[path], path);
    assert.equal(await evaluate('Array.from(document.querySelectorAll("#status-table tr"), r => getComputedStyle(r).display).every(d => d === "table-row")'), true, path);
    assert.equal(await evaluate('window.nativeBefore === (' + nativeSnapshot + ')()'), true, path);
  }
  await evaluate('localStorage.removeItem(' + JSON.stringify(settingsKey) + ')');
  // Narrow viewport: the open panel stays inside it, and scrolls inside itself when the window is short.
  await evaluate(opener + '.click()');
  await command('Emulation.setDeviceMetricsOverride', { width: 375, height: 800, deviceScaleFactor: 1, mobile: false });
  await until('innerWidth === 375');
  const narrow = await evaluate('(() => { const r = ' + panel + '.getBoundingClientRect(); return { left: r.left, right: r.right, width: innerWidth }; })()');
  assert.ok(narrow.left >= 0 && narrow.right <= narrow.width, 'narrow panel ' + JSON.stringify(narrow));
  await command('Emulation.setDeviceMetricsOverride', { width: 375, height: 200, deviceScaleFactor: 1, mobile: false });
  await until('innerHeight === 200');
  assert.equal(await evaluate('(() => { const r = ' + panel + '.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight && ' +
    panel + '.scrollHeight > ' + panel + '.clientHeight && getComputedStyle(' + panel + ').overflowY === "auto"; })()'), true);
  await command('Emulation.clearDeviceMetricsOverride');
  await until('innerWidth !== 375');
  // Corrupt or foreign settings load as defaults, without an exception; known ids with booleans still count.
  for (const [raw, tweaks] of [
    ['not json', defaultTweaks], ['[]', defaultTweaks], ['null', defaultTweaks], ['{"hide-promo":"no","unknown":true}', defaultTweaks],
    ['{"hide-promo":0,"align-columns":null}', defaultTweaks], ['{"hide-promo":false,"unknown":true}', tweaksWithout('hide-promo')],
  ]) {
    await evaluate('localStorage.setItem(' + JSON.stringify(settingsKey) + ', ' + JSON.stringify(raw) + ')');
    await visit('/', settingsOrigin);
    assert.deepEqual(await earlyState(), { theme: 'dark', tweaks, style: true }, raw);
    assert.equal(await evaluate('document.documentElement.getAttribute(' + JSON.stringify(tweakAttr) + ')'), tweaks, raw);
    assert.equal(await evaluate(box('hide-promo') + '.checked'), tweaks === defaultTweaks, raw);
    assert.equal(await evaluate(box('align-columns') + '.checked'), true, raw);
    assert.equal(await evaluate(box('status-pills') + '.checked'), true, raw);
    assert.equal(await evaluate(box('content-width') + '.checked'), true, raw);
    assert.equal(await evaluate(box('compact-rows') + '.checked'), false, raw);
    assert.equal(await evaluate(box('problems-only') + '.checked'), false, raw);
    assert.equal(await evaluate(box('tab-status') + '.checked && ' + box('status-summary') + '.checked && ' + box('log-tail') + '.checked && ' + box('confirm-actions') + '.checked'), true, raw);
  }
  // The off-by-default feature, switched on in stored settings, is on from the first paint.
  await evaluate('localStorage.setItem(' + JSON.stringify(settingsKey) + ', ' + JSON.stringify('{"compact-rows":true}') + ')');
  await visit('/', settingsOrigin);
  assert.deepEqual(await earlyState(), { theme: 'dark', tweaks: compactTweaks, style: true });
  assert.equal(await evaluate(box('compact-rows') + '.checked'), true);
  await evaluate('localStorage.removeItem(' + JSON.stringify(settingsKey) + ')');
  // Confirm risky actions (default on). Real clicks on Monit's own submit buttons; the dialog is seen and answered over DevTools.
  const svcAsks = [['stop', 'Stop sample-worker?'], ['restart', 'Restart sample-worker?'], ['unmonitor', 'Disable monitoring of sample-worker?']];
  await visit('/sample-worker');
  assert.equal(await evaluate(box('confirm-actions') + '.checked'), true, 'on by default');
  assert.equal(await buttonForms('/sample-worker'), true, 'service forms are as served');
  assert.equal(await evaluate('document.querySelectorAll("#buttons form").length'), 5);
  assert.equal(await evaluate('document.querySelector("[data-monit-toolkit]:not(#monit-toolkit-jump, #monit-toolkit-jump *)")'), null, 'nothing of ours is inserted (apart from the jump link: the 380px-high window hides the buttons)');
  for (const [action, message] of svcAsks) {
    await visit('/sample-worker');
    await pressSubmit(action + ' dismissed', goes(action), { ask: message, answer: false, sent: null });
    assert.equal(await evaluate('window.nativeBefore === (' + nativeSnapshot + ')()'), true, action + ' forms untouched after a dismissal');
    assert.equal(await buttonForms('/sample-worker'), true, action + ' forms as served after a dismissal');
    await pressSubmit(action + ' accepted', goes(action), { ask: message, answer: true, sent: bodyFor(action), to: '/sample-worker' });
  }
  for (const action of ['start', 'monitor']) { // Never asked.
    await visit('/sample-worker');
    await pressSubmit(action, goes(action), { ask: null, sent: bodyFor(action), to: '/sample-worker' });
  }
  // The Runtime page: only stopping the web page asks.
  await visit('/_runtime');
  assert.equal(await buttonForms('/_runtime'), true, 'runtime forms are as served');
  const stopWeb = 'Stop the Monit web page? It cannot be started again from the browser.';
  await pressSubmit('runtime stop dismissed', goes('stop'), { ask: stopWeb, answer: false, sent: null });
  assert.equal(await evaluate('window.nativeBefore === (' + nativeSnapshot + ')()'), true, 'runtime forms untouched after a dismissal');
  await pressSubmit('runtime stop accepted', goes('stop'), { ask: stopWeb, answer: true, sent: bodyFor('stop'), to: '/_runtime' });
  await visit('/_runtime');
  await pressSubmit('runtime validate', goes('validate'), { ask: null, sent: bodyFor('validate'), to: '/_runtime' });
  await visit('/_runtime');
  await pressSubmit('runtime view log', '#buttons form[action="_viewlog"] input[type="submit"]', { ask: null, sent: 'securitytoken=fixture-only', to: '/_viewlog' });
  // Read-only variants have no #buttons table: nothing to ask, nothing added.
  for (const path of ['/svc-readonly', '/runtime-readonly']) {
    await visit(path);
    assert.equal(await evaluate('document.querySelector("#buttons, form")'), null, path);
    assert.equal(await evaluate('document.querySelector("[data-monit-toolkit]")'), null, path + ' nothing of ours inserted');
    assert.equal(await evaluate('window.nativeBefore === (' + nativeSnapshot + ')()'), true, path);
  }
  // A form outside #buttons with a hidden stop field is not ours to ask about.
  await visit('/svc-outside');
  await pressSubmit('form outside #buttons', 'input[value="Stop outside"]', { ask: null, sent: bodyFor('stop'), to: '/sample-worker' });
  // A second injection adds no second listener: one click, one dialog (accepted, so a second listener would ask again).
  await visit('/sample-worker');
  await evaluate(source);
  await pressSubmit('second injection', goes('restart'), { ask: 'Restart sample-worker?', answer: true, sent: bodyFor('restart'), to: '/sample-worker' });
  // The panel switch: off at once (no reload, so the listener must really be gone), remembered, back on, reset.
  await visit('/sample-worker', settingsOrigin);
  assert.equal(await evaluate(box('confirm-actions') + '.checked'), true);
  await evaluate(box('confirm-actions') + '.click()');
  assert.equal((await storedSettings())['confirm-actions'], false);
  assert.equal(await evaluate('document.documentElement.getAttribute(' + JSON.stringify(tweakAttr) + ').includes("confirm-actions")'), false);
  await pressSubmit('switched off', goes('stop'), { ask: null, sent: bodyFor('stop'), to: '/sample-worker' });
  await visit('/sample-worker', settingsOrigin);
  assert.equal(await evaluate(box('confirm-actions') + '.checked'), false, 'stays off after a reload');
  assert.equal((await earlyState()).tweaks.includes('confirm-actions'), false);
  await pressSubmit('off after reload', goes('stop'), { ask: null, sent: bodyFor('stop'), to: '/sample-worker' });
  await visit('/sample-worker', settingsOrigin);
  assert.equal(await buttonForms('/sample-worker'), true, 'forms as served with the feature off');
  await evaluate(box('confirm-actions') + '.click()'); // Back on: the dialog returns.
  await pressSubmit('switched back on', goes('stop'), { ask: 'Stop sample-worker?', answer: false, sent: null });
  await evaluate(box('confirm-actions') + '.click()');
  assert.equal(await evaluate(box('confirm-actions') + '.checked'), false);
  await evaluate('document.querySelector("#monit-toolkit-panel button").click()'); // Reset to defaults turns it back on.
  assert.equal(await evaluate(box('confirm-actions') + '.checked'), true);
  await pressSubmit('after reset', goes('stop'), { ask: 'Stop sample-worker?', answer: false, sent: null });
  assert.equal(await stored(settingsKey), null);
  await evaluate('localStorage.removeItem(' + JSON.stringify(settingsKey) + ')');
  // narrow-tables: wide tables scroll inside their own boxes and the footer clears the gear.
  {
    // Tall window: the tables' own scrollbars (15px each here) must not tip the page over into a vertical scrollbar of its own, which would narrow every table by 15px in one measurement and not the other.
    const setView = async (width, height = 2000) => {
      await command('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
      await until('innerWidth === ' + width);
    };
    const setTheme = async dark => { if ((await evaluate(box('theme') + '.checked')) !== dark) await evaluate(box('theme') + '.click()'); };
    const measure = () => evaluate(`(() => {
      const r = el => { const b = el.getBoundingClientRect(); return { left: b.left, right: b.right, top: b.top, width: b.width, height: b.height }; };
      const root = document.documentElement, main = document.querySelector('#main');
      return {
        view: innerWidth, doc: [root.scrollWidth, root.clientWidth], main: [main.scrollWidth, main.clientWidth],
        nav: r(document.querySelector('#nav')), banner: document.querySelector('#header') ? r(document.querySelector('#header')) : null,
        tables: Array.from(document.querySelectorAll('#header-row, #status-table'), t => ({
          display: getComputedStyle(t).display, box: r(t), scroll: t.scrollWidth, client: t.clientWidth, bar: getComputedStyle(t).display === 'block' ? t.offsetHeight - t.clientHeight : 0,
          rows: Array.from(t.rows, row => ({ display: getComputedStyle(row).display, cells: Array.from(row.cells, r) })),
        })),
      };
    })()`);
    // Scroll each table that overflows to both ends and report where its cells end up.
    const reach = () => evaluate(`Array.from(document.querySelectorAll('#header-row, #status-table')).filter(t => t.scrollWidth > t.clientWidth + 1).map(t => {
      const cells = () => Array.from(t.querySelectorAll('th, td'), c => c.getBoundingClientRect());
      t.scrollLeft = 0;
      const first = Math.min(...cells().map(c => c.left)) - t.getBoundingClientRect().left;
      t.scrollLeft = t.scrollWidth;
      const last = Math.max(...cells().map(c => c.right)) - t.getBoundingClientRect().right;
      const max = t.scrollLeft;
      t.scrollLeft = 0;
      return { first, last, max, extent: t.scrollWidth - t.clientWidth };
    })`);
    const near = (a, b, tolerance, what) => assert.ok(Math.abs(a - b) <= tolerance, what + ': ' + a + ' vs ' + b);
    const sameTables = (a, b, label) => {
      assert.equal(a.tables.length, b.tables.length, label);
      a.tables.forEach((t, i) => {
        assert.equal(t.display === 'none', b.tables[i].display === 'none', label + ' table ' + i + ' hidden alike');
        for (const k of ['left', 'top', 'width', 'height']) near(t.box[k], b.tables[i].box[k], 1, label + ' table ' + i + ' ' + k);
        assert.equal(t.rows.length, b.tables[i].rows.length, label);
        t.rows.forEach((row, j) => row.cells.forEach((cell, k) => {
          for (const key of ['left', 'top', 'width', 'height']) near(cell[key], b.tables[i].rows[j].cells[k][key], 1, label + ' table ' + i + ' row ' + j + ' cell ' + k + ' ' + key);
        }));
      });
    };
    const aligned = (m, label) => m.tables.forEach((t, i) => {
      const [head, ...body] = t.rows.filter(row => row.display !== 'none');
      for (const row of body) if (row.cells.length === head.cells.length)
        row.cells.forEach((cell, k) => near(cell.left, head.cells[k].left, 1.5, label + ' table ' + i + ' column ' + k + ' lines up with its header'));
    });
    const narrowOn = 'document.documentElement.getAttribute(' + JSON.stringify(tweakAttr) + ').split(" ").includes("narrow-tables")';
    const pageSets = [['/wide-overview', [1, 2]], ['/wide-svc', [0]], ['/', 'stock'], ['/sample-worker', []]];
    for (const dark of [true, false]) {
      for (const [path, wideSet] of pageSets) {
        const label = 'narrow ' + (dark ? 'dark ' : 'light ') + path;
        await visit(path, settingsOrigin);
        await setTheme(dark);
        await setView(375);
        assert.equal(await evaluate(narrowOn), true, label + ' on by default');
        if (path === '/') {
          for (const width of [320, 375, 412]) {
            await setView(width, 800);
            await evaluate('scrollTo(0, document.documentElement.scrollHeight)');
            assert.equal(await evaluate(`(() => {
              const gear = document.querySelector('#monit-toolkit-settings').getBoundingClientRect();
              const links = [...document.querySelectorAll('#footer a')];
              return links.length > 0 && links.every(a => [...a.getClientRects()].every(r =>
                r.right <= gear.left && document.elementFromPoint((r.left + r.right) / 2, (r.top + r.bottom) / 2) === a));
            })()`), true, label + ' footer links clear of settings at ' + width);
          }
          await evaluate('scrollTo(0, 0)');
          await setView(375);
        }
        const on = await measure();
        await setFeature('narrow-tables', false);
        const off = await measure();
        await setFeature('narrow-tables', true);
        // The stock Program table (five columns) is wide when it makes #main overflow without the feature. When it only just does not fit its own 95% box
        // (natively it sticks out into the 5% margin) it is a borderline table: as a scroll box it scrolls those few pixels instead.
        let wide = wideSet === 'stock' ? [] : wideSet, band = [];
        if (wideSet === 'stock') {
          if (off.main[0] > off.main[1] + 1) wide = [2];
          else if (on.tables[2].scroll > on.tables[2].client + 1) band = [2];
        }
        // Off (0.3.16 behaviour): every table is a table; a wide one widens #main, so the whole page scrolls sideways.
        assert.deepEqual(off.tables.map(t => t.display === 'none' || t.display === 'table'), off.tables.map(() => true), label + ' off: tables are tables');
        if (wide.length) assert.ok(off.main[0] > off.main[1] + 10 || off.doc[0] > off.doc[1] + 10, label + ' the wide fixture overflows #main without the feature: ' + off.main);
        // On: the page does not scroll sideways, the bars stay in the window, and a wide table scrolls in its own box.
        assert.ok(on.doc[0] <= on.doc[1] && on.main[0] <= on.main[1], label + ' no sideways scroll of the page or #main: ' + on.doc + ' / ' + on.main);
        assert.ok(on.nav.left >= -0.5 && on.nav.right <= on.view + 0.5, label + ' top bar inside the window: ' + on.nav.left + '..' + on.nav.right);
        if (on.banner) assert.ok(on.banner.left >= -0.5 && on.banner.right <= on.view + 0.5, label + ' banner inside the window');
        on.tables.forEach((t, i) => {
          if (wide.includes(i)) {
            assert.equal(t.display, 'block', label + ' wide table ' + i + ' is a scroll box');
            assert.ok(t.scroll > t.client + 30, label + ' wide table ' + i + ' has sideways content: ' + t.scroll + ' in ' + t.client);
            assert.ok(t.box.left >= -0.5 && t.box.right <= on.view + 0.5, label + ' wide table ' + i + ' box inside the window');
          } else if (band.includes(i)) assert.ok(t.scroll > t.client && t.scroll - t.client <= on.main[1] * 0.06, label + ' borderline table ' + i + ' scrolls only the 5% margin: ' + t.scroll + ' in ' + t.client);
          else {
            assert.ok(t.scroll <= t.client + 1, label + ' table ' + i + ' fits: ' + t.scroll + ' in ' + t.client);
            // A table that fits gets no scrollbar of its own. (Monit's collapsed 1px cell borders once made the scroll box's inner table 1px too wide: a 15px bar on every status table.)
            assert.equal(t.bar, 0, label + ' table ' + i + ' fits without a scrollbar of its own');
          }
        });
        const reached = await reach();
        assert.equal(reached.length, wide.length + band.length, label + ' tables that scroll');
        for (const t of reached) {
          assert.ok(t.max > 10 && Math.abs(t.max - t.extent) <= 1, label + ' scrolls the whole way: ' + JSON.stringify(t));
          assert.ok(t.first >= -0.5, label + ' first cell reachable at the left end: ' + t.first);
          assert.ok(t.last <= 2, label + ' last cell reachable at the right end: ' + t.last);
        }
        aligned(on, label);
        // A table that fits keeps its size and position, cell by cell. Wide tables are compared in the next step (their scroll box is the same 95% box).
        const fitted = (m, ids) => ({ tables: m.tables.filter((t, i) => !ids.includes(i)) });
        sameTables(fitted(on, [...wide, ...band]), fitted(off, [...wide, ...band]), label + ' fits');
        // Desktop width: nothing changes, so every table is still a table and the same size as with the feature off.
        await setView(1000);
        const deskOn = await measure();
        await setFeature('narrow-tables', false);
        const deskOff = await measure();
        await setFeature('narrow-tables', true);
        assert.deepEqual(deskOn.tables.map(t => t.display), deskOff.tables.map(t => t.display), label + ' desktop display');
        assert.ok(deskOn.tables.every(t => t.display === 'table'), label + ' desktop tables are tables: ' + deskOn.tables.map(t => t.display));
        sameTables(deskOn, deskOff, label + ' desktop');
        await setView(375);
        if (path === '/wide-overview') {
          // Switch combinations: the fitted System table and the wide ones keep their widths and the toggled feature's own effect.
          for (const [id, to] of [['content-width', false], ['align-columns', false], ['status-pills', false], ['compact-rows', true], ['status-summary', false]]) {
            await setFeature(id, to);
            const a = await measure();
            await setFeature('narrow-tables', false);
            const b = await measure();
            await setFeature('narrow-tables', true);
            // Without align-columns the first column is Monit's own 200px (min-width) and the System table needs about 398px, more than the 356px of its box
            // at 375px: it is then a wide table too, and compared with the others in the next step.
            const stuck = id === 'align-columns' ? [...wide, 0] : wide;
            sameTables({ tables: a.tables.filter((t, i) => !stuck.includes(i)) }, { tables: b.tables.filter((t, i) => !stuck.includes(i)) }, label + ' with ' + id + ' ' + to);
            assert.ok(a.main[0] <= a.main[1], label + ' ' + id + ' no sideways scroll');
            await setFeature(id, !to);
          }
          // Summary line stays in the window.
          const summary = await evaluate('(() => { const b = document.querySelector("#monit-toolkit-summary").getBoundingClientRect(); return [b.left, b.right]; })()');
          assert.ok(summary[0] >= -0.5 && summary[1] <= 375.5, label + ' summary inside the window: ' + summary);
          // problems-only wins: hidden tables and rows stay hidden with the feature on; the table it keeps is still a scroll box.
          await setFeature('problems-only', true);
          const hiddenOf = m => m.tables.map(t => [t.display === 'none', t.rows.map(r => r.display === 'none')]);
          const hidingOn = await measure();
          await setFeature('narrow-tables', false);
          const hidingOff = await measure();
          await setFeature('narrow-tables', true);
          assert.deepEqual(hiddenOf(hidingOn), hiddenOf(hidingOff), label + ' problems-only hides the same tables and rows');
          assert.deepEqual(hidingOn.tables.map(t => t.display), ['none', 'block', 'none'], label + ' problems-only: only the Process table is shown');
          assert.deepEqual(hidingOn.tables[1].rows.map(r => r.display === 'none'), [false, false, false, true], label + ' problems-only hides the OK row inside the shown table');
          assert.ok(hidingOn.tables[1].scroll > hidingOn.tables[1].client + 30 && hidingOn.main[0] <= hidingOn.main[1], label + ' shown table still scrolls on its own');
          const bar = await evaluate('(() => { const b = document.querySelector("#monit-toolkit-problems").getBoundingClientRect(); return [b.left, b.right]; })()');
          assert.ok(bar[0] >= -0.5 && bar[1] <= 375.5, label + ' problems bar inside the window: ' + bar);
          await setFeature('problems-only', false);
        }
        if (path === '/wide-svc') {
          // The jump link, on a tall variant of the wide page, sits inside the window and still brings the buttons into view.
        }
        await evaluate('localStorage.removeItem(' + JSON.stringify(settingsKey) + ')');
      }
      // Jump link on a tall wide service page.
      await command('Emulation.clearDeviceMetricsOverride'); // The link is made only if the buttons start below the window.
      await until('innerHeight < 700');
      await visit('/wide-svc-tall', settingsOrigin);
      await setTheme(dark);
      await setView(375, 800);
      const jump = await evaluate('(() => { const b = document.querySelector("#monit-toolkit-jump a").getBoundingClientRect(); return [b.left, b.right]; })()');
      assert.ok(jump[0] >= 0 && jump[1] <= 375.5, 'narrow jump link inside the window: ' + jump);
      await command('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
      await evaluate('document.querySelector("#monit-toolkit-jump a").click()');
      await until('(() => { const b = document.querySelector("#buttons").getBoundingClientRect(); return b.top >= 0 && b.bottom <= innerHeight; })()');
      await command('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] });
      assert.equal(await evaluate('document.documentElement.scrollWidth <= document.documentElement.clientWidth'), true, 'tall wide page does not scroll sideways');
    }
    // Panel switch, early attribute, persistence, Reset.
    await visit('/wide-overview', settingsOrigin);
    await setTheme(true);
    await setView(375);
    assert.equal(await evaluate(box('narrow-tables') + '.checked'), true, 'on by default');
    assert.equal(await evaluate('getComputedStyle(document.querySelector("#header-row:nth-of-type(2)")).display'), 'block');
    await evaluate(box('narrow-tables') + '.click()');
    assert.equal((await storedSettings())['narrow-tables'], false);
    assert.equal(await evaluate('Array.from(document.querySelectorAll("#header-row"), t => getComputedStyle(t).display).join()'), 'table,table,table', 'off at once');
    await visit('/wide-overview', settingsOrigin);
    assert.equal((await earlyState()).tweaks.includes('narrow-tables'), false, 'off before the first paint after a reload');
    assert.equal(await evaluate(box('narrow-tables') + '.checked'), false);
    await setView(375);
    assert.equal(await evaluate('document.querySelector("#main").scrollWidth > document.querySelector("#main").clientWidth'), true, 'off: 0.3.16 behaviour at 375px');
    await evaluate(box('narrow-tables') + '.click()');
    assert.equal(await evaluate('getComputedStyle(document.querySelectorAll("#header-row")[1]).display'), 'block', 'back on');
    await evaluate(box('narrow-tables') + '.click()');
    await evaluate('document.querySelector("#monit-toolkit-panel button").click()'); // Reset turns it back on.
    assert.equal(await evaluate(box('narrow-tables') + '.checked'), true);
    assert.equal(await evaluate('getComputedStyle(document.querySelectorAll("#header-row")[1]).display'), 'block', 'Reset turns it on');
    assert.equal(await stored(settingsKey), null);
    await visit('/wide-overview', settingsOrigin);
    assert.equal((await earlyState()).tweaks.includes('narrow-tables'), true, 'on before the first paint');
    await command('Emulation.clearDeviceMetricsOverride');
    await until('innerWidth !== 375');
    await evaluate('localStorage.removeItem(' + JSON.stringify(settingsKey) + ')');
  }
  // sticky-bar: the top bar stays at the top of the window while the page scrolls; nothing else about the layout moves.
  {
    const setView = async (width, height) => {
      await command('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
      await until('innerWidth === ' + width + ' && innerHeight === ' + height);
    };
    const setTheme = async dark => { if ((await evaluate(box('theme') + '.checked')) !== dark) await evaluate(box('theme') + '.click()'); };
    // Everything that must not move when the feature is switched, measured at scroll position 0, in page coordinates.
    const layout = () => evaluate(`(() => {
      const r = el => { const b = el.getBoundingClientRect(); return [b.left + scrollX, b.top + scrollY, b.width, b.height]; };
      const q = s => document.querySelector(s);
      return { page: [document.documentElement.scrollHeight, document.documentElement.scrollWidth], footer: r(q('#footer')), nav: r(q('#nav')),
        items: Array.from(document.querySelectorAll('#header, #header-row, #status-table, #buttons, textarea, h2, center'), r) };
    })()`);
    const mainStyle = () => evaluate('(() => { const s = getComputedStyle(document.querySelector("#main")); return [s.overflowX, s.overflowY, s.display, s.position, getComputedStyle(document.querySelector("#nav")).position].join(); })()');
    const sameLayout = (a, b, label) => {
      assert.deepEqual(a.page, b.page, label + ' document size');
      for (const [name, x, y] of [['footer', a.footer, b.footer], ['top bar', a.nav, b.nav], ...a.items.map((item, i) => ['content item ' + i, item, b.items[i]])])
        x.forEach((v, i) => assert.ok(Math.abs(v - y[i]) <= 0.5, label + ' ' + name + ' [left, top, width, height][' + i + '] ' + v + ' vs ' + y[i]));
      assert.equal(a.items.length, b.items.length, label);
    };
    const bar = () => evaluate('(() => { const b = document.querySelector("#nav").getBoundingClientRect(); return { top: b.top, bottom: b.bottom, left: b.left, right: b.right }; })()');
    const opaque = colour => { const m = colour.match(/^rgba?\(([^)]*)\)$/); const parts = m[1].split(/[ ,\/]+/).filter(Boolean); return parts.length === 3 || Number(parts[3]) === 1; };
    const pages2 = [['/tall-overview', true], ['/svc-tall', true], ['/tall-svc-clear', true], ['/tall-log', true], ['/', false], ['/sample-worker', false], ['/_viewlog', false], ['/_runtime', false]];
    for (const dark of [true, false]) {
      for (const [path, tall] of pages2) {
        const label = 'sticky ' + (dark ? 'dark ' : 'light ') + path;
        await command('Emulation.clearDeviceMetricsOverride');
        await visit(path, settingsOrigin);
        await setTheme(dark);
        await setView(1300, tall ? 700 : 900); // Wide enough that nothing overflows #main: the 120-column log box is 993px in light mode.
        assert.equal(await evaluate(box('sticky-bar') + '.checked'), false, label + ' off by default');
        const off = await layout();
        const nativeMain = await mainStyle();
        assert.equal(nativeMain, 'auto,auto,block,static,static', label + ' off: Monit\'s own overflow, display and position: ' + nativeMain);
        await setFeature('sticky-bar', true);
        assert.equal(await mainStyle(), 'visible,visible,flow-root,static,sticky', label + ' on');
        const on = await layout();
        sameLayout(on, off, label + ' layout at scroll 0');
        if (!tall) {
          // A short page: the footer still sits at the bottom of the window, as without the feature.
          const bottom = on.footer[1] + on.footer[3];
          assert.ok(on.page[0] <= 900 + 16 && Math.abs(bottom - on.page[0]) <= 12, label + ' footer at the bottom of a short page: footer ends at ' + bottom + ' of ' + on.page[0]);
        } else {
          await evaluate('scrollTo(0, 600)');
          const stuck = await bar();
          assert.ok(Math.abs(stuck.top) <= 0.5 && await evaluate('scrollY') === 600, label + ' bar at the top after scrolling 600px: ' + JSON.stringify(stuck));
          const navColour = await style('#nav', 'backgroundColor');
          assert.ok(opaque(navColour), label + ' bar background is opaque: ' + navColour);
          assert.equal(await style('#nav', 'opacity'), '1', label);
          // The bar is the topmost thing at its own middle, with page content passing underneath it.
          const stack = await evaluate(`(() => { const b = document.querySelector('#nav').getBoundingClientRect(); const x = (b.left + b.right) / 2, y = (b.top + b.bottom) / 2;
            return document.elementsFromPoint(x, y).map(el => el.closest('#nav') ? 'nav' : el.closest('#header-row, #status-table, textarea, #header') ? 'content' : el.closest('#monit-toolkit-settings, #monit-toolkit-panel') ? 'ours' : 'other'); })()`);
          assert.equal(stack[0], 'nav', label + ' bar is on top at its middle: ' + stack);
          assert.ok(stack.includes('content'), label + ' content really passes under the bar: ' + stack);
          // Below the toolkit's gear and panel: numeric stacking, and a window short enough for the open panel to cross the bar.
          const z = await evaluate('[getComputedStyle(document.querySelector("#nav")).zIndex, getComputedStyle(document.querySelector("#monit-toolkit-panel")).zIndex, getComputedStyle(document.querySelector("#monit-toolkit-settings")).zIndex].map(Number)');
          assert.ok(z[0] > 0 && z[0] < z[1] && z[0] < z[2], label + ' bar stacks below the panel and gear: ' + z);
          if (path === '/svc-tall') {
            await setView(1300, 300);
            await evaluate(opener + '.click()');
            const hit = await evaluate('(() => { const p = document.querySelector("#monit-toolkit-panel").getBoundingClientRect(); const el = document.elementFromPoint(p.left + 20, 20); return [p.top, !!el.closest("#monit-toolkit-panel")]; })()');
            assert.ok(hit[0] < 40 && hit[1] === true, label + ' the open panel is above the bar where they overlap: ' + hit);
            await evaluate(opener + '.click()');
            await setView(1300, 700);
          }
          // A scroll target is not hidden under the bar (scroll-padding), here the buttons or the textarea at the start edge.
          const target = path === '/tall-overview' ? '#header-row:nth-of-type(3)' : path === '/tall-log' ? 'textarea' : '#buttons';
          const targetBelowBar = async what => {
            await evaluate('document.querySelector(' + JSON.stringify(target) + ').scrollIntoView({ block: "start", behavior: "instant" })');
            const placed = await evaluate('(() => { const b = document.querySelector(' + JSON.stringify(target) + ').getBoundingClientRect(); return { top: b.top, bottom: b.bottom }; })()');
            const here = await bar();
            assert.ok(placed.top >= here.bottom - 0.5, label + what + ' scroll target starts below the bar: target ' + JSON.stringify(placed) + ' bar ' + JSON.stringify(here));
            return here;
          };
          const barNow = await targetBelowBar('');
          if (path === '/svc-tall' || path === '/tall-overview') { // A phone-width window wraps the bar's text onto more lines, so it is taller.
            await setView(375, 700);
            await targetBelowBar(' at 375px');
            await setView(1300, 700);
            await evaluate('scrollTo(0, 600)');
          }
          if (path === '/tall-overview') {
            // Keyboard focus: a link half hidden under the bar is scrolled out from under it when Tab moves focus to it.
            const links = '#header-row a';
            await evaluate(`(() => { const a = document.querySelectorAll(${JSON.stringify(links)}); a[20].focus({ preventScroll: true }); const b = document.querySelector('#nav').getBoundingClientRect();
              scrollTo(0, a[21].getBoundingClientRect().top + scrollY - b.height / 2); })()`);
            await key('Tab', 'Tab', 9);
            const link = await evaluate('(() => { const a = document.querySelectorAll(' + JSON.stringify(links) + '); const b = document.activeElement.getBoundingClientRect(); return { same: document.activeElement === a[21], top: b.top, bottom: b.bottom }; })()');
            assert.equal(link.same, true, label + ' Tab moved focus to the next link');
            assert.ok(link.top >= barNow.bottom - 0.5 && link.bottom <= 700, label + ' focused link is below the bar and inside the window: ' + JSON.stringify(link) + ' bar ' + barNow.bottom);
          }
          await evaluate('scrollTo(0, 0)');
        }
        await setFeature('sticky-bar', false);
        assert.equal(await mainStyle(), nativeMain, label + ' off again: Monit\'s own values');
        sameLayout(await layout(), off, label + ' off again');
        await evaluate('localStorage.removeItem(' + JSON.stringify(settingsKey) + ')');
      }
      // The jump link's target: the buttons end up fully visible below the bar (window of the suite's normal size, so the link exists).
      await command('Emulation.clearDeviceMetricsOverride');
      await visit('/svc-tall', settingsOrigin);
      await setTheme(dark);
      await setFeature('sticky-bar', true);
      await command('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
      await evaluate('document.querySelector("#monit-toolkit-jump a").click()');
      await until('(() => { const b = document.querySelector("#buttons").getBoundingClientRect(); return b.top > 0 && b.bottom <= innerHeight; })()');
      const jumped = await evaluate('document.querySelector("#buttons").getBoundingClientRect().top');
      assert.ok(jumped >= (await bar()).bottom, 'sticky ' + (dark ? 'dark' : 'light') + ' the jump link leaves the buttons below the bar: ' + jumped);
      await command('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] });
      await setFeature('sticky-bar', false);
      await evaluate('localStorage.removeItem(' + JSON.stringify(settingsKey) + ')');
      // Wide content is never cut off: with Narrow-window tables off, the page scrolls sideways far enough to reach every cell.
      for (const path of ['/wide-overview', '/wide-svc']) {
        const label = 'sticky wide ' + (dark ? 'dark ' : 'light ') + path;
        await visit(path, settingsOrigin);
        await setTheme(dark);
        await setView(375, 800);
        await setFeature('narrow-tables', false);
        await setFeature('sticky-bar', true);
        assert.equal(await style('#main', 'overflowX'), 'visible', label);
        const reach = await evaluate(`(() => {
          const cells = () => Array.from(document.querySelectorAll('#header-row td, #header-row th, #status-table td, #status-table th'), c => c.getBoundingClientRect());
          const root = document.documentElement;
          scrollTo(0, 0);
          const first = Math.min(...cells().map(c => c.left));
          scrollTo(root.scrollWidth, 0);
          const last = Math.max(...cells().map(c => c.right));
          const out = { first, last, sx: scrollX, wide: root.scrollWidth, view: innerWidth };
          scrollTo(0, 0);
          return out;
        })()`);
        assert.ok(reach.wide > reach.view + 300 && reach.sx > 300, label + ' the page scrolls sideways: ' + JSON.stringify(reach));
        assert.ok(reach.first >= 0 && reach.last <= reach.view + 0.5, label + ' every cell can be scrolled into view: ' + JSON.stringify(reach));
        await evaluate('scrollTo(300, 400)');
        assert.ok(Math.abs((await bar()).top) <= 0.5, label + ' the bar still sticks at the top when scrolled sideways too');
        await evaluate('localStorage.removeItem(' + JSON.stringify(settingsKey) + ')');
      }
    }
    // Panel switch, early attribute, persistence, Reset.
    await command('Emulation.clearDeviceMetricsOverride');
    await visit('/svc-tall', settingsOrigin);
    await setTheme(true);
    assert.equal(await evaluate(box('sticky-bar') + '.checked'), false, 'off by default');
    assert.equal((await earlyState()).tweaks.includes('sticky-bar'), false);
    await evaluate(box('sticky-bar') + '.click()');
    assert.equal((await storedSettings())['sticky-bar'], true);
    assert.equal(await evaluate('getComputedStyle(document.querySelector("#nav")).position'), 'sticky', 'on at once');
    await visit('/svc-tall', settingsOrigin);
    assert.equal((await earlyState()).tweaks.includes('sticky-bar'), true, 'on before the first paint after a reload');
    assert.equal(await evaluate('window.navBefore'), 'sticky', 'the bar rule is already in force when the page has been parsed, before the script\'s ready phase');
    assert.equal(await evaluate(box('sticky-bar') + '.checked'), true);
    await evaluate(box('sticky-bar') + '.click()');
    assert.equal(await evaluate('getComputedStyle(document.querySelector("#nav")).position'), 'static', 'off at once');
    assert.equal(await style('#main', 'overflowX'), 'auto');
    await evaluate(box('sticky-bar') + '.click()');
    await evaluate('document.querySelector("#monit-toolkit-panel button").click()'); // Reset turns it off.
    assert.equal(await evaluate(box('sticky-bar') + '.checked'), false);
    assert.equal(await evaluate('getComputedStyle(document.querySelector("#nav")).position'), 'static', 'Reset turns it off');
    assert.equal(await stored(settingsKey), null);
    await visit('/svc-tall', settingsOrigin);
    assert.equal(await evaluate('window.navBefore'), 'static', 'off before the first paint after Reset');
    await evaluate('localStorage.removeItem(' + JSON.stringify(settingsKey) + ')');
  }
  // wall-mode: on the overview the bars go and the text grows; Escape leaves it; every other page is left alone.
  {
    const noteSel = '#monit-toolkit-wall-note';
    const setView = async (width, height) => {
      await command('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
      await until('innerWidth === ' + width + ' && innerHeight === ' + height);
    };
    const setTheme = async dark => { if ((await evaluate(box('theme') + '.checked')) !== dark) await evaluate(box('theme') + '.click()'); };
    const shown = selector => evaluate('(() => { const e = document.querySelector(' + JSON.stringify(selector) + '); return e ? getComputedStyle(e).display : null; })()');
    const size = selector => evaluate('parseFloat(getComputedStyle(document.querySelector(' + JSON.stringify(selector) + ')).fontSize)');
    const sizes = async () => ({ td: await size('#header-row td'), th: await size('#header-row th'), summary: await size('#monit-toolkit-summary'),
      bar: await size('#monit-toolkit-problems'), barButton: await size('#monit-toolkit-problems button') });
    const bars = async () => [await shown('#nav'), await shown('#footer')];
    const note = () => evaluate('(() => { const n = document.querySelector("#monit-toolkit-wall-note"); return n ? { text: n.textContent, role: n.getAttribute("role"), ours: n.hasAttribute("data-monit-toolkit"), count: document.querySelectorAll("#monit-toolkit-wall-note").length } : null; })()');
    const keyListeners = () => evaluate('window.keyListeners');
    const isOn = () => evaluate('document.documentElement.getAttribute(' + JSON.stringify(tweakAttr) + ').split(" ").includes("wall-mode")');
    const noteText = 'Wall display mode. Press Escape to leave.';
    for (const dark of [true, false]) {
      const label = 'wall ' + (dark ? 'dark' : 'light');
      await command('Emulation.clearDeviceMetricsOverride');
      await visit('/', settingsOrigin);
      await setTheme(dark);
      await setView(1400, 900);
      assert.equal(await evaluate(box('wall-mode') + '.checked'), false, label + ' off by default');
      await setFeature('problems-only', true); // So there is a problems bar to measure.
      const base = await sizes();
      assert.deepEqual(await bars(), ['table', 'block'], label + ' bars as Monit drew them');
      const bannerBefore = await shown('#header');
      const titleBefore = await evaluate('document.title');
      const summaryBefore = await evaluate('document.querySelector("#monit-toolkit-summary").textContent');
      const rowsBefore = await evaluate('Array.from(document.querySelectorAll("#header-row tr"), tr => getComputedStyle(tr).display).join()');
      const listenersBefore = await keyListeners();
      assert.equal(await note(), null, label + ' no notice before');
      // Switched on from the panel: the bars go at once, the text grows, the notice appears.
      await setFeature('wall-mode', true);
      assert.equal(await isOn(), true);
      assert.deepEqual(await bars(), ['none', 'none'], label + ' top bar and footer are not displayed');
      assert.equal(await shown('#header'), bannerBefore, label + ' the banner stays');
      const big = await sizes();
      for (const k of Object.keys(base)) assert.ok(big[k] >= base[k] * 1.25, label + ' ' + k + ' text is at least 1.25 times as large: ' + base[k] + ' -> ' + big[k]);
      // Monit's body line height is fixed at 20px: the larger text needs a larger line height too, or a cell that wraps ("Exit value") draws its lines over each other.
      const ratios = await evaluate(`(() => { const r = s => { const c = getComputedStyle(document.querySelector(s)); return parseFloat(c.lineHeight) / parseFloat(c.fontSize); }; return { td: r('#header-row td'), th: r('#header-row th') }; })()`);
      assert.ok(ratios.td >= 1.15 && ratios.th >= 1.15, label + ' lines of wrapped cells do not overlap (line height at least 1.15 times the text size): ' + JSON.stringify(ratios));
      assert.deepEqual(await note(), { text: noteText, role: 'status', ours: true, count: 1 }, label + ' notice');
      assert.equal(await keyListeners(), listenersBefore + 1, label + ' one keydown listener added');
      assert.equal(await evaluate('document.title'), titleBefore, label + ' tab title unchanged');
      assert.equal(await evaluate('document.querySelector("#monit-toolkit-summary").textContent'), summaryBefore, label + ' summary text unchanged');
      assert.equal(await evaluate('document.querySelector("#monit-toolkit-problems").textContent'), 'Showing 2 of 4 services' + 'Show all', label + ' problems bar text unchanged');
      assert.equal(await evaluate('Array.from(document.querySelectorAll("#header-row tr"), tr => getComputedStyle(tr).display).join()'), rowsBefore, label + ' problems-only hides the same rows and tables');
      assert.equal(rowsBefore.includes('none'), true, label + ' (problems-only does hide something)');
      // The gear stays: displayed, inside the window, opens the panel with a real click; the panel's Dark mode box still switches the theme.
      const gear = await evaluate('(() => { const g = document.querySelector("#monit-toolkit-settings"), r = g.getBoundingClientRect(), s = getComputedStyle(g); return { display: s.display, visibility: s.visibility, inside: r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight && r.width > 16 }; })()');
      assert.deepEqual(gear, { display: 'flex', visibility: 'visible', inside: true }, label + ' gear');
      await click('#monit-toolkit-settings');
      assert.equal(await panelOpen(), true, label + ' the gear opens the panel');
      assert.equal(await evaluate('(() => { const r = document.querySelector("#monit-toolkit-panel").getBoundingClientRect(); return r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight; })()'), true, label + ' panel inside the window');
      await evaluate(box('theme') + '.click()');
      assert.equal(await evaluate('document.documentElement.getAttribute("data-monit-toolkit-theme")'), dark ? 'light' : 'dark', label + ' the panel switches the theme');
      assert.deepEqual(await bars(), ['none', 'none'], label + ' still hidden in the other theme');
      await evaluate(box('theme') + '.click()');
      assert.equal(await evaluate('document.documentElement.getAttribute("data-monit-toolkit-theme")'), dark ? 'dark' : 'light');
      // Escape with the panel open only closes the panel (focus is in a panel checkbox here: an input).
      await key('Escape', 'Escape', 27);
      assert.equal(await panelClosed(), true, label + ' Escape closes the panel');
      assert.equal(await isOn(), true, label + ' ... and does not leave wall mode');
      assert.equal((await storedSettings())['wall-mode'], true);
      assert.deepEqual(await bars(), ['none', 'none']);
      // The same with the focus on a button inside the open panel (not a field): the key is not swallowed by the "field" rule.
      await click('#monit-toolkit-settings');
      assert.equal(await panelOpen(), true);
      await evaluate('document.querySelector("#monit-toolkit-panel button").focus()');
      await key('Escape', 'Escape', 27);
      assert.equal(await panelClosed(), true, label + ' Escape on a panel button closes the panel');
      assert.equal(await isOn(), true, label + ' ... and does not leave wall mode');
      // Keys typed in a field are ignored, with the panel closed.
      await evaluate(`(() => { for (const tag of ['input', 'textarea', 'select']) { const el = document.createElement(tag); el.id = 'wall-probe-' + tag; document.body.append(el); } })()`);
      for (const tag of ['input', 'textarea', 'select']) {
        await evaluate('document.querySelector("#wall-probe-' + tag + '").focus()');
        await key('Escape', 'Escape', 27);
        assert.equal(await isOn(), true, label + ' Escape typed in a ' + tag + ' is ignored');
      }
      await evaluate('document.querySelectorAll("[id^=wall-probe-]").forEach(el => el.remove()); document.activeElement.blur()');
      // Escape with the panel closed leaves wall mode: stored, box unchecked, bars back, notice and listener gone.
      await key('Escape', 'Escape', 27);
      assert.equal(await isOn(), false, label + ' Escape leaves wall mode');
      assert.equal((await storedSettings())['wall-mode'], false);
      assert.equal(await evaluate(box('wall-mode') + '.checked'), false, label + ' box unchecked');
      assert.deepEqual(await bars(), ['table', 'block'], label + ' bars back at once');
      assert.equal(await note(), null, label + ' notice removed');
      assert.equal(await keyListeners(), listenersBefore, label + ' keydown listener removed');
      const small = await sizes();
      assert.deepEqual(small, base, label + ' text back to its normal size');
      await evaluate('localStorage.removeItem(' + JSON.stringify(settingsKey) + ')');
    }
    // The notice goes by itself after about four seconds, and cleanup by the switch (not Escape) leaves nothing behind.
    await command('Emulation.clearDeviceMetricsOverride');
    await visit('/', settingsOrigin);
    await setTheme(true);
    const before = await keyListeners();
    const t0 = Date.now();
    await evaluate(box('wall-mode') + '.click()');
    assert.notEqual(await note(), null);
    await delay(2500);
    assert.notEqual(await note(), null, 'the notice is still there after 2.5s');
    for (let i = 0; i < 100 && (await note()) !== null; i++) await delay(50);
    const lasted = Date.now() - t0;
    assert.equal(await note(), null, 'the notice is gone');
    assert.ok(lasted >= 3500 && lasted <= 5500, 'the notice lasts about four seconds: ' + lasted + 'ms');
    assert.equal(await keyListeners(), before + 1, 'the listener stays while the feature is on');
    await evaluate(box('wall-mode') + '.click()');
    assert.equal(await keyListeners(), before, 'switching off from the panel removes the listener');
    await evaluate(box('wall-mode') + '.click()');
    await evaluate(box('wall-mode') + '.click()'); // Off again before the timer ends: notice removed with it.
    assert.equal(await note(), null, 'cleanup removes the notice');
    assert.equal(await keyListeners(), before);
    await delay(300);
    await evaluate('document.querySelector("#monit-toolkit-panel button").click()'); // Reset: stored settings gone.
    assert.equal(await stored(settingsKey), null);
    await key('Escape', 'Escape', 27); // With the feature off nothing may listen: nothing is written.
    assert.equal(await stored(settingsKey), null, 'no listener is left behind once the feature is off');
    // Reload with it on: the early attribute has it, the bars are already hidden when the page has been parsed, and no notice shows.
    await evaluate(box('wall-mode') + '.click()');
    for (const dark of [true, false]) {
      await setTheme(dark);
      await visit('/', settingsOrigin);
      assert.equal((await earlyState()).tweaks.includes('wall-mode'), true, 'early attribute includes wall-mode');
      assert.deepEqual(await evaluate('window.barsBefore'), ['none', 'none'], 'bar and footer already hidden before the script\'s ready phase');
      assert.equal(await note(), null, 'no notice after a reload');
      await delay(300);
      assert.equal(await note(), null, 'no notice shortly after a reload either');
      assert.equal(await evaluate(box('wall-mode') + '.checked'), true);
      assert.deepEqual(await bars(), ['none', 'none']);
    }
    // Wall mode with the other layout features: nothing is undone.
    await setView(1920, 900);
    await setFeature('sticky-bar', true);
    await setFeature('compact-rows', true);
    await setFeature('problems-only', true);
    assert.deepEqual(await bars(), ['none', 'none'], 'with sticky-bar: still hidden');
    assert.equal(await style('#header-row td', 'paddingTop'), '2px', 'with compact-rows: padding as compact rows has it');
    assert.equal(await evaluate('Array.from(document.querySelectorAll("#header-row"), t => getComputedStyle(t).display).join()'), 'none,table,none', 'problems-only still hides the OK tables');
    assert.ok(await evaluate('Array.from(document.querySelectorAll("#header-row"), t => t.getBoundingClientRect().width).every(w => w === 0 || w <= 1400.5)'), 'content-width still caps the tables');
    await setView(375, 800);
    assert.equal(await evaluate('getComputedStyle(document.querySelectorAll("#header-row")[1]).display'), 'block', 'narrow-tables still makes the table a scroll box');
    assert.equal(await evaluate('document.querySelector("#main").scrollWidth <= document.querySelector("#main").clientWidth'), true, 'no sideways scroll of #main at 375px');
    await setFeature('sticky-bar', false);
    await setFeature('compact-rows', false);
    await setFeature('problems-only', false);
    // Every other page keeps its top bar and footer with the feature on, and Escape does not switch it off there.
    await command('Emulation.clearDeviceMetricsOverride');
    for (const path of ['/sample-worker', '/_runtime', '/_viewlog', '/_about', '/missing', '/bad']) {
      await visit(path, settingsOrigin);
      assert.equal((await earlyState()).tweaks.includes('wall-mode'), true, path + ' feature is on here');
      const nav = await shown('#nav'), footer = await shown('#footer');
      if (path === '/_about' || path === '/missing' || path === '/bad') assert.deepEqual([nav, footer], [null, null], path + ' has no bars of its own');
      else assert.deepEqual([nav, footer], ['table', 'block'], path + ' keeps its top bar and footer');
      assert.equal(await shown('#monit-toolkit-wall-note'), null, path + ' no notice');
      const listeners = await keyListeners();
      if (path === '/_viewlog') {
        await evaluate('document.querySelector("textarea").focus()');
        await key('Escape', 'Escape', 27);
        assert.equal(await isOn(), true, path + ' Escape in the log text area does nothing');
        await evaluate('document.activeElement.blur()');
      }
      await key('Escape', 'Escape', 27);
      assert.equal(await isOn(), true, path + ' Escape does not switch it off');
      assert.equal((await storedSettings())['wall-mode'], true, path);
      assert.equal(await evaluate('document.title === ' + JSON.stringify(pageTitles[path])), true, path + ' tab title');
      await evaluate(opener + '.click()'); // With the panel open, and then closed with Escape, still on.
      await key('Escape', 'Escape', 27);
      assert.equal(await isOn(), true, path);
      assert.equal(await keyListeners(), listeners, path + ' no extra listener');
    }
    // Panel Escape on the overview, from the opener with the panel closed, and Reset.
    await visit('/', settingsOrigin);
    await evaluate(opener + '.click()');
    await key('Escape', 'Escape', 27);
    assert.equal(await isOn(), true, 'overview: the Escape that closed the panel did not leave wall mode');
    await evaluate('document.querySelector("#monit-toolkit-panel button").click()');
    assert.equal(await isOn(), false, 'Reset turns it off');
    assert.equal(await evaluate(box('wall-mode') + '.checked'), false);
    assert.deepEqual(await bars(), ['table', 'block']);
    assert.equal(await stored(settingsKey), null);
    await visit('/', settingsOrigin);
    assert.equal((await earlyState()).tweaks.includes('wall-mode'), false, 'off after Reset and a reload');
    assert.deepEqual(await evaluate('window.barsBefore'), ['table', 'block']);
    await evaluate('localStorage.removeItem(' + JSON.stringify(settingsKey) + ')');
  }
  // refresh-countdown: a quiet label with the load time and the time to Monit's next reload. Read-only: the refresh tag is never touched.
  // The clock is the test's own (clockBase, clockZone); time is moved on with window.clockSkew, which shifts Date and performance.now.
  {
    const labelSel = '#monit-toolkit-refresh';
    const labelText = () => evaluate('document.querySelector("#monit-toolkit-refresh")?.textContent ?? null');
    const timers = () => evaluate('window.intervals.size');
    const skewBy = ms => evaluate('window.clockSkew += ' + ms);
    const loadStart = () => evaluate('performance.getEntriesByType("navigation")[0].loadEventStart');
    const clockOf = (ms, zone = clockZone) => { // hh:mm:ss on a 24-hour clock in the zone.
      const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', hour: '2-digit', minute: '2-digit', second: '2-digit' })
        .formatToParts(ms).map(part => [part.type, part.value]));
      return parts.hour + ':' + parts.minute + ':' + parts.second;
    };
    const shape = /^Updated (\d\d:\d\d:\d\d) \u00b7 next in (\d+) s$/;
    const seen = async what => {
      const text = await labelText();
      const found = shape.exec(text);
      assert.ok(found, what + ': label text ' + JSON.stringify(text));
      return { stamp: found[1], left: Number(found[2]) };
    };
    const labelUp = () => until('document.readyState === "complete" && document.querySelector("#monit-toolkit-refresh") !== null');
    const settled = async () => { await until('document.readyState === "complete"'); await delay(200); }; // Past the load event and the ready phase.
    const metaIntact = path => evaluate('Array.from(document.querySelectorAll("meta[http-equiv]"), m => m.outerHTML).join() === Array.from(new DOMParser().parseFromString(' +
      JSON.stringify(pages.get(path)) + ', "text/html").querySelectorAll("meta[http-equiv]"), m => m.outerHTML).join() && window.nativeBefore === (' + nativeSnapshot + ')()');
    const setView = async (width, height) => {
      await command('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
      await until('innerWidth === ' + width + ' && innerHeight === ' + height);
    };
    const overlap = (a, b) => Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) * Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
    const boxOf = selector => evaluate('(() => { const b = document.querySelector(' + JSON.stringify(selector) + ').getBoundingClientRect(); return { left: b.left, right: b.right, top: b.top, bottom: b.bottom }; })()');
    const seed = on => evaluate('localStorage.setItem(' + JSON.stringify(settingsKey) + ', ' + JSON.stringify(JSON.stringify({ 'refresh-countdown': on })) + ')');
    await command('Emulation.clearDeviceMetricsOverride');
    await visit('/', settingsOrigin);
    await evaluate('localStorage.removeItem(' + JSON.stringify(settingsKey) + ')');
    await visit('/', settingsOrigin);

    // Off by default: no label, no timer, not in the early attribute; the clock the pages run on is the test's.
    assert.equal(await evaluate(box('refresh-countdown') + '.checked'), false, 'off by default');
    assert.equal((await earlyState()).tweaks.includes('refresh-countdown'), false);
    assert.equal(await labelText(), null);
    assert.equal(await timers(), 0);
    assert.equal(await evaluate('new Date().getFullYear() + "-" + new Date().getMonth() + "-" + new Date().getDate() + " " + new Date().getHours() + " " + Intl.DateTimeFormat().resolvedOptions().timeZone'), '2026-11-11 14 ' + clockZone, 'the page clock is the test clock');

    // Switched on from the panel some time after the page loaded: the true remaining time, not a fresh interval.
    await settled();
    await skewBy(20000);
    await setFeature('refresh-countdown', true);
    await labelUp();
    const start = await loadStart();
    let now = await seen('switched on mid-page');
    assert.ok(now.left >= 30 && now.left <= 40, 'about 20 s have passed since the load, so about 40 s remain, not 60: ' + now.left);
    assert.ok([clockOf(clockBase + start - 1), clockOf(clockBase + start), clockOf(clockBase + start + 1)].includes(now.stamp), 'the time shown is when the page loaded: ' + now.stamp + ' for a load at ' + start + ' ms');
    assert.equal(await timers(), 1, 'one timer while the countdown runs');
    assert.equal(await evaluate('document.querySelectorAll("#monit-toolkit-refresh").length'), 1);
    assert.equal(await metaIntact('/'), true, 'the refresh tag and all native markup are as served');
    // Time passes: the number falls, the load time stays.
    await skewBy(30000);
    await until('(() => { const m = /next in (\\d+) s/.exec(document.querySelector("#monit-toolkit-refresh").textContent); return m && Number(m[1]) <= 12; })()');
    const later = await seen('30 s later');
    assert.ok(later.left < now.left - 25 && later.left >= 0, 'the countdown fell: ' + now.left + ' -> ' + later.left);
    assert.equal(later.stamp, now.stamp, 'the load time does not change');
    // It reaches zero, reads "next: now" and never goes below.
    await skewBy(60000);
    await until('document.querySelector("#monit-toolkit-refresh").textContent.endsWith("next: now")');
    assert.equal(await labelText(), 'Updated ' + now.stamp + ' \u00b7 next: now');
    await skewBy(3600000);
    await delay(2300); // Two more ticks.
    assert.equal(await labelText(), 'Updated ' + now.stamp + ' \u00b7 next: now', 'never negative, however late');
    assert.equal(await metaIntact('/'), true);
    await setFeature('refresh-overdue', true);
    assert.equal(await labelText(), 'Refresh overdue · ' + now.stamp);
    assert.equal(await timers(), 1, 'the warning shares the countdown timer');
    await evaluate('Object.defineProperty(document, "hidden", {configurable:true, value:true}); document.dispatchEvent(new Event("visibilitychange"))');
    assert.match(await labelText(), /next: now$/);
    await evaluate('delete document.hidden; document.dispatchEvent(new Event("visibilitychange"))');
    assert.match(await labelText(), /next: now$/, 'grace after returning to the tab');
    await skewBy(11000);
    await until('document.querySelector("#monit-toolkit-refresh").classList.contains("mt-overdue")');
    await setFeature('refresh-overdue', false);
    assert.match(await labelText(), /next: now$/, 'warning clears when disabled');
    // Switched off: the label and the timer are gone at once and stay gone; the switch is stored.
    await setFeature('refresh-countdown', false);
    assert.equal(await labelText(), null, 'label removed');
    assert.equal(await timers(), 0, 'no timer of ours remains');
    assert.equal((await storedSettings())['refresh-countdown'], false);
    await delay(1300);
    assert.equal(await labelText(), null, 'nothing brings it back');
    assert.equal(await timers(), 0);
    assert.equal(await evaluate('document.documentElement.getAttribute(' + JSON.stringify(tweakAttr) + ').includes("refresh-countdown")'), false);
    assert.equal(await metaIntact('/'), true);
    // On again, then across a reload: the early attribute has it, the label shows the full interval, then it counts down.
    await setFeature('refresh-countdown', true);
    await labelUp();
    await setFeature('refresh-countdown', false);
    await setFeature('refresh-countdown', true);
    assert.equal(await timers(), 1, 'switching on twice leaves one timer, not two');
    await visit('/', settingsOrigin);
    assert.equal((await earlyState()).tweaks.includes('refresh-countdown'), true, 'persisted switch is in the early attribute');
    assert.equal(await evaluate(box('refresh-countdown') + '.checked'), true);
    await labelUp();
    now = await seen('after reload');
    assert.ok(now.left >= 59, 'a page that has just loaded shows the whole interval (60 or 59): ' + now.left);
    const start2 = await loadStart();
    assert.ok([clockOf(clockBase + start2 - 1), clockOf(clockBase + start2), clockOf(clockBase + start2 + 1), clockOf(clockBase + start2 + 100)].includes(now.stamp), 'time of the load: ' + now.stamp + ' for ' + start2 + ' ms');
    assert.match(now.stamp, /^14:03:\d\d$/, 'the controlled clock and zone: ' + now.stamp);
    assert.equal(await timers(), 1);
    // Monit's own text and the label's marks: ours, quiet, titled, not a live region.
    const marks = await evaluate(`(() => { const e = document.querySelector('#monit-toolkit-refresh');
      return { ours: e.hasAttribute('data-monit-toolkit'), tag: e.tagName, title: e.title, role: e.getAttribute('role'), live: e.hasAttribute('aria-live'),
        liveAbove: e.closest('[aria-live], [role=status], [role=alert], [role=log]') !== null, parent: e.parentElement.tagName, kids: e.children.length }; })()`);
    assert.deepEqual(marks, { ours: true, tag: 'DIV', title: 'Monit reloads this page every 60 seconds', role: null, live: false, liveAbove: false, parent: 'BODY', kids: 0 });
    // Time passes for real: the number falls.
    await until('(() => { const m = /next in (\\d+) s/.exec(document.querySelector("#monit-toolkit-refresh").textContent); return m && Number(m[1]) <= 58; })()');
    assert.equal(await metaIntact('/'), true);
    await evaluate(source); // A second injection changes nothing.
    assert.equal(await evaluate('document.querySelectorAll("#monit-toolkit-refresh").length'), 1);
    assert.equal(await timers(), 1);

    // Where it sits and how it looks, in both themes. Normal window (780x380), a narrow phone (375x800) and a wide one.
    const gearBox = () => boxOf('#monit-toolkit-settings');
    for (const [width, height] of [[375, 800], [780, 380], [1400, 900]]) {
      if (width === 780) {
        await command('Emulation.clearDeviceMetricsOverride');
        await until('innerWidth !== 375 && innerWidth !== 1400');
      } else await setView(width, height);
      const label = await boxOf(labelSel), gear = await gearBox();
      const [vw, vh] = await evaluate('[innerWidth, innerHeight]');
      assert.equal(overlap(label, gear), 0, width + ': label and gear do not overlap');
      assert.ok(label.right <= gear.left - 4, width + ': a gap before the gear: label ' + label.right + ' gear ' + gear.left);
      assert.ok(label.left >= 8 && label.left <= 16 && Math.abs((vh - label.bottom) - (vh - gear.bottom)) <= 1, width + ': bottom-left, level with the gear: ' + JSON.stringify(label));
      assert.ok(label.right <= vw && label.top >= 0, width + ': inside the window');
      // The footer's links: at the normal window size and wider the label covers none of them more than the gear does. (At 375px the
      // centred footer text is as wide as the window, so any fixed corner label, the gear too, can only sit over part of it.)
      if (width < 780) continue;
      await evaluate('scrollTo(0, document.documentElement.scrollHeight)');
      const links = await evaluate('Array.from(document.querySelectorAll("#footer a"), a => { const b = a.getBoundingClientRect(); return { left: b.left, right: b.right, top: b.top, bottom: b.bottom }; })');
      const labelNow = await boxOf(labelSel), gearNow = await gearBox();
      assert.ok(links.length >= 1);
      for (const link of links) assert.ok(overlap(labelNow, link) <= overlap(gearNow, link) + .5, width + ': label over a footer link: ' + overlap(labelNow, link));
      await evaluate('scrollTo(0, 0)');
    }
    await command('Emulation.clearDeviceMetricsOverride');
    await until('innerWidth !== 375 && innerWidth !== 1400');
    for (const dark of [true, false]) {
      if ((await evaluate(box('theme') + '.checked')) !== dark) await evaluate(box('theme') + '.click()');
      const look = await evaluate('(() => { const s = getComputedStyle(document.querySelector("#monit-toolkit-refresh")); return { color: s.color, bg: s.backgroundColor, opacity: Number(s.opacity), page: getComputedStyle(document.body).backgroundColor, size: parseFloat(s.fontSize), display: s.display, position: s.position }; })()');
      const label = dark ? 'dark' : 'light';
      assert.notEqual(look.color, look.bg, label + ': text differs from its background');
      assert.equal(look.position, 'fixed');
      assert.ok(look.opacity < 1 && look.opacity >= .7, label + ': dimmed like the gear, but not below readable: ' + look.opacity);
      assert.ok(look.size <= 13, label + ': small');
      const page = channels(look.page), mix = rgb => rgb.map((v, i) => look.opacity * v + (1 - look.opacity) * page[i]);
      assert.ok(contrastOf(mix(channels(look.color)), mix(channels(look.bg))) >= 4.5, label + ': dimmed text is readable: ' + contrastOf(mix(channels(look.color)), mix(channels(look.bg))));
    }
    // Not printed.
    await command('Emulation.setEmulatedMedia', { media: 'print' });
    assert.equal(await style(labelSel, 'display'), 'none', 'hidden in print');
    await command('Emulation.setEmulatedMedia', { media: '' });
    assert.notEqual(await style(labelSel, 'display'), 'none');
    // Wall mode on the overview: the label stays, inside the window and clear of the gear.
    await setFeature('wall-mode', true);
    const wall = await evaluate('(() => { const s = getComputedStyle(document.querySelector("#monit-toolkit-refresh")); return [s.display, s.visibility, getComputedStyle(document.querySelector("#footer")).display]; })()');
    assert.deepEqual(wall, ['block', 'visible', 'none'], 'wall mode hides the footer, not the label');
    assert.equal(overlap(await boxOf(labelSel), await gearBox()), 0);
    await setFeature('wall-mode', false);

    // Reset to defaults turns it off: label and timer gone, nothing stored, off after a reload.
    await evaluate('document.querySelector("#monit-toolkit-panel button").click()');
    assert.equal(await evaluate(box('refresh-countdown') + '.checked'), false);
    assert.equal(await labelText(), null);
    assert.equal(await timers(), 0);
    assert.equal(await stored(settingsKey), null);
    await visit('/', settingsOrigin);
    assert.equal(await labelText(), null);
    await delay(200);
    assert.equal(await labelText(), null);
    assert.equal((await earlyState()).tweaks.includes('refresh-countdown'), false);

    // The refresh tag written in other ways, and the pages that have none. Every case runs with the switch on.
    const interval = text => /next in (\d+) s$/.exec(text)?.[1];
    for (const [path, what, expected] of [
      ['/rc-upper', 'unquoted, upper-case tag', 'full'], ['/rc-mixed', 'mixed-case tag and attributes', 'full'],
      ['/rc-semi', '"60; url=/"', 'full'], ['/rc-space', 'spaces around the number', 'full'],
      ['/rc-10', 'an interval of 10 s', 'ten'], ['/rc-9', 'an interval of 9 s', 'short'], ['/rc-5', 'an interval of 5 s', 'short'],
      ['/rc-abc', '"abc"', 'none'], ['/rc-neg', '"-5"', 'none'], ['/rc-zero', '"0"', 'none'], ['/rc-empty', 'an empty value', 'none'],
      ['/rc-none', 'no content attribute', 'none'], ['/rc-float', '"1.5"', 'none'], ['/rc-junk', '"60abc"', 'none'],
      ['/rc-url', '"url=/"', 'none'], ['/rc-huge', 'a number beyond exact integers', 'none'],
      ['/_about', 'the About page', 'none'], ['/missing', 'an error page', 'none'], ['/bad', 'the other error page', 'none'],
      ['/lookalike-refresh', 'a page that is not Monit', 'none'],
    ]) {
      await seed(true);
      const errors = failures.length;
      await visit(path, settingsOrigin);
      await settled();
      const text = await labelText();
      if (expected === 'none') {
        assert.equal(text, null, what + ': no label');
        assert.equal(await timers(), 0, what + ': no timer');
      } else if (expected === 'short') {
        assert.match(text, /^Updated 14:03:\d\d$/, what + ': only the time');
        assert.equal(await timers(), 0, what + ': no timer for a short interval');
        if (path === '/rc-5') {
          await setFeature('refresh-overdue', true);
          assert.equal(await timers(), 1);
          await skewBy(6000);
          assert.equal(await labelText(), text, 'no early warning');
          await skewBy(10000);
          await until('document.querySelector("#monit-toolkit-refresh").textContent.startsWith("Refresh overdue")');
          await setFeature('refresh-overdue', false);
          assert.equal(await labelText(), text);
          assert.equal(await timers(), 0);
        }
      } else {
        assert.match(text, /^Updated 14:03:\d\d \u00b7 next in \d+ s$/, what);
        assert.ok(Number(interval(text)) >= (expected === 'ten' ? 9 : 59) && Number(interval(text)) <= (expected === 'ten' ? 10 : 60), what + ': ' + text);
        assert.equal(await timers(), 1, what);
      }
      if (path !== '/lookalike-refresh') assert.equal(await metaIntact(path), true, what + ': the refresh tag is as served');
      else assert.equal(await bare(), true, what + ': nothing of ours');
      assert.deepEqual(failures.slice(errors), [], what + ': nothing thrown');
      if (path === '/rc-upper') assert.equal(await evaluate('document.querySelector("meta[http-equiv]").outerHTML'), '<meta http-equiv="REFRESH" content="60">', 'the tag is still the one Monit wrote');
    }
    // The other recognised pages show the interval their own tag gives.
    for (const [path, wanted] of [['/sample-worker', 60], ['/_runtime', 1000], ['/_viewlog', 100]]) {
      await visit(path, settingsOrigin);
      await labelUp();
      const got = await seen(path);
      assert.ok(got.left >= wanted - 1 && got.left <= wanted, path + ' ' + got.left);
      assert.equal(await evaluate('document.querySelector("#monit-toolkit-refresh").title'), 'Monit reloads this page every ' + wanted + ' seconds', path);
      assert.equal(await metaIntact(path), true, path);
    }
    await evaluate('localStorage.removeItem(' + JSON.stringify(settingsKey) + ')');
  }
  // pause-refresh: a button that holds Monit's reload (window.stop()) and later reloads the page itself. Real time, not the skewed clock,
  // is what the reloads are checked against (a 2-second page really reloads); window.clockSkew is used only to move the page's own idea
  // of its age (performance.now and Date), which is what the 540-second limit is measured on. The refresh tag is never touched.
  {
    const pauseSel = '#monit-toolkit-pause', noteSel = '#monit-toolkit-pause-note', labelSel = '#monit-toolkit-refresh', gearSel = '#monit-toolkit-settings';
    const hits = (path, method) => pauseRequests.filter(r => r.path === path && (!method || r.method === method)).length;
    const waitUntil = async (check, what, ms = 9000) => { // Real waiting, with a longer limit than until().
      for (let waited = 0; waited < ms; waited += 30) {
        if (await check()) return;
        await delay(30);
      }
      throw Error('Timed out waiting for ' + what);
    };
    const state = () => evaluate(`(() => { const b = document.querySelector('#monit-toolkit-pause'); return b && { text: b.textContent, pressed: b.getAttribute('aria-pressed'), disabled: b.disabled, title: b.title }; })()`);
    const noteText = () => evaluate('document.querySelector("#monit-toolkit-pause-note")?.textContent ?? null');
    const labelText = () => evaluate('document.querySelector("#monit-toolkit-refresh")?.textContent ?? null');
    const counters = () => evaluate('[window.intervals.size, window.timeouts.size]');
    const metaHtml = () => evaluate('Array.from(document.querySelectorAll("meta[http-equiv]"), m => m.outerHTML).join()');
    const seed = ids => evaluate('localStorage.setItem(' + JSON.stringify(settingsKey) + ', ' + JSON.stringify(JSON.stringify(Object.fromEntries(ids.map(id => [id, true])))) + ')');
    const noteSeconds = text => { const m = /^Paused · reloads in (\d+):(\d\d)$/.exec(text); assert.ok(m, 'paused text ' + JSON.stringify(text)); return Number(m[1]) * 60 + Number(m[2]); };
    // A visit that is not counted in `requests`: these pages are recorded in pauseRequests, and they may reload themselves.
    const visitPause = async (path, site = settingsOrigin) => {
      const url = site + path;
      await evaluate('window.fixtureReady = false');
      await command('Page.navigate', { url });
      await until('location.href === ' + JSON.stringify(url) + ' && window.fixtureReady');
    };
    const enabled = () => waitUntil(async () => (await state())?.disabled === false, 'the button to be enabled');
    // The page has been reloaded (the marker set on the old page is gone) and has loaded.
    const mark = () => evaluate('window.oldPage = true');
    const reloaded = () => waitUntil(() => pollDocument('window.oldPage === undefined && window.fixtureReady && document.readyState === "complete"'), 'the reload');
    const overlap = (a, b) => Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) * Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
    const boxOf = selector => evaluate('(() => { const e = document.querySelector(' + JSON.stringify(selector) + '); if (!e) return null; const b = e.getBoundingClientRect(); return { left: b.left, right: b.right, top: b.top, bottom: b.bottom }; })()');
    const setView = async (width, height) => {
      await command('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
      await until('innerWidth === ' + width + ' && innerHeight === ' + height);
    };
    const normalView = async () => {
      await command('Emulation.clearDeviceMetricsOverride');
      await until('innerWidth !== 375 && innerWidth !== 1400');
    };
    const pressIt = () => evaluate('document.querySelector("#monit-toolkit-pause").click()');
    const idleTitle = /^Holds Monit's automatic reload for up to 9 minutes/;

    await normalView();
    await visit('/', settingsOrigin);
    await evaluate('localStorage.removeItem(' + JSON.stringify(settingsKey) + ')');

    // Off by default: no button and nothing stopped; the 2-second page reloads on Monit's schedule, as before.
    await visitPause('/pr-2');
    assert.equal(await evaluate(box('pause-refresh') + '.checked'), false, 'off by default');
    assert.equal((await earlyState()).tweaks.includes('pause-refresh'), false);
    assert.equal(await evaluate('document.querySelector("#monit-toolkit-pause, #monit-toolkit-pause-note")'), null, 'no button by default');
    const offHits = hits('/pr-2');
    await mark();
    await waitUntil(() => hits('/pr-2') >= offHits + 1, 'Monit\'s own reload of the 2-second page');
    await reloaded(); // A request alone does not mean the new document is ready.

    // On, not pressed: the button is there, disabled until the page has loaded (its image is held back), enabled after, and Monit still reloads.
    await seed(['pause-refresh']);
    await visitPause('/pr-hold');
    assert.notEqual(await evaluate('document.readyState'), 'complete', 'the page is still loading: its image is held');
    const early = await state();
    assert.deepEqual({ ...early, title: 0 }, { text: 'Pause', pressed: 'false', disabled: true, title: 0 }, 'disabled before the load event');
    await delay(300);
    assert.equal((await state()).disabled, true, 'still disabled while the page loads');
    await letGo();
    await enabled();
    assert.equal(await evaluate('document.readyState'), 'complete');
    const hold = await state();
    assert.deepEqual({ ...hold, title: undefined }, { text: 'Pause', pressed: 'false', disabled: false, title: undefined });
    assert.match(hold.title, idleTitle);
    const marks = await evaluate(`(() => { const e = document.querySelector('#monit-toolkit-pause');
      return { ours: e.hasAttribute('data-monit-toolkit'), tag: e.tagName, type: e.type, form: e.form === null, role: e.getAttribute('role'), live: e.hasAttribute('aria-live'),
        liveAbove: e.closest('[aria-live], [role=status], [role=alert], [role=log]') !== null, parent: e.parentElement.tagName, count: document.querySelectorAll('#monit-toolkit-pause').length,
        note: document.querySelector('#monit-toolkit-pause-note') }; })()`);
    assert.deepEqual(marks, { ours: true, tag: 'BUTTON', type: 'button', form: true, role: null, live: false, liveAbove: false, parent: 'BODY', count: 1, note: null });
    await evaluate(source); // A second injection changes nothing.
    assert.equal(await evaluate('document.querySelectorAll("#monit-toolkit-pause").length'), 1, 'one button after a second injection');
    const before2 = hits('/pr-2');
    await visitPause('/pr-2');
    await enabled();
    const loaded2 = hits('/pr-2');
    assert.ok(loaded2 > before2);
    await mark();
    await waitUntil(() => hits('/pr-2') > loaded2, 'Monit\'s own reload with the button shown');
    await reloaded(); // A request alone does not mean the new document is ready.

    // Pressed (a real click): Monit's reload is cancelled for at least four intervals; the text counts down; the tag is untouched.
    await visitPause('/pr-2'); // (Not with a fragment: Chrome's refresh to a fragment address is a same-document navigation and never reloads.)
    await enabled();
    const tag = await metaHtml();
    assert.match(tag, /content="2"/);
    const length = await evaluate('history.length');
    const n = hits('/pr-2');
    await mark();
    await click(pauseSel);
    assert.deepEqual(await state(), { text: 'Resume', pressed: 'true', disabled: false, title: 'Reloads the page now and lets Monit\'s own refresh run again.' });
    const first = noteSeconds(await noteText());
    assert.ok(first >= 530 && first <= 540, 'the hold counts from the page load, about nine minutes at the start: ' + first);
    assert.deepEqual(await counters(), [1, 0], 'one interval for the text, no timeout, while paused');
    const noteMarks = await evaluate(`(() => { const e = document.querySelector('#monit-toolkit-pause-note');
      return { ours: e.hasAttribute('data-monit-toolkit'), tag: e.tagName, live: e.hasAttribute('aria-live'), role: e.getAttribute('role'),
        liveAbove: e.closest('[aria-live], [role=status], [role=alert], [role=log]') !== null, parent: e.parentElement.tagName }; })()`);
    assert.deepEqual(noteMarks, { ours: true, tag: 'DIV', live: false, role: null, liveAbove: false, parent: 'BODY' });
    await evaluate('window.clockSkew += 30000'); // The page's age moves on by 30 s; the text follows within a second.
    await waitUntil(async () => noteSeconds(await noteText()) <= first - 29, 'the text to count down');
    await delay(8500); // Four intervals of 2 s, and more.
    assert.equal(hits('/pr-2'), n, 'no document request at all while paused');
    assert.equal(await evaluate('window.oldPage === true'), true, 'the page was not reloaded');
    assert.equal(await metaHtml(), tag, 'the refresh tag is as served');
    assert.equal(await evaluate('window.nativeBefore === (' + nativeSnapshot + ')()'), true, 'Monit\'s markup is as served');
    assert.equal((await state()).text, 'Resume');
    // Resume (a real click): exactly one GET of the same address with no fragment, the history as long as before, and not paused after.
    await click(pauseSel);
    await reloaded();
    const afterResume = hits('/pr-2');
    assert.equal(afterResume, n + 1, 'exactly one request for the resume');
    assert.deepEqual({ method: pauseRequests.at(-1).method, url: pauseRequests.at(-1).url }, { method: 'GET', url: settingsOrigin + '/pr-2' }, 'a GET of the address without its fragment');
    assert.equal(await evaluate('location.href'), settingsOrigin + '/pr-2');
    assert.equal(await evaluate('history.length'), length, 'the reload replaced the history entry');
    assert.deepEqual(await state(), { text: 'Pause', pressed: 'false', disabled: false, title: (await state()).title }, 'a reloaded page is not paused');
    assert.equal(await noteText(), null);
    assert.deepEqual(await counters(), [0, 1], 'the unpaused page has its one timeout');
    await mark();
    await waitUntil(() => hits('/pr-2') > afterResume, 'the reloaded page reloads on schedule again');
    await reloaded(); // A request alone does not mean the new document is ready.

    // A fragment on the address is left out of the reload.
    await visitPause('/pr-300#top');
    await enabled();
    const m6 = hits('/pr-300');
    await mark();
    await pressIt();
    assert.equal((await state()).text, 'Resume');
    await pressIt();
    await reloaded();
    assert.equal(hits('/pr-300'), m6 + 1, 'one GET');
    assert.equal(await evaluate('location.href'), settingsOrigin + '/pr-300', 'the fragment is gone from the address');

    // The hold ends by itself, measured from the page load and not from the press (test copy: six seconds). Pressed three seconds in, it has
    // about three seconds left, not six.
    await visitPause('/pt-300');
    await enabled();
    const dialogsBefore = dialogs.length;
    const m0 = hits('/pt-300');
    await delay(3200);
    await pressIt();
    assert.equal((await state()).text, 'Resume');
    const left = noteSeconds(await noteText());
    assert.ok(left >= 1 && left <= 3, 'about three seconds are left, as the hold is counted from the load: ' + left);
    await mark();
    await delay(900);
    assert.equal(hits('/pt-300'), m0, 'held until the deadline');
    await waitUntil(() => hits('/pt-300') > m0, 'the hold to end by itself', 5000);
    await reloaded();
    assert.equal(hits('/pt-300'), m0 + 1, 'one request');
    assert.deepEqual({ method: pauseRequests.at(-1).method, url: pauseRequests.at(-1).url }, { method: 'GET', url: settingsOrigin + '/pt-300' });
    assert.deepEqual({ ...await state(), title: 0 }, { text: 'Pause', pressed: 'false', disabled: false, title: 0 }, 'not paused after');
    assert.equal(await noteText(), null);
    assert.equal(dialogs.length, dialogsBefore, 'no dialog');

    // A page left unpressed becomes too old to hold: the button disables itself at the deadline, with its reason, and does nothing.
    await visitPause('/pt-300');
    await enabled();
    assert.deepEqual(await counters(), [0, 1], 'one timeout while it waits for the deadline');
    const m1 = hits('/pt-300');
    await waitUntil(async () => (await state()).disabled === true, 'the button to turn off at the deadline', 9000);
    const old = await state();
    assert.match(old.title, /too old/);
    assert.match(old.title, /[Rr]eload the page first/);
    assert.deepEqual({ ...old, title: 0 }, { text: 'Pause', pressed: 'false', disabled: true, title: 0 });
    assert.deepEqual(await counters(), [0, 0], 'no timer left');
    await evaluate('document.querySelector("#monit-toolkit-pause").click()');
    await click(pauseSel);
    await delay(300);
    assert.deepEqual(await state(), old, 'pressing does nothing');
    assert.equal(await noteText(), null);
    assert.equal(hits('/pt-300'), m1);
    // The shipped limit is nine minutes: a page that is already 541 s old (the clock moved on) cannot be held; 536 s old, it can, for a few more seconds.
    await seed([]);
    await visitPause('/pr-300');
    await evaluate('window.clockSkew += 541000');
    await setFeature('pause-refresh', true);
    assert.deepEqual(await state(), old, 'already too old when the feature starts');
    await setFeature('pause-refresh', false);
    await visitPause('/pr-300');
    await evaluate('window.clockSkew += 536000');
    await setFeature('pause-refresh', true);
    assert.equal((await state()).disabled, false, 'not yet too old');
    assert.deepEqual(await counters(), [0, 1]);
    await waitUntil(async () => (await state()).disabled === true, 'the shipped deadline to pass', 6000);
    assert.match((await state()).title, /too old/);
    // Held, a page ends its hold at 540 s of age by the page's own clock: the skew takes it past the mark and the next tick reloads it.
    await seed(['pause-refresh']);
    await visitPause('/pr-300');
    await enabled();
    const m2 = hits('/pr-300');
    await mark();
    await evaluate('document.querySelector("#monit-toolkit-pause").click()');
    assert.equal((await state()).text, 'Resume');
    await evaluate('window.clockSkew += 541000');
    await reloaded();
    assert.equal(hits('/pr-300'), m2 + 1, 'the hold ended by itself at the shipped deadline: one request');
    assert.equal(pauseRequests.at(-1).method, 'GET');

    // Two clocks. The page's age is the larger of what performance.now and Date say, so the hold can end early but never late. window.wallSkew
    // moves Date alone (a computer asleep: performance.now may stand still while the wall clock goes on; or a clock set back).
    // The page's age on the wall clock is set to `ms`: Date.now() minus the load, which is clockBase plus the load event's time.
    const wallAgeTo = ms => evaluate('window.wallSkew += ' + ms + ' - (Date.now() - ' + clockBase + ' - performance.getEntriesByType("navigation")[0].loadEventStart)');
    const stopCalls = () => evaluate('window.stopCalls');
    const countStops = () => evaluate('window.stopCalls = 0; { const stop = window.stop.bind(window); window.stop = () => { window.stopCalls++; return stop(); }; }');
    const ageListeners = () => evaluate('JSON.stringify(window.ageListeners)');
    const none3 = JSON.stringify({ visibilitychange: 0, focus: 0, pageshow: 0 }), one3 = JSON.stringify({ visibilitychange: 1, focus: 1, pageshow: 1 });
    // (a) Held, the wall clock alone moves to 534.5 s: the text follows on the next tick (0:06, then 0:05), though performance.now says 1 s.
    await seed(['pause-refresh']);
    await visitPause('/pr-300');
    await enabled();
    assert.equal(await ageListeners(), one3, 'one listener of each kind while the feature is on');
    await countStops();
    const w0 = hits('/pr-300');
    await mark();
    await pressIt();
    assert.equal(await stopCalls(), 1, 'a young page: Pause calls window.stop() once');
    assert.ok(noteSeconds(await noteText()) >= 530, 'nine minutes at the start');
    await wallAgeTo(534500);
    await waitUntil(async () => (await noteText()) === 'Paused · reloads in 0:05', 'the text to follow the wall clock to 0:05', 3000);
    assert.equal(hits('/pr-300'), w0, 'not reloaded yet');
    await wallAgeTo(541000); // Past 540 s on the wall clock alone: the next tick reloads, with one fresh GET.
    await reloaded();
    assert.equal(hits('/pr-300'), w0 + 1, 'the wall clock alone ended the hold: one request');
    await delay(400); // Let the reloaded page's own favicon request finish before the next visit cancels it.
    assert.deepEqual({ method: pauseRequests.at(-1).method, url: pauseRequests.at(-1).url }, { method: 'GET', url: settingsOrigin + '/pr-300' });
    // (b) Held, the wall clock set back by an hour: the monotonic clock still counts, the text never grows, and it still ends at its limit.
    await visitPause('/pr-300');
    await enabled();
    await pressIt();
    const b0 = noteSeconds(await noteText());
    await evaluate('window.wallSkew -= 3600000');
    await waitUntil(async () => noteSeconds(await noteText()) < b0, 'the text to count down');
    await delay(1200);
    assert.ok(noteSeconds(await noteText()) < b0, 'the countdown did not grow with the clock set back: ' + await noteText());
    const b1 = hits('/pr-300');
    await mark();
    await evaluate('window.clockSkew += 541000'); // Moves both clocks: the monotonic one is past the limit, the wall one an hour short of it.
    await reloaded();
    assert.equal(hits('/pr-300'), b1 + 1, 'the hold still ended at the limit: one request');
    await delay(400); // Let the reloaded page's own favicon request finish before the next visit cancels it.
    // (c) Held, the wall clock past the limit, then the user comes back (visibilitychange, focus or pageshow): the page reloads at once. "At once" is
    // seen without waiting: the event and the reads are one synchronous script, so the one-second tick cannot have run, and yet the tick is gone
    // and the button is off (only resume() does both). A young page that gets the same event stays held, and its text is brought up to date in that script.
    for (const [target, type] of [['document', 'visibilitychange'], ['window', 'focus'], ['window', 'pageshow']]) {
      await visitPause('/pr-300');
      await enabled();
      await pressIt();
      const c0 = noteSeconds(await noteText());
      await wallAgeTo(100000);
      const young = await evaluate(`(() => { ${target}.dispatchEvent(new Event('${type}')); return [document.querySelector('#monit-toolkit-pause-note').textContent, window.intervals.size, document.querySelector('#monit-toolkit-pause').textContent]; })()`);
      assert.equal(young[1], 1, type + ': still held after the event on a young page');
      assert.equal(young[2], 'Resume');
      assert.ok(noteSeconds(young[0]) <= 440 && noteSeconds(young[0]) >= 430, type + ': the text was brought up to date by the event itself: ' + young[0] + ' (was ' + c0 + ' s)');
      const c1 = hits('/pr-300');
      await mark();
      await wallAgeTo(541000);
      const gone2 = await evaluate(`(() => { ${target}.dispatchEvent(new Event('${type}')); return [window.intervals.size, document.querySelector('#monit-toolkit-pause').disabled]; })()`);
      assert.deepEqual(gone2, [0, true], type + ': the hold ended inside the event, before any tick could run');
      await reloaded();
      assert.equal(hits('/pr-300'), c1 + 1, type + ': one request');
      await delay(400); // Let the reloaded page's own favicon request finish before the next visit cancels it.
    }
    // (d) Not held, the wall clock past the limit: the user coming back disables the button, with the too-old title, at once (no timer has fired).
    await visitPause('/pr-300');
    await enabled();
    await wallAgeTo(541000);
    assert.equal((await state()).disabled, false, 'nothing has noticed yet: no event, the one timer is far off');
    const d0 = await evaluate(`(() => { window.dispatchEvent(new Event('focus')); const b = document.querySelector('#monit-toolkit-pause'); return { text: b.textContent, pressed: b.getAttribute('aria-pressed'), disabled: b.disabled, title: b.title }; })()`);
    assert.deepEqual({ ...d0, title: 0 }, { text: 'Pause', pressed: 'false', disabled: true, title: 0 }, 'focus: disabled');
    assert.match(d0.title, /too old/);
    assert.match(d0.title, /[Rr]eload the page first/);
    // (e) Not held, wall clock past the limit, no event yet: pressing Pause (the one-shot timer being late) does not stop the page, does not hold.
    await visitPause('/pr-300');
    await enabled();
    await countStops();
    await wallAgeTo(541000);
    await pressIt();
    assert.equal(await stopCalls(), 0, 'window.stop() was not called');
    const e0 = await state();
    assert.deepEqual({ ...e0, title: 0 }, { text: 'Pause', pressed: 'false', disabled: true, title: 0 }, 'no Resume; the button is off');
    assert.match(e0.title, /too old/);
    assert.equal(await noteText(), null, 'no paused text');
    assert.equal(await evaluate('window.intervals.size'), 0, 'no tick started');
    // (f) Switched off, the three listeners are removed; on again, there is one of each; off again, none. Off from the start: none.
    await seed([]);
    await visitPause('/pr-300');
    assert.equal(await ageListeners(), none3, 'feature off: no listener');
    await setFeature('pause-refresh', true);
    assert.equal(await ageListeners(), one3, 'switched on: one of each');
    await setFeature('pause-refresh', false);
    assert.equal(await ageListeners(), none3, 'switched off: all removed');
    await setFeature('pause-refresh', true);
    await setFeature('pause-refresh', false);
    await setFeature('pause-refresh', true);
    assert.equal(await ageListeners(), one3, 'on, off, on: still one of each');
    await setFeature('pause-refresh', false);
    assert.equal(await ageListeners(), none3);
    await seed(['pause-refresh']);

    // A page first reached by a form POST (as the log page is): pause and resume are a GET, never a re-submission, and no dialog opens.
    await visitPause('/pr-form');
    await enabled();
    const postsBefore = hits('/pr-post', 'POST'), dialogsBefore2 = dialogs.length;
    await evaluate('document.querySelector("#go").submit()');
    await waitUntil(() => evaluate('location.pathname === "/pr-post" && document.readyState === "complete" && window.fixtureReady && document.querySelector("#monit-toolkit-pause")?.disabled === false'), 'the POST-reached page');
    assert.equal(hits('/pr-post', 'POST'), postsBefore + 1);
    assert.equal(hits('/pr-post', 'GET'), 0);
    await evaluate('window.fixtureReady = false; window.oldPage = true');
    await evaluate('document.querySelector("#monit-toolkit-pause").click()');
    assert.equal((await state()).text, 'Resume');
    await delay(600);
    assert.equal(hits('/pr-post', 'POST'), postsBefore + 1, 'pausing sends nothing');
    await evaluate('document.querySelector("#monit-toolkit-pause").click()');
    await waitUntil(() => evaluate('window.oldPage === undefined && document.readyState === "complete" && window.fixtureReady'), 'the resume of the POST-reached page');
    assert.equal(hits('/pr-post', 'POST'), postsBefore + 1, 'no second POST');
    assert.equal(hits('/pr-post', 'GET'), 1, 'one GET');
    assert.deepEqual({ method: pauseRequests.at(-1).method, body: pauseRequests.at(-1).body }, { method: 'GET', body: undefined });
    assert.equal(dialogs.length, dialogsBefore2, 'no "resend this form?" prompt');
    assert.equal((await state()).text, 'Pause');

    // Switching it off while paused resumes at once, with one GET, and the timers are gone before the page goes; it stays off after.
    await seed(['pause-refresh']);
    await visitPause('/pr-300');
    await enabled();
    const [, onTimeouts] = await counters();
    await evaluate('document.querySelector("#monit-toolkit-pause").click()');
    const m3 = hits('/pr-300');
    await mark();
    const gone = await evaluate(`(() => { document.querySelector('#monit-toolkit-panel input[data-setting="pause-refresh"]').click();
      return [document.querySelector('#monit-toolkit-pause, #monit-toolkit-pause-note'), window.intervals.size, window.timeouts.size]; })()`);
    assert.deepEqual(gone, [null, 0, onTimeouts - 1], 'no button, no text and no timer (the one timeout was already gone while paused)');
    await reloaded();
    assert.equal(hits('/pr-300'), m3 + 1, 'one GET at once');
    assert.equal(pauseRequests.at(-1).method, 'GET');
    assert.equal(await evaluate('document.querySelector("#monit-toolkit-pause, #monit-toolkit-pause-note")'), null, 'off after the reload');
    assert.equal((await storedSettings())['pause-refresh'], false);
    assert.equal((await earlyState()).tweaks.includes('pause-refresh'), false);
    await delay(500);
    assert.equal(hits('/pr-300'), m3 + 1, 'and no more');
    // Reset to defaults while paused does the same.
    await seed(['pause-refresh']);
    await visitPause('/pr-300');
    await enabled();
    await evaluate('document.querySelector("#monit-toolkit-pause").click()');
    const m4 = hits('/pr-300');
    await mark();
    await evaluate('document.querySelector("#monit-toolkit-panel button").click()');
    await reloaded();
    assert.equal(hits('/pr-300'), m4 + 1, 'Reset resumes with one GET');
    assert.equal(await stored(settingsKey), null);
    assert.equal(await evaluate('document.querySelector("#monit-toolkit-pause, #monit-toolkit-pause-note")'), null);
    await delay(500);
    assert.equal(hits('/pr-300'), m4 + 1);

    // Panel switch and persistence: off; on from the panel at once (the page has loaded); across a reload; off again and it stays off.
    await visitPause('/pr-300');
    assert.equal(await evaluate('document.querySelector("#monit-toolkit-pause")'), null);
    await setFeature('pause-refresh', true);
    assert.equal((await state()).text, 'Pause');
    assert.equal((await state()).disabled, false, 'enabled at once on a page that has loaded');
    assert.equal((await storedSettings())['pause-refresh'], true);
    assert.equal(await evaluate('document.documentElement.getAttribute(' + JSON.stringify(tweakAttr) + ').includes("pause-refresh")'), true);
    await visitPause('/pr-300');
    assert.equal((await earlyState()).tweaks.includes('pause-refresh'), true, 'in the early attribute');
    assert.equal(await evaluate(box('pause-refresh') + '.checked'), true);
    await enabled();
    const [i0, t0] = await counters();
    await setFeature('pause-refresh', false);
    assert.equal(await evaluate('document.querySelector("#monit-toolkit-pause, #monit-toolkit-pause-note")'), null);
    assert.deepEqual(await counters(), [0, t0 - 1], 'the one timeout is gone');
    assert.equal(i0, 0);
    await setFeature('pause-refresh', true);
    await setFeature('pause-refresh', false);
    await setFeature('pause-refresh', true);
    assert.equal(await evaluate('document.querySelectorAll("#monit-toolkit-pause").length'), 1, 'switching on twice leaves one button');
    assert.deepEqual(await counters(), [0, t0], 'and one timer');
    await setFeature('pause-refresh', false);
    await visitPause('/pr-300');
    assert.equal(await evaluate('document.querySelector("#monit-toolkit-pause")'), null, 'stays off after a reload');
    assert.equal((await earlyState()).tweaks.includes('pause-refresh'), false);

    // With Refresh countdown on: while paused its label reads "... · paused", otherwise its own text; nothing overlaps in either theme.
    await seed(['pause-refresh', 'refresh-countdown']);
    await visitPause('/pr-300');
    await enabled();
    await waitUntil(async () => (await labelText()) !== null, 'the label');
    assert.match(await labelText(), /^Updated 14:03:\d\d · next in \d+ s$/);
    const stamp = (await labelText()).slice(8, 16);
    // Unpaused geometry: button, label and gear in one row; the button first.
    const rows = async () => {
      const [button, label, gear, note] = [await boxOf(pauseSel), await boxOf(labelSel), await boxOf(gearSel), await boxOf(noteSel)];
      const [vw, vh] = await evaluate('[innerWidth, innerHeight]');
      const items = { button, label, gear, ...(note ? { note } : {}) };
      for (const [a, boxA] of Object.entries(items)) {
        assert.ok(boxA.left >= 0 && boxA.top >= 0 && boxA.right <= vw && boxA.bottom <= vh, a + ' inside the window: ' + JSON.stringify(boxA));
        for (const [b, boxB] of Object.entries(items)) if (a < b) assert.equal(overlap(boxA, boxB), 0, a + ' and ' + b + ' do not overlap at ' + vw + ': ' + JSON.stringify([boxA, boxB]));
      }
      assert.ok(label.left >= button.right + 4, 'the label is right of the button');
      assert.ok(label.right <= gear.left - 4, 'a gap before the gear');
      assert.ok(Math.abs(button.bottom - gear.bottom) <= 1 && button.left >= 8 && button.left <= 16, 'bottom-left, level with the gear');
      assert.ok(Math.abs(label.bottom - gear.bottom) <= 1, 'label level with the gear');
      return items;
    };
    for (const dark of [true, false]) {
      if ((await evaluate(box('theme') + '.checked')) !== dark) await evaluate(box('theme') + '.click()');
      for (const [width, height] of [[375, 800], [780, 380], [1400, 900]]) {
        if (width === 780) await normalView(); else await setView(width, height);
        await rows();
      }
    }
    await normalView();
    // Pressed: the label no longer counts down; the paused text sits above the row, clear of the label, button and gear.
    await evaluate('document.querySelector("#monit-toolkit-pause").click()');
    assert.equal(await labelText(), 'Updated ' + stamp + ' · paused');
    await delay(2300); // Two more ticks of the label's own timer.
    assert.equal(await labelText(), 'Updated ' + stamp + ' · paused', 'the label does not count down while paused');
    for (const dark of [true, false]) {
      if ((await evaluate(box('theme') + '.checked')) !== dark) await evaluate(box('theme') + '.click()');
      for (const [width, height] of [[375, 800], [780, 380], [1400, 900]]) {
        if (width === 780) await normalView(); else await setView(width, height);
        const items = await rows();
        assert.ok(items.note, 'the paused text is shown');
        assert.ok(items.note.bottom <= items.label.top + 1 || items.note.left >= items.label.right, 'the text is above or beside the label');
      }
    }
    await normalView();
    for (const dark of [true, false]) { // Readable: the dimmed text against its own background, over the page.
      if ((await evaluate(box('theme') + '.checked')) !== dark) await evaluate(box('theme') + '.click()');
      for (const selector of [pauseSel, noteSel]) {
        const look = await evaluate('(() => { const s = getComputedStyle(document.querySelector(' + JSON.stringify(selector) + ')); return { color: s.color, bg: s.backgroundColor, opacity: Number(s.opacity), page: getComputedStyle(document.body).backgroundColor, size: parseFloat(s.fontSize), position: s.position }; })()');
        const name = (dark ? 'dark ' : 'light ') + selector;
        assert.equal(look.position, 'fixed', name);
        assert.ok(look.opacity >= .7 && look.size <= 13, name + ' ' + JSON.stringify(look));
        const page = channels(look.page), mix = rgb => rgb.map((v, i) => look.opacity * v + (1 - look.opacity) * page[i]);
        assert.ok(contrastOf(mix(channels(look.color)), mix(channels(look.bg))) >= 4.5, name + ' is readable');
      }
    }
    await command('Emulation.setEmulatedMedia', { media: 'print' });
    assert.equal(await style(pauseSel, 'display'), 'none', 'button hidden in print');
    assert.equal(await style(noteSel, 'display'), 'none', 'text hidden in print');
    await command('Emulation.setEmulatedMedia', { media: '' });
    // Beside the button (no countdown label), the text sits in the row; the three do not overlap either.
    await setFeature('refresh-countdown', false);
    for (const [width, height] of [[375, 800], [780, 380]]) {
      if (width === 780) await normalView(); else await setView(width, height);
      const [button, note, gear] = [await boxOf(pauseSel), await boxOf(noteSel), await boxOf(gearSel)];
      assert.equal(overlap(button, note) + overlap(note, gear) + overlap(button, gear), 0, width + ': button, text and gear do not overlap');
      assert.ok(note.left >= button.right + 4 && note.right <= gear.left - 4 && Math.abs(note.bottom - button.bottom) <= 1, width + ': the text is beside the button');
    }
    await normalView();
    await setFeature('refresh-countdown', true);
    await waitUntil(async () => (await labelText()) !== null, 'the label');
    assert.equal(await evaluate('/paused$/.test(document.querySelector("#monit-toolkit-refresh").textContent)'), true, 'a label switched on during a hold says paused');
    await setFeature('refresh-overdue', true);
    assert.match(await labelText(), /paused$/, 'a hold takes priority over overdue warnings');
    await setFeature('refresh-overdue', false);
    // Resume brings the counting back (a reloaded page, so the full interval).
    await mark();
    await evaluate('document.querySelector("#monit-toolkit-pause").click()');
    await reloaded();
    await waitUntil(async () => /next in \d+ s$/.test(await labelText() ?? ''), 'the label to count again');

    // confirm-actions still asks while paused, and a confirmed action submits Monit's own form unchanged.
    await seed(['pause-refresh']);
    await visitPause('/pr-svc');
    await enabled();
    assert.equal(await buttonForms('/pr-svc'), true);
    await evaluate('document.querySelector("#monit-toolkit-pause").click()');
    assert.equal((await state()).text, 'Resume');
    const m5 = hits('/pr-svc');
    await pressSubmit('paused, declined', goes('stop'), { ask: 'Stop sample-worker?', answer: false, sent: null });
    assert.equal((await state()).text, 'Resume', 'still paused after a declined question');
    assert.equal(await buttonForms('/pr-svc'), true);
    await pressSubmit('paused, accepted', goes('stop'), { ask: 'Stop sample-worker?', answer: true, sent: bodyFor('stop'), to: '/sample-worker' });
    assert.equal(hits('/pr-svc'), m5, 'the page was not reloaded by any of this');

    // The service filter's text survives a pause and resume as it does Monit's own reload.
    await seed(['pause-refresh', 'service-filter']);
    await visitPause('/pr-filter');
    await enabled();
    await evaluate('document.querySelector("#monit-toolkit-filter input").focus()');
    await command('Input.insertText', { text: 'nginx' });
    assert.equal(await evaluate('document.querySelector("#monit-toolkit-filter input").value'), 'nginx');
    assert.equal(await evaluate('document.querySelectorAll("[data-monit-toolkit-filtered]").length > 0'), true, 'the filter hides rows');
    await evaluate('document.querySelector("#monit-toolkit-pause").click()');
    await delay(300);
    assert.equal(await evaluate('document.querySelector("#monit-toolkit-filter input").value'), 'nginx', 'unchanged while paused');
    await mark();
    await evaluate('document.querySelector("#monit-toolkit-pause").click()');
    await reloaded();
    await waitUntil(() => evaluate('document.querySelector("#monit-toolkit-filter input")?.value === "nginx"'), 'the filter text to come back');
    assert.equal(await evaluate('document.querySelectorAll("[data-monit-toolkit-filtered]").length > 0'), true, 'and filter again');
    await evaluate('sessionStorage.clear()');

    // The recognised pages that carry a refresh tag get the button; the pages without one, malformed tags and lookalikes get none.
    await seed(['pause-refresh']);
    for (const path of ['/sample-worker', '/_runtime', '/_viewlog']) {
      await visit(path, settingsOrigin);
      await enabled();
      assert.equal((await state()).text, 'Pause', path);
      assert.equal(await evaluate('document.querySelectorAll("#monit-toolkit-pause").length'), 1, path);
    }
    for (const [path, what] of [['/_about', 'About'], ['/missing', 'an error page'], ['/bad', 'the other error page'], ['/lookalike-refresh', 'a page that is not Monit'],
      ['/rc-abc', '"abc"'], ['/rc-neg', '"-5"'], ['/rc-zero', '"0"'], ['/rc-empty', 'an empty value'], ['/rc-none', 'no content'], ['/rc-float', '"1.5"'],
      ['/rc-junk', '"60abc"'], ['/rc-url', '"url=/"'], ['/rc-huge', 'a huge number']]) {
      await seed(['pause-refresh']);
      const errors = failures.length;
      await visit(path, settingsOrigin);
      await until('document.readyState === "complete"');
      await delay(200);
      assert.equal(await evaluate('document.querySelector("#monit-toolkit-pause, #monit-toolkit-pause-note")'), null, what + ': no button');
      assert.equal((await counters())[0], 0, what + ': no interval');
      assert.deepEqual(failures.slice(errors), [], what + ': nothing thrown');
      if (path === '/lookalike-refresh') assert.equal(await bare(), true, what + ': nothing of ours');
    }
    await evaluate('localStorage.removeItem(' + JSON.stringify(settingsKey) + ')');
    await command('Emulation.clearDeviceMetricsOverride');
    posts.length = 0; // The confirmed Stop above left its POST here; later blocks start from none.
    dialogs.length = 0;
  }
  // relative-times: "3 min ago" after a date that is the whole text of a table cell. The pages' clock and zone are the test's
  // (clockBase, Europe/Berlin), and every date below is written from them, so the wording is the same on any machine on any day.
  {
    const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const local = (ms, zone = clockZone) => Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', weekday: 'short', year: 'numeric',
      month: 'numeric', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(ms).map(part => [part.type, part.value]));
    const dateText = (ms, long = false, zone = clockZone) => {
      const p = local(ms, zone);
      return (long ? p.weekday + ', ' : '') + p.day + ' ' + MONTH_NAMES[Number(p.month) - 1] + ' ' + p.year + ' ' + p.hour + ':' + p.minute + ':' + p.second;
    };
    assert.equal(dateText(clockBase - 30 * 3600000 - 192000), '10 Dec 2026 08:00:00', 'the fixture date is 30 h before the test clock');
    assert.equal(dateText(clockBase - 30 * 3600000 - 192000, true), 'Thu, 10 Dec 2026 08:00:00');
    const ago = seconds => clockBase - seconds * 1000;
    // [id, cell html, expected span text or null]. Ages are from the start of the page, a second or two before the script reads the clock.
    const cases = [];
    const add = (id, html, expected) => cases.push([id, html, expected]);
    for (const [name, seconds, words] of [['30s', 30, 'just now'], ['3min', 180, '3 min ago'], ['59min', 59 * 60, '59 min ago'], ['2h', 7200, '2 h ago'],
      ['47h', 47 * 3600, '47 h ago'], ['2d', 48 * 3600, '2 days ago'], ['3d', 3 * 86400, '3 days ago']]) {
      add('short-' + name, dateText(ago(seconds)), ' · ' + words);
      add('long-' + name, dateText(ago(seconds), true), ' · ' + words);
    }
    add('future-5min', dateText(ago(-300)), null);
    add('future-5min-long', dateText(ago(-300), true), null);
    add('future-60s', dateText(ago(-60)), ' · just now');
    add('future-100s', dateText(ago(-100)), null);
    add('padded', '\n    ' + dateText(ago(180)) + '\n  ', ' · 3 min ago');
    for (const [name, text] of [['feb31', '31 Feb 2026 08:00:00'], ['feb31-long', 'Sat, 31 Feb 2026 08:00:00'], ['weekday', 'Mon, 10 Dec 2026 08:00:00'],
      ['month', '10 Foo 2026 08:00:00'], ['lower', '10 dec 2026 08:00:00'], ['uptime', '3d 4h 5m'], ['plus-text', '10 Dec 2026 08:00:00 UTC'],
      ['text-before', 'since 10 Dec 2026 08:00:00'], ['hour24', '10 Dec 2026 24:00:00'], ['second60', '10 Dec 2026 08:00:60'], ['one-digit-hour', '10 Dec 2026 8:00:00'],
      ['year', '10 Dec 1960 08:00:00'], ['two-dates', '10 Dec 2026 08:00:00 10 Dec 2026 08:00:00'], ['double-space', '10  Dec 2026 08:00:00'],
      ['zero-day', '00 Dec 2026 08:00:00'], ['text', 'check passed'], ['empty', '']]) add('bad-' + name, text, null);
    add('link', '<a href="x">' + dateText(ago(180)) + '</a>', null);
    add('two-lines', dateText(ago(180)) + '<br>second line', null);
    add('bold', '<b>' + dateText(ago(180)) + '</b>', null);
    const overviewRows = cases.map(([id, html], i) => '<tr' + (i % 2 ? ' ' : " class='stripe'") + "><td class='left'><a href='ago-" + id + "'>ago-" + id + "</a></td><td class='left'><span class='green-text'>OK</span></td><td class='left short'>out</td><td class='right' data-case='" + id + "'>" + html + "</td><td class='right'>0</td></tr>").join('');
    pages.set('/ago-overview', pages.get('/').replace(/(<tr class='stripe'><td class='left'><a href='sample-check'>[\s\S]*?)(<\/table>)/, (all, head, end) => head + overviewRows + end));
    const serviceRows = cases.map(([id, html], i) => '<tr' + (i % 2 ? '' : ' class="stripe"') + '><td>Row ' + id + '</td><td data-case="' + id + '">' + html + '</td></tr>').join('');
    pages.set('/ago-service', pages.get('/sample-worker').replace(/(<table id='status-table'>[\s\S]*?)(<\/table>)/, (all, head, end) => head + serviceRows + end)
      .replace("<table id='buttons'>", '<table id="elsewhere"><tr><td data-case="elsewhere">' + dateText(ago(180), true) + "</td></tr></table><table id='buttons'>"));
    pages.set('/ago-lookalike', pages.get('/lookalike-nav').replace('</table>', '</table><table id="header-row"><tr><td data-case="lookalike">' + dateText(ago(180)) + '</td></tr></table>'));
    const expectedOf = new Map(cases.map(([id, , expected]) => [id, expected]));
    expectedOf.set('elsewhere', null);
    expectedOf.set('lookalike', null);
    // Everything the page says about its date cells: the text node as it was at DOMContentLoaded, and what is there now.
    const readCells = () => evaluate(`Array.from(document.querySelectorAll('td[data-case]'), td => {
      const before = window.cellsBefore.find(b => b.id === td.dataset.case), span = td.querySelector('.mt-ago');
      return { id: td.dataset.case, spans: td.querySelectorAll('.mt-ago').length, text: span?.textContent ?? null, title: span?.title ?? null, ours: span?.hasAttribute('data-monit-toolkit') ?? null,
        tag: span?.tagName ?? null, last: span !== null && td.lastChild === span, parent: span?.parentElement === td,
        sameNode: td.firstChild === before.first, nodeText: td.firstChild?.nodeValue ?? null, beforeText: before.text,
        kids: td.childNodes.length - before.nodes, htmlOk: td.innerHTML === before.html + (span?.outerHTML ?? ''), textOk: td.textContent === before.textContent + (span?.textContent ?? '') };
    })`);
    const checkCells = async (label, shown, expect = expectedOf) => {
      const cells = await readCells();
      assert.ok(cells.length >= cases.length, label + ': cells found: ' + cells.length);
      for (const cell of cells) {
        const wanted = shown ? expect.get(cell.id) : null;
        const what = label + ' ' + cell.id;
        assert.equal(cell.text, wanted, what + ': wording');
        assert.equal(cell.spans, wanted === null ? 0 : 1, what + ': exactly one span, or none');
        assert.equal(cell.sameNode, true, what + ': Monit\'s first node is the same node');
        assert.equal(cell.nodeText, cell.beforeText, what + ': its text is byte for byte unchanged');
        assert.equal(cell.kids, wanted === null ? 0 : 1, what + ': one child node added, or none');
        assert.equal(cell.htmlOk, true, what + ': the cell is Monit\'s markup plus our span');
        assert.equal(cell.textOk, true, what + ': the cell text minus our span is Monit\'s');
        if (wanted !== null) {
          const original = cases.find(([id]) => id === cell.id)[1].trim();
          assert.deepEqual([cell.title, cell.ours, cell.tag, cell.last, cell.parent], [original, true, 'SPAN', true, true], what + ': title, marks and place');
        }
      }
      return cells;
    };
    const settled = async () => { await until('document.readyState === "complete"'); await delay(200); }; // Past the load event and the ready phase.
    const countSpans = () => evaluate('document.querySelectorAll(".mt-ago").length');
    const zoneNow = async zone => { await command('Emulation.setTimezoneOverride', { timezoneId: zone }); };

    await command('Emulation.clearDeviceMetricsOverride');
    await visit('/', settingsOrigin);
    await evaluate('localStorage.removeItem(' + JSON.stringify(settingsKey) + ')');
    // The stock overview: Monit's short form in the right-aligned "Last started" cell of the Program table, 30 h before the test clock.
    await visit('/', settingsOrigin);
    assert.equal(await evaluate(box('relative-times') + '.checked'), true, 'on by default');
    assert.equal((await earlyState()).tweaks.includes('relative-times'), true);
    assert.deepEqual(await evaluate('Array.from(document.querySelectorAll(".mt-ago"), s => [s.textContent, s.title, s.parentElement.className, s.parentElement.tagName, s.parentElement.closest("tr").querySelector("a").textContent])'),
      [[' · 30 h ago', '10 Dec 2026 08:00:00', 'right', 'TD', 'sample-check']], 'the fixture cell');
    // Other features read status cells, not date cells: title, summary and the problems bar do not move when the switch changes.
    const others = () => evaluate('[document.title, document.querySelector("#monit-toolkit-summary").textContent, document.querySelector("#monit-toolkit-problems")?.textContent ?? null, Array.from(document.querySelectorAll("#header-row tr"), tr => getComputedStyle(tr).display).join()].join("|")');
    await setFeature('problems-only', true);
    const withAgo = await others();
    await setFeature('relative-times', false);
    assert.equal(await countSpans(), 0);
    assert.equal(await others(), withAgo, 'tab title, summary, problems bar and hidden rows do not depend on the age spans');
    await setFeature('relative-times', true);
    assert.equal(await countSpans(), 1);
    assert.equal(await others(), withAgo);
    await setFeature('problems-only', false);

    // Every date form, age and failure, in one overview and one service page, in dark and light.
    for (const path of ['/ago-overview', '/ago-service']) {
      await visit(path, settingsOrigin);
      await settled();
      assert.equal(await evaluate('window.nativeBefore === (' + nativeSnapshot + ')()'), true, path + ': native markup as served');
      await checkCells(path, true);
      assert.equal(await evaluate('document.querySelectorAll("#header-row td[data-case] > .mt-ago, #status-table td[data-case] > .mt-ago").length'), [...expectedOf.values()].filter(v => v !== null).length, path + ': one span per readable date');
      const everySpan = [...expectedOf.values()].filter(v => v !== null).length + (path === '/ago-overview' ? 1 : 0); // The overview also has the stock Program row.
      assert.equal(await countSpans(), everySpan, path + ': no span anywhere else');
      await evaluate(source); // A second injection adds nothing.
      assert.equal(await countSpans(), everySpan, path + ': still one per cell');
      if (path === '/ago-service') assert.equal(await evaluate('document.querySelector("#elsewhere .mt-ago")'), null, 'a date in some other table is left alone');
      // Muted, regular, on one line; readable on its row in both themes.
      for (const dark of [true, false]) {
        if ((await evaluate(box('theme') + '.checked')) !== dark) await evaluate(box('theme') + '.click()');
        const looks = await evaluate(`Array.from(document.querySelectorAll('.mt-ago'), s => {
          const cs = getComputedStyle(s), cell = getComputedStyle(s.parentElement); let bg = 'rgba(0, 0, 0, 0)';
          for (let e = s.parentElement; e; e = e.parentElement) { const c = getComputedStyle(e).backgroundColor; if (!/, 0\\)$/.test(c) && c !== 'transparent') { bg = c; break; } }
          return { color: cs.color, cellColor: cell.color, weight: cs.fontWeight, wrap: cs.whiteSpace, display: cs.display, size: cs.fontSize, cellSize: cell.fontSize, bg, style: cs.fontStyle };
        })`);
        assert.ok(looks.length >= 10, path + ': spans to look at');
        for (const look of looks) {
          const label = path + (dark ? ' dark' : ' light');
          assert.notEqual(look.color, look.cellColor, label + ': muted, not the cell\'s own colour');
          assert.equal(look.weight, '400', label + ' not bold');
          assert.equal(look.wrap, 'nowrap', label);
          assert.equal(look.display, 'inline', label);
          assert.equal(look.style, 'normal', label);
          assert.equal(look.size, look.cellSize, label + ': same size as the cell');
          assert.ok(contrast(look.color, look.bg) >= 4.5, label + ': readable on ' + look.bg + ': ' + contrast(look.color, look.bg));
        }
      }
      if ((await evaluate(box('theme') + '.checked')) !== true) await evaluate(box('theme') + '.click()');
      // Wall mode: the span scales with the table.
      if (path === '/ago-overview') {
        const spanSize = () => evaluate('parseFloat(getComputedStyle(document.querySelector(".mt-ago")).fontSize)');
        const normal = await spanSize();
        await setFeature('wall-mode', true);
        const big = await spanSize();
        assert.ok(big >= normal * 1.25, 'wall mode: the span scales with the table: ' + normal + ' -> ' + big);
        assert.equal(await evaluate('getComputedStyle(document.querySelector(".mt-ago")).fontSize === getComputedStyle(document.querySelector(".mt-ago").parentElement).fontSize'), true);
        await setFeature('wall-mode', false);
      }
      // Switched off: every span goes at once and Monit's cells are exactly as served; stored; stays off after a reload; back on; Reset.
      await setFeature('relative-times', false);
      assert.equal(await countSpans(), 0, path + ': every span removed at once');
      await checkCells(path + ' off', false);
      assert.equal((await storedSettings())['relative-times'], false);
      await visit(path, settingsOrigin);
      await settled();
      assert.equal((await earlyState()).tweaks.includes('relative-times'), false, path + ': off before the first paint');
      assert.equal(await evaluate(box('relative-times') + '.checked'), false);
      assert.equal(await countSpans(), 0, path + ': off after a reload');
      await checkCells(path + ' off after reload', false);
      await setFeature('relative-times', true);
      await checkCells(path + ' back on', true);
      await setFeature('relative-times', false);
      await evaluate('document.querySelector("#monit-toolkit-panel button").click()'); // Reset: on again, nothing stored.
      assert.equal(await evaluate(box('relative-times') + '.checked'), true);
      assert.equal(await stored(settingsKey), null);
      await checkCells(path + ' after Reset', true);
    }

    // The fields are local time: in another time zone the same text means another instant. Clock and zone are the test's.
    // New York is UTC-5, six hours behind Berlin. With the clock as it is, a date written in Berlin's reading is six hours ahead there.
    await zoneNow('America/New_York');
    await visit('/ago-overview', settingsOrigin);
    await settled();
    assert.equal(await evaluate('Intl.DateTimeFormat().resolvedOptions().timeZone'), 'America/New_York');
    const inNewYork = new Map(expectedOf);
    for (const [id] of cases) { // 30 s to 2 h are now hours ahead (nothing); the older ones are six hours younger.
      if (['30s', '3min', '59min', '2h'].some(name => id.endsWith(name)) || id.startsWith('future') || id === 'padded') inNewYork.set(id, null);
    }
    inNewYork.set('short-47h', ' · 41 h ago'); inNewYork.set('long-47h', ' · 41 h ago');
    inNewYork.set('short-2d', ' · 42 h ago'); inNewYork.set('long-2d', ' · 42 h ago');
    inNewYork.set('short-3d', ' · 2 days ago'); inNewYork.set('long-3d', ' · 2 days ago');
    await checkCells('New York, clock as is', true, inNewYork);
    // Move the clock on by the six hours: the text reads the same as in Berlin, so the wording is the same as in Berlin. Ages are
    // computed when the feature starts, so switch it off and on.
    await evaluate('window.clockSkew += 6 * 3600000');
    await setFeature('relative-times', false);
    await setFeature('relative-times', true);
    await checkCells('New York, clock shifted to match', true);
    await zoneNow(clockZone);
    await visit('/', settingsOrigin);
    assert.equal(await evaluate('Intl.DateTimeFormat().resolvedOptions().timeZone'), clockZone);

    // The ages are not updated by a timer: a minute later (the clock moved on) the same words are there. And no timer is set.
    await visit('/ago-overview', settingsOrigin);
    await settled();
    const words = () => evaluate('Array.from(document.querySelectorAll(".mt-ago"), s => s.textContent).join("|")');
    const wordsNow = await words();
    await evaluate('window.clockSkew += 7200000');
    await delay(1300);
    assert.equal(await words(), wordsNow, 'ages are computed once, at start');
    assert.equal(await evaluate('window.intervals.size'), 0);

    // Pages that are not Monit's data tables are untouched: About, errors, a lookalike with a #header-row.
    for (const path of ['/_about', '/missing', '/bad', '/ago-lookalike']) {
      await visit(path, settingsOrigin);
      await settled();
      assert.equal(await countSpans(), 0, path + ': no age');
      if (path === '/ago-lookalike') {
        assert.equal(await bare(), true, path + ': nothing of ours');
        assert.equal(await evaluate('document.querySelector("td[data-case]").innerHTML === window.cellsBefore[0].html'), true);
      }
    }
    await evaluate('localStorage.removeItem(' + JSON.stringify(settingsKey) + ')');
  }
  // service-filter: a search box on the overview that hides the services whose names do not match.
  {
    const sel = '#monit-toolkit-filter';
    const field = sel + ' input';
    const heldKey = 'monit-toolkit.filter.v1';
    const every = 'fixture-node|file-store|sample-worker|sample-idle|worker-queue|nginx-front|sample-check|backup-job|WORK-report';
    const problemsOnlyRows = 'sample-worker|sample-idle';
    const settled = async () => { await until('document.readyState === "complete"'); await delay(200); };
    const rowsShown = () => evaluate('Array.from(document.querySelectorAll("#header-row tr")).filter(r => !r.querySelector("th") && r.checkVisibility()).map(r => r.cells[0].textContent.trim()).join("|")');
    const tablesShown = () => evaluate('Array.from(document.querySelectorAll("table#header-row"), t => t.checkVisibility()).join()');
    const countText = () => evaluate('(() => { const c = document.querySelector("#monit-toolkit-filter .mt-count"); return c && c.checkVisibility() ? c.textContent : null; })()');
    const texts = () => evaluate('JSON.stringify([document.title, document.getElementById("monit-toolkit-summary")?.textContent ?? null, document.getElementById("monit-toolkit-problems")?.firstElementChild?.textContent ?? null])');
    const marked = () => evaluate('document.querySelectorAll("[data-monit-toolkit-filtered]").length');
    const typeIn = text => command('Input.insertText', { text });
    const focusField = () => evaluate('document.querySelector(' + JSON.stringify(field) + ').focus()');
    const setText = text => evaluate('(() => { const f = document.querySelector(' + JSON.stringify(field) + '); f.value = ' + JSON.stringify(text) + '; f.dispatchEvent(new Event("input", { bubbles: true })); })()');
    const fieldState = () => evaluate('(() => { const f = document.querySelector(' + JSON.stringify(field) + '); return f ? { value: f.value, focused: document.activeElement === f, start: f.selectionStart, end: f.selectionEnd } : null; })()');
    const held = () => evaluate('sessionStorage.getItem(' + JSON.stringify(heldKey) + ')');
    const isOn = id => evaluate('document.documentElement.getAttribute(' + JSON.stringify(tweakAttr) + ').split(" ").includes(' + JSON.stringify(id) + ')');
    const layout = () => evaluate('Array.from(document.querySelector("#header").parentElement.children, e => e.id || e.tagName).filter(id => id !== "header-row").join()');
    const reload = async (path = '/filter') => {
      expectedDocuments.push(settingsOrigin + path);
      await evaluate('window.fixtureReady = false');
      await command('Runtime.evaluate', { expression: 'location.reload()' });
      await until('window.fixtureReady');
      await settled();
    };
    // Monit's rows and tables as served, apart from our attribute and anything of ours inside them; links, forms and the refresh tag as snapshotted.
    const nativeSame = () => evaluate(`(() => {
      const clean = tr => { const c = tr.cloneNode(true); c.querySelectorAll('[data-monit-toolkit]').forEach(e => e.remove()); c.removeAttribute('data-monit-toolkit-filtered'); return c.outerHTML; };
      const bare = t => { const c = t.cloneNode(false); c.removeAttribute('data-monit-toolkit-filtered'); return c.outerHTML; };
      const served = new DOMParser().parseFromString(${JSON.stringify(pages.get('/filter'))}, 'text/html');
      const rows = doc => Array.from(doc.querySelectorAll('#header-row tr'), clean).join('\\n');
      const tables = doc => Array.from(doc.querySelectorAll('table#header-row'), bare).join('\\n');
      return rows(document) === rows(served) && tables(document) === tables(served) && window.nativeBefore === (${nativeSnapshot})();
    })()`);
    const basics = ['(1 not OK) Monit: fixture-node', '9 services: 7 OK, 1 failing, 1 initializing — sample-worker', null];

    await command('Emulation.clearDeviceMetricsOverride');
    await visit('/filter', settingsOrigin);
    await evaluate('localStorage.removeItem(' + JSON.stringify(settingsKey) + '); sessionStorage.clear()');
    await visit('/filter', settingsOrigin);
    await settled();
    // Off by default: nothing of ours, every service as Monit drew it.
    assert.equal(await evaluate(box('service-filter') + '.checked'), false, 'filter: off by default');
    assert.equal((await earlyState()).tweaks.includes('service-filter'), false);
    assert.equal(await evaluate('document.querySelector("#monit-toolkit-filter, [data-monit-toolkit-filtered]")'), null);
    assert.equal(await rowsShown(), every);
    assert.equal(await tablesShown(), 'true,true,true');
    const base = await texts();
    assert.deepEqual(JSON.parse(base), basics, 'filter: tab title and summary of the fixture');

    // On: one box after the summary line, labelled, no form, no count yet.
    await setFeature('service-filter', true);
    assert.equal(await evaluate('document.querySelectorAll("#monit-toolkit-filter").length'), 1);
    assert.equal(await layout(), 'header,monit-toolkit-summary,monit-toolkit-filter');
    assert.deepEqual(await evaluate(`(() => { const b = document.querySelector('#monit-toolkit-filter'), f = b.querySelector('input'), c = b.querySelector('.mt-count');
      return { ours: b.hasAttribute('data-monit-toolkit'), type: f.type, label: f.getAttribute('aria-label'), placeholder: f.placeholder, form: f.form, inForm: b.closest('form'), n: b.querySelectorAll('input').length,
        countHidden: !c.checkVisibility(), role: c.getAttribute('role'), countOurs: c.hasAttribute('data-monit-toolkit'), inputOurs: f.hasAttribute('data-monit-toolkit'), value: f.value }; })()`),
      { ours: true, type: 'search', label: 'Filter services', placeholder: 'Filter services', form: null, inForm: null, n: 1, countHidden: true, role: 'status', countOurs: true, inputOurs: true, value: '' });
    assert.equal(await rowsShown(), every);
    assert.equal(await marked(), 0, 'filter: no text, nothing marked');
    assert.equal((await storedSettings())['service-filter'], true);

    // Typing: matching rows only, emptied tables hidden with their headers, the count of matches of all.
    await focusField();
    await typeIn('wor');
    assert.equal(await rowsShown(), 'sample-worker|worker-queue|WORK-report', 'filter: wor');
    assert.equal(await tablesShown(), 'false,true,true');
    assert.equal(await evaluate('Array.from(document.querySelectorAll("table#header-row"), t => t.querySelector("th").checkVisibility()).join()'), 'false,true,true', 'filter: header of an emptied table is hidden with it');
    assert.equal(await countText(), '3 of 9');
    assert.equal(await marked(), 7, 'filter: six rows and one table');
    assert.equal(await texts(), base, 'filter: tab title, summary unchanged while filtering');
    assert.equal(await nativeSame(), true, 'filter: Monit\'s markup unchanged apart from our attribute');
    assert.equal(await evaluate('document.querySelectorAll("#header-row tr").length'), 12, 'filter: nothing removed');
    assert.equal(await evaluate('Array.from(document.querySelectorAll("#header-row tr:not(:has(th)) td:first-child a"), a => a.textContent).join("|")'), every, 'filter: nothing reordered');
    // Case and surrounding spaces do not matter; other queries.
    for (const [text, rows, tables, count] of [['  WoR  ', 'sample-worker|worker-queue|WORK-report', 'false,true,true', '3 of 9'], ['WORKER', 'sample-worker|worker-queue', 'false,true,false', '2 of 9'],
      ['ample-', 'sample-worker|sample-idle|sample-check', 'false,true,true', '3 of 9'], ['zzz', '', 'false,false,false', '0 of 9'], ['  ', every, 'true,true,true', null],
      ['sample-worker', 'sample-worker', 'false,true,false', '1 of 9']]) {
      await setText(text);
      assert.equal(await rowsShown(), rows, 'filter: "' + text + '"');
      assert.equal(await tablesShown(), tables, 'filter: tables for "' + text + '"');
      assert.equal(await countText(), count, 'filter: count for "' + text + '"');
      assert.equal(await texts(), base, 'filter: texts for "' + text + '"');
    }
    // Real typing: one character at a time shows the narrowing.
    await setText('');
    await focusField();
    await typeIn('s');
    assert.equal(await countText(), '4 of 9');
    await typeIn('a');
    assert.equal(await countText(), '3 of 9');
    await typeIn('x');
    assert.equal(await rowsShown(), '');
    assert.equal(await countText(), '0 of 9');
    await key('Backspace', 'Backspace', 8);
    assert.equal(await countText(), '3 of 9');
    // Clearing restores everything.
    await setText('');
    assert.equal(await rowsShown(), every);
    assert.equal(await tablesShown(), 'true,true,true');
    assert.equal(await marked(), 0);
    assert.equal(await countText(), null);
    assert.equal(await nativeSame(), true);

    // Composes with problems-only.
    await setFeature('problems-only', true);
    assert.equal(await layout(), 'header,monit-toolkit-summary,monit-toolkit-problems,monit-toolkit-filter');
    const withBar = JSON.parse(await texts());
    assert.deepEqual(withBar, [basics[0], basics[1], 'Showing 2 of 9 services']);
    assert.equal(await rowsShown(), problemsOnlyRows, 'problems only alone');
    assert.equal(await tablesShown(), 'false,true,false');
    await setText('wor');
    assert.equal(await rowsShown(), 'sample-worker', 'both: only the row both would show');
    assert.equal(await tablesShown(), 'false,true,false');
    assert.equal(await countText(), '1 of 9');
    assert.equal(await texts(), JSON.stringify(withBar), 'both: texts unchanged, the bar included');
    await setText('queue'); // Matches an OK row that problems-only hides: it stays hidden.
    assert.equal(await rowsShown(), '', 'a row problems-only hides is not shown by the filter');
    assert.equal(await tablesShown(), 'false,false,false');
    assert.equal(await countText(), '0 of 9');
    await setText('idle');
    assert.equal(await rowsShown(), 'sample-idle');
    assert.equal(await tablesShown(), 'false,true,false');
    await setText('queue');
    await setFeature('problems-only', false); // The filter alone.
    assert.equal(await rowsShown(), 'worker-queue', 'problems-only off: what the filter alone shows');
    assert.equal(await tablesShown(), 'false,true,false');
    assert.equal(await countText(), '1 of 9');
    await setText('wor');
    assert.equal(await rowsShown(), 'sample-worker|worker-queue|WORK-report');
    await setFeature('problems-only', true);
    assert.equal(await rowsShown(), 'sample-worker');
    await setFeature('service-filter', false); // Problems-only alone.
    assert.equal(await rowsShown(), problemsOnlyRows, 'filter off: what problems-only alone shows');
    assert.equal(await tablesShown(), 'false,true,false');
    assert.equal(await marked(), 0);
    assert.deepEqual(JSON.parse(await texts()), withBar);
    await setFeature('service-filter', true);
    assert.equal(await layout(), 'header,monit-toolkit-summary,monit-toolkit-problems,monit-toolkit-filter');
    assert.equal(await fieldState().then(s => s.value), '', 'filter off and on: the text was dropped');
    await setText('wor');
    await setFeature('problems-only', false);
    await setFeature('service-filter', false);
    assert.equal(await rowsShown(), every);
    assert.equal(await tablesShown(), 'true,true,true');
    await setFeature('service-filter', true);

    // Placement: after the problems bar, else the summary, else the banner, whichever feature is switched on later.
    const expectOrder = (summary, bar) => ['header', summary && 'monit-toolkit-summary', bar && 'monit-toolkit-problems', 'monit-toolkit-filter'].filter(Boolean).join();
    for (const filterFirst of [false, true]) for (const [summary, bar] of [[false, false], [true, false], [false, true], [true, true]]) {
      for (const [id, on] of [['service-filter', false], ['status-summary', false], ['problems-only', false]]) await setFeature(id, on);
      const steps = [['status-summary', summary], ['problems-only', bar]].filter(([, on]) => on);
      if (filterFirst) await setFeature('service-filter', true);
      for (const [id] of steps) await setFeature(id, true);
      if (!filterFirst) await setFeature('service-filter', true);
      assert.equal(await layout(), expectOrder(summary, bar), 'placement summary=' + summary + ' bar=' + bar + (filterFirst ? ' filter first' : ' filter last'));
    }
    await setFeature('problems-only', false);
    await setFeature('status-summary', true);
    assert.equal(await layout(), expectOrder(true, false));

    // Keys in the box. Escape clears and keeps focus; again it leaves the box.
    await setText('');
    await focusField();
    await typeIn('wor');
    assert.deepEqual(await fieldState(), { value: 'wor', focused: true, start: 3, end: 3 });
    await key('Escape', 'Escape', 27);
    assert.deepEqual(await fieldState(), { value: '', focused: true, start: 0, end: 0 }, 'Escape clears and keeps focus');
    assert.equal(await rowsShown(), every);
    assert.equal(await countText(), null);
    assert.equal(await isOn('service-filter'), true);
    await key('Escape', 'Escape', 27);
    assert.equal((await fieldState()).focused, false, 'a second Escape leaves the box');
    assert.equal(await held(), null, 'nothing is kept for an empty, unfocused box');
    // Enter does nothing: no form, no navigation, no request.
    await focusField();
    await typeIn('wor');
    const before = requests.length;
    await evaluate('window.stay = 1');
    await key('Enter', 'Enter', 13);
    await delay(300);
    assert.equal(requests.length, before, 'Enter sends no request');
    assert.equal(await evaluate('window.stay === 1 && location.pathname === "/filter" && location.search === "" && location.hash === ""'), true);
    assert.deepEqual(await fieldState(), { value: 'wor', focused: true, start: 3, end: 3 });
    assert.equal(await rowsShown(), 'sample-worker|worker-queue|WORK-report');
    assert.deepEqual(posts, [], 'no form was submitted');
    // Escape with wall mode on: the box takes it, and wall mode stays.
    await setFeature('wall-mode', true);
    await focusField();
    await key('Escape', 'Escape', 27);
    assert.equal((await fieldState()).value, '');
    assert.equal(await isOn('wall-mode'), true, 'wall mode survives the first Escape');
    await key('Escape', 'Escape', 27);
    assert.equal((await fieldState()).focused, false);
    assert.equal(await isOn('wall-mode'), true, 'wall mode survives the second Escape');
    assert.equal(await evaluate('getComputedStyle(document.querySelector("#nav")).display'), 'none');
    await setFeature('wall-mode', false);
    // With the panel open: Escape in the box clears and leaves the box, and does not close the panel; the next one does.
    await click('#monit-toolkit-settings');
    assert.equal(await panelOpen(), true);
    await focusField();
    await typeIn('wor');
    await key('Escape', 'Escape', 27);
    assert.equal((await fieldState()).value, '');
    assert.equal(await panelOpen(), true, 'Escape that clears the box leaves the panel open');
    await key('Escape', 'Escape', 27);
    assert.equal((await fieldState()).focused, false);
    assert.equal(await panelOpen(), true, 'Escape that leaves the box leaves the panel open');
    await key('Escape', 'Escape', 27);
    assert.equal(await panelClosed(), true, 'the next Escape closes the panel as before');
    assert.equal(await isOn('service-filter'), true);

    // Narrow window: no sideways scroll, tables stay hidden despite narrow-tables.
    {
      await command('Emulation.setDeviceMetricsOverride', { width: 375, height: 800, deviceScaleFactor: 1, mobile: false });
      await until('innerWidth === 375');
      await setText('wor');
      assert.equal(await tablesShown(), 'false,true,true', 'filter at 375px: emptied table stays hidden');
      assert.equal(await rowsShown(), 'sample-worker|worker-queue|WORK-report');
      assert.equal(await evaluate('document.documentElement.scrollWidth <= innerWidth && document.body.scrollWidth <= innerWidth'), true, 'filter at 375px: no sideways scroll');
      assert.equal(await evaluate('(() => { const r = document.querySelector("#monit-toolkit-filter").getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth; })()'), true);
      await command('Emulation.clearDeviceMetricsOverride');
      await until('innerWidth !== 375');
      await setText('');
    }

    // The box is quiet and readable in both themes, and grows in wall mode.
    for (const dark of [true, false]) {
      if ((await evaluate(box('theme') + '.checked')) !== dark) await evaluate(box('theme') + '.click()');
      await setText('wor');
      const look = await evaluate(`(() => { const f = document.querySelector('${field}'), c = document.querySelector('${sel} .mt-count'), d = document.querySelector('${sel}');
        const fs = getComputedStyle(f), cs = getComputedStyle(c);
        return { fColor: fs.color, fBg: fs.backgroundColor, cColor: cs.color, page: getComputedStyle(document.body).backgroundColor, size: fs.fontSize, line: getComputedStyle(d).fontSize, w: f.getBoundingClientRect().width }; })()`);
      const label = dark ? 'filter dark' : 'filter light';
      assert.ok(contrast(look.fColor, look.fBg) >= 4.5, label + ' text in the box ' + contrast(look.fColor, look.fBg));
      assert.ok(contrast(look.cColor, look.page) >= 4.5, label + ' count ' + contrast(look.cColor, look.page));
      assert.equal(look.size, look.line, label + ': the box takes its size from the line');
      assert.equal(look.line, '13px');
      await setFeature('wall-mode', true);
      const big = await evaluate('[getComputedStyle(document.querySelector("' + field + '")).fontSize, getComputedStyle(document.querySelector("' + sel + ' .mt-count")).fontSize]');
      assert.deepEqual(big, ['20px', '20px'], label + ' wall mode enlarges the box and the count');
      assert.equal(await evaluate('(() => { const r = document.querySelector("' + sel + '").getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth; })()'), true);
      await setFeature('wall-mode', false);
    }
    await setText('');
    if ((await evaluate(box('theme') + '.checked')) !== true) await evaluate(box('theme') + '.click()');

    // The reload (Monit's own is the same navigation): text, filtering, focus and caret come back.
    await focusField();
    await typeIn('work');
    await key('ArrowLeft', 'ArrowLeft', 37);
    await key('ArrowLeft', 'ArrowLeft', 37);
    assert.deepEqual(await fieldState(), { value: 'work', focused: true, start: 2, end: 2 });
    await reload();
    assert.deepEqual(await fieldState(), { value: 'work', focused: true, start: 2, end: 2 }, 'reload: text, focus and caret restored');
    assert.equal(await rowsShown(), 'sample-worker|worker-queue|WORK-report', 'reload: filter applied again');
    assert.equal(await tablesShown(), 'false,true,true');
    assert.equal(await countText(), '3 of 9');
    assert.equal(await texts(), base);
    assert.equal(await nativeSame(), true);
    await typeIn('X'); // Typing goes on where the caret was.
    assert.equal((await fieldState()).value, 'woXrk');
    await key('Escape', 'Escape', 27);
    // A selection and the other way of reloading (a navigation to the same address).
    await typeIn('worker');
    await evaluate('document.querySelector("' + field + '").setSelectionRange(1, 4, "backward")');
    await visit('/filter', settingsOrigin);
    await settled();
    assert.deepEqual(await fieldState(), { value: 'worker', focused: true, start: 1, end: 4 }, 'reload by navigation: selection restored');
    assert.equal(await evaluate('document.querySelector("' + field + '").selectionDirection'), 'backward');
    assert.equal(await rowsShown(), 'sample-worker|worker-queue');
    // The box was not focused when the page was left: the text and the filter come back, the focus does not.
    await evaluate('document.querySelector("#monit-toolkit-settings").focus()');
    assert.equal((await fieldState()).focused, false);
    await reload();
    assert.deepEqual([(await fieldState()).value, (await fieldState()).focused], ['worker', false], 'reload: text back, focus not stolen');
    assert.equal(await evaluate('document.activeElement === document.body'), true, 'reload: nothing took the focus');
    assert.equal(await rowsShown(), 'sample-worker|worker-queue');
    assert.equal(await countText(), '2 of 9');
    // Never focused: filled in without the box ever having focus.
    await evaluate('sessionStorage.clear()');
    await visit('/filter', settingsOrigin);
    await settled();
    await setText('wor');
    assert.equal((await fieldState()).focused, false);
    await reload();
    assert.equal((await fieldState()).value, 'wor');
    assert.equal((await fieldState()).focused, false, 'reload: focus not taken when the box never had it');
    assert.equal(await evaluate('document.activeElement === document.body'), true);
    assert.equal(await rowsShown(), 'sample-worker|worker-queue|WORK-report');
    // Corrupt or odd records are ignored.
    for (const bad of ['not json', '{"text":5}', 'null', '[]', '{"text":"wor","focus":true,"start":"x","end":-1,"direction":"sideways"}']) {
      await visit('/sample-worker', settingsOrigin); // No box here, so nothing rewrites the record on the way out.
      await evaluate('sessionStorage.setItem(' + JSON.stringify(heldKey) + ', ' + JSON.stringify(bad) + ')');
      await visit('/filter', settingsOrigin);
      await settled();
      const state = await fieldState();
      assert.equal(typeof state.value, 'string', 'odd record: ' + bad);
      if (bad.startsWith('{"text":"wor"')) assert.equal(state.value, 'wor');
      else assert.equal(state.value, '', 'odd record ignored: ' + bad);
    }

    // Blocked session storage: the filter works for this page view, nothing throws.
    await evaluate('sessionStorage.clear()');
    await visit('/nosession', settingsOrigin);
    await settled();
    assert.equal(await evaluate('(() => { try { sessionStorage; return "readable"; } catch { return "blocked"; } })()'), 'blocked');
    assert.equal(await evaluate('document.querySelectorAll("#monit-toolkit-filter").length'), 1);
    await focusField();
    await typeIn('wor');
    assert.equal(await rowsShown(), 'sample-worker|worker-queue|WORK-report', 'blocked storage: still filters');
    assert.equal(await countText(), '3 of 9');
    await key('Escape', 'Escape', 27);
    assert.equal(await rowsShown(), every);
    await typeIn('wor');
    await reload('/nosession');
    assert.equal((await fieldState()).value, '', 'blocked storage: nothing survives the reload');
    assert.equal(await rowsShown(), every);
    await setFeature('service-filter', false); // Cleanup with blocked storage.
    assert.equal(await evaluate('document.querySelector("#monit-toolkit-filter")'), null);
    await setFeature('service-filter', true);

    // Other pages: no box, nothing marked, and the stored text is left alone there.
    await visit('/filter', settingsOrigin);
    await settled();
    await setText('wor');
    await focusField();
    for (const path of ['/sample-worker', '/_runtime', '/_viewlog', '/_about', '/missing', '/bad', '/lookalike-nav', '/lookalike-buttons']) {
      await visit(path, settingsOrigin);
      await settled();
      assert.equal(await evaluate('document.querySelector("#monit-toolkit-filter, [data-monit-toolkit-filtered]")'), null, path + ': no box');
    }
    // Home: the text is back, filtered, and nothing steals the focus unless it was in the box.
    await visit('/filter', settingsOrigin);
    await settled();
    assert.equal((await fieldState()).value, 'wor');
    assert.equal(await rowsShown(), 'sample-worker|worker-queue|WORK-report');

    // Off: the box, the attributes and the stored text are gone, it stays off after a reload, and a second injection does not bring it back.
    await evaluate(source);
    assert.equal(await evaluate('document.querySelectorAll("#monit-toolkit-filter").length'), 1, 'one box after a second injection');
    assert.equal(await marked(), 7);
    assert.notEqual(await held(), null);
    await setFeature('service-filter', false);
    assert.equal(await evaluate('document.querySelector("#monit-toolkit-filter")'), null);
    assert.equal(await marked(), 0, 'switched off: no attribute left');
    assert.equal(await held(), null, 'switched off: stored text deleted');
    assert.equal(await rowsShown(), every);
    assert.equal(await tablesShown(), 'true,true,true');
    assert.equal(await nativeSame(), true);
    assert.equal((await storedSettings())['service-filter'], false);
    await reload();
    assert.equal(await evaluate('document.querySelector("#monit-toolkit-filter")'), null, 'off after reload');
    assert.equal((await earlyState()).tweaks.includes('service-filter'), false);
    assert.equal(await held(), null);
    assert.equal(await rowsShown(), every);
    // Switched off on another page: the stored text goes too.
    await setFeature('service-filter', true);
    await focusField();
    await typeIn('wor');
    assert.notEqual(await held(), null);
    await visit('/sample-worker', settingsOrigin);
    await settled();
    assert.notEqual(await held(), null);
    await setFeature('service-filter', false);
    assert.equal(await held(), null, 'switched off on a service page: stored text deleted');
    // Reset: box, attributes and text gone; the feature off.
    await visit('/filter', settingsOrigin);
    await settled();
    await setFeature('service-filter', true);
    await focusField();
    await typeIn('wor');
    assert.equal(await marked(), 7);
    await evaluate('document.querySelector("#monit-toolkit-panel button").click()');
    assert.equal(await evaluate(box('service-filter') + '.checked'), false);
    assert.equal(await evaluate('document.querySelector("#monit-toolkit-filter")'), null);
    assert.equal(await marked(), 0);
    assert.equal(await held(), null);
    assert.equal(await stored(settingsKey), null);
    assert.equal(await rowsShown(), every);
    await reload();
    assert.equal(await evaluate('document.querySelector("#monit-toolkit-filter")'), null);

    // Not Monit: no box and nothing of ours at all. A smaller overview (one table) has its box.
    await setFeature('service-filter', true);
    for (const path of ['/_ping', '/lookalike-nav', '/lookalike-about', '/other/_about', '/lookalike-error']) {
      await visit(path, settingsOrigin);
      await settled();
      assert.equal(await evaluate('document.querySelector("#monit-toolkit-filter")'), null, path);
      assert.equal(await bare(), true, path);
    }
    await visit('/one', settingsOrigin);
    await settled();
    assert.equal(await evaluate('document.querySelectorAll("#monit-toolkit-filter").length'), 1, '/one: a one-table overview has a box');
    await setText('zzz');
    assert.equal(await tablesShown(), 'false');
    assert.equal(await countText(), '0 of 1');
    await visit('/filter', settingsOrigin);
    await evaluate('localStorage.removeItem(' + JSON.stringify(settingsKey) + '); sessionStorage.clear()');

    // keyboard-shortcuts: h Home, r Runtime, s settings, / filter; single unmodified keys, never while typing. (Inside the service-filter block: it uses its helpers.)
    {
      const settled = async () => { await until('document.readyState === "complete"'); await delay(200); };
      const keyDefs = { h: ['h', 'KeyH', 72], r: ['r', 'KeyR', 82], s: ['s', 'KeyS', 83], '/': ['/', 'Slash', 191], H: ['H', 'KeyH', 72], R: ['R', 'KeyR', 82], S: ['S', 'KeyS', 83], x: ['x', 'KeyX', 88] };
      const [ALT, CTRL, META, SHIFT] = [1, 2, 4, 8];
      // A key press as the browser delivers it: a character key carries its text unless Ctrl, Alt or Meta is held (then it is a shortcut, not typing).
      const press = async (name, { modifiers = 0, repeat = false } = {}) => {
        const [keyName, code, virtualKey] = keyDefs[name];
        const text = modifiers & (ALT | CTRL | META) ? undefined : keyName;
        for (const type of [text ? 'keyDown' : 'rawKeyDown', 'keyUp'])
          await command('Input.dispatchKeyEvent', { type, key: keyName, code, windowsVirtualKeyCode: virtualKey, modifiers, autoRepeat: repeat && type !== 'keyUp', text: type === 'keyDown' ? text : undefined });
      };
      const watch = () => evaluate('window.seen = []; window.addEventListener("keydown", e => window.seen.push({ key: e.key, prevented: e.defaultPrevented }))');
      const lastSeen = () => evaluate('window.seen.at(-1) ?? null');
      const where = () => evaluate('location.pathname');
      const listeners = () => evaluate('window.keyListeners');
      const arrive = async () => { await settled(); await watch(); };
      // The key goes to the page, which follows a link: one request, for `to`.
      const follows = async (label, name, to, options) => {
        const before = requests.length;
        expectedDocuments.push(settingsOrigin + to);
        await evaluate('window.fixtureReady = false');
        await press(name, options);
        await until('location.pathname === ' + JSON.stringify(to) + ' && window.fixtureReady');
        assert.deepEqual(requests.slice(before), [settingsOrigin + to], label + ': one request, for ' + to);
        await arrive();
      };
      // Nothing happens: no request, the same page. `prevented`: what the page saw of the default action.
      const stays = async (label, name, { prevented = false, ...options } = {}) => {
        const [before, there, seen] = [requests.length, await where(), await evaluate('window.seen.length')];
        await press(name, options);
        await delay(250);
        assert.equal(requests.length, before, label + ': no request');
        assert.equal(await where(), there, label + ': same page');
        assert.equal(await evaluate('window.seen.length'), seen + 1, label + ': the page saw the key');
        assert.equal((await lastSeen()).prevented, prevented, label + ': default action ' + (prevented ? 'prevented' : 'left alone'));
      };
      const blurAll = () => evaluate('document.activeElement && document.activeElement.blur()');
      const panelShut = async label => assert.equal(await panelClosed(), true, label + ': the panel stays closed');
      // The gear's own handler gives the first checkbox the focus when it opens the panel: so does the key.
      const opensPanel = async label => {
        await press('s');
        assert.equal(await panelOpen(), true, label + ': s opens the panel');
        assert.equal(await focused(panel + '.querySelector("input")'), true, label + ': focus goes to the first checkbox, as for a click on the gear');
        assert.equal((await lastSeen()).prevented, true, label + ': the key was used');
        await press('s'); // The focus is still in the checkbox, which takes no text: the key closes the panel.
        assert.equal(await panelClosed(), true, label + ': s closes it again, with no blur in between');
        // The key makes the gear's own click, which leaves the focus on the checkbox that is now hidden; the key then gives it to the gear, as Escape does.
        assert.equal(await focused(opener), true, label + ': the focus goes back to the gear');
      };

      await command('Emulation.clearDeviceMetricsOverride');
      await visit('/', settingsOrigin);
      await evaluate('localStorage.removeItem(' + JSON.stringify(settingsKey) + '); sessionStorage.clear()');
      await visit('/', settingsOrigin);
      await settled();
      await watch();
      // Off by default: no listener, no key does anything.
      assert.equal(await evaluate(box('keyboard-shortcuts') + '.checked'), false, 'keys: off by default');
      assert.equal((await earlyState()).tweaks.includes('keyboard-shortcuts'), false);
      const base = await listeners(); // The settings panel's own Escape handler.
      for (const name of ['s', 'h', 'r', '/']) await stays('off ' + name, name);
      await panelShut('off');
      await setFeature('keyboard-shortcuts', true);
      assert.equal(await listeners(), base + 1, 'keys: one keydown listener of ours on the document');
      assert.equal((await storedSettings())['keyboard-shortcuts'], true);
      await blurAll();

      // The overview: h is already Home, / has no box to go to, s opens the panel, r follows Monit's link in the banner.
      await stays('overview h', 'h');
      await stays('overview /', '/');
      for (const name of ['H', 'R', 'S', 'x']) await stays('overview ' + name, name);
      await panelShut('overview');
      await opensPanel('overview');
      await follows('overview r', 'r', '/_runtime');
      // The Runtime page: Home is the first link of the top bar; Runtime is where we are; s works; / has no box.
      await stays('runtime r', 'r');
      await stays('runtime /', '/');
      await opensPanel('runtime');
      await follows('runtime h', 'h', '/');
      await visit('/sample-worker', settingsOrigin);
      await arrive();
      await stays('service r', 'r');
      await stays('service /', '/');
      await opensPanel('service');
      await follows('service h', 'h', '/');
      await visit('/_viewlog', settingsOrigin);
      await arrive();
      await stays('log r', 'r');
      await stays('log /', '/');
      await opensPanel('log');
      // There is no key for the log; typing in its text area is typing.
      await evaluate('document.querySelector("#main textarea").focus()');
      for (const name of ['h', 'r', 's', '/']) await stays('log text area ' + name, name);
      await panelShut('log text area');
      await blurAll();
      await follows('log h', 'h', '/');
      // A checkbox in the open panel is not a text field (0.3.29; before, any input was): s closes the panel from it, h still follows Home (a letter does
      // nothing to a checkbox, and every switch is saved as it is made, so leaving the page loses nothing), and Escape closes the panel as before.
      await visit('/sample-worker', settingsOrigin);
      await arrive();
      await evaluate(opener + '.click()');
      assert.equal(await panelOpen(), true);
      await evaluate(box('hide-promo') + '.focus()');
      await press('s');
      assert.equal(await panelClosed(), true, 'panel checkbox s: closes the panel');
      assert.equal(await focused(opener), true, 'panel checkbox s: the focus goes back to the gear');
      assert.equal(await where(), '/sample-worker', 'panel checkbox s: same page');
      await evaluate(opener + '.click()');
      await evaluate(box('hide-promo') + '.focus()');
      assert.equal(await focused(box('hide-promo')), true);
      await follows('panel checkbox h', 'h', '/');
      await visit('/sample-worker', settingsOrigin);
      await arrive();
      await evaluate(opener + '.click()');
      await evaluate(box('hide-promo') + '.focus()');
      await key('Escape', 'Escape', 27);
      assert.equal(await panelClosed(), true);
      // Which inputs take text. Keys do nothing in these (and are left alone) ...
      const probeInput = async (type, act) => {
        await evaluate(`(() => { document.querySelectorAll('[id^=probe-]').forEach(e => e.remove()); const i = document.createElement('input');
          ${type === null ? '' : 'i.type = ' + JSON.stringify(type) + ';'} i.id = 'probe-' + ${JSON.stringify(type)}; document.body.append(i); i.focus(); })()`);
        assert.equal(await evaluate('document.activeElement.id === "probe-' + type + '"'), true, 'input type ' + type + ' takes the focus');
        await act();
        await evaluate('document.querySelectorAll("[id^=probe-]").forEach(e => e.remove())');
      };
      for (const type of ['text', 'search', 'email', 'url', 'tel', 'password', 'number', 'date', 'time', 'month', 'week', 'datetime-local', null])
        await probeInput(type, async () => { for (const name of ['h', 's', 'r']) await stays('input type ' + type + ' ' + name, name); });
      await panelShut('text inputs');
      // ... and in these they work: s opens the panel and, from the focus it takes, closes it again.
      for (const type of ['checkbox', 'radio', 'button', 'submit', 'reset', 'image', 'range', 'color', 'file'])
        await probeInput(type, async () => {
          await press('s');
          assert.equal(await panelOpen(), true, 'input type ' + type + ': s opens the panel');
          await press('s');
          assert.equal(await panelClosed(), true, 'input type ' + type + ': s closes it');
        });
      await evaluate('window.focus && document.activeElement && document.activeElement.blur()');

      // Ignored: Ctrl, Alt or Meta held, a repeat, Shift, composition, a key something else already handled, and the fields.
      await evaluate('window.preventKey = false; window.addEventListener("keydown", e => { if (window.preventKey) e.preventDefault(); }, true)');
      for (const [label, name, options] of [['Ctrl+h', 'h', { modifiers: CTRL }], ['Alt+h', 'h', { modifiers: ALT }], ['Meta+h', 'h', { modifiers: META }],
        ['Ctrl+Shift+h', 'H', { modifiers: CTRL | SHIFT }], ['repeat h', 'h', { repeat: true }], ['Shift+h', 'H', { modifiers: SHIFT }]]) await stays('service ' + label, name, options);
      for (const [label, name, options] of [['Ctrl+s', 's', { modifiers: CTRL }], ['Alt+s', 's', { modifiers: ALT }], ['Meta+s', 's', { modifiers: META }], ['repeat s', 's', { repeat: true }], ['Shift+s', 'S', { modifiers: SHIFT }]])
        await stays('service ' + label, name, options);
      await panelShut('modified keys');
      await evaluate('window.preventKey = true');
      await stays('service s after another handler used it', 's', { prevented: true });
      await stays('service h after another handler used it', 'h', { prevented: true });
      await evaluate('window.preventKey = false');
      await panelShut('handled keys');
      await evaluate('document.dispatchEvent(new KeyboardEvent("keydown", { key: "s", isComposing: true, bubbles: true, cancelable: true }))');
      await panelShut('composing');
      await evaluate(`(() => { const e = document.createElement('div'); e.contentEditable = 'true'; e.id = 'probe-edit'; e.textContent = 'x'; document.body.append(e);
        const s = document.createElement('select'); s.id = 'probe-select'; s.innerHTML = '<option>a</option>'; document.body.append(s);
        const i = document.createElement('input'); i.id = 'probe-input'; document.body.append(i); })()`);
      for (const id of ['probe-edit', 'probe-select', 'probe-input']) {
        await evaluate('document.getElementById(' + JSON.stringify(id) + ').focus()');
        for (const name of ['h', 's', 'r']) await stays(id + ' ' + name, name);
      }
      await panelShut('fields');
      await evaluate('document.querySelectorAll("[id^=probe-]").forEach(e => e.remove())');
      await blurAll();
      // Ctrl+R is the browser's reload: not used, not prevented, on the overview where r would follow the Runtime link.
      await visit('/', settingsOrigin);
      await arrive();
      await stays('overview Ctrl+r', 'r', { modifiers: CTRL });
      await stays('overview Meta+r', 'r', { modifiers: META });
      await stays('overview Alt+r', 'r', { modifiers: ALT });
      await stays('overview Shift+r', 'R', { modifiers: SHIFT });

      // With the filter on: / focuses the box and selects its text, and keeps the browser's quick find from opening; nothing else in the box is a shortcut.
      await visit('/filter', settingsOrigin);
      await settled();
      await setFeature('service-filter', true);
      await watch();
      await focusField();
      await typeIn('wor');
      await blurAll();
      await stays('filter /', '/', { prevented: true });
      assert.deepEqual(await fieldState(), { value: 'wor', focused: true, start: 0, end: 3 }, 'filter: / focuses the box with its text selected');
      for (const name of ['h', 'r', 's']) await press(name); // Typing replaces the selection and goes on.
      await delay(250);
      assert.deepEqual(await fieldState(), { value: 'hrs', focused: true, start: 3, end: 3 }, 'keys typed in the filter box are typing');
      assert.equal(await where(), '/filter');
      await panelShut('filter box');
      await press('/');
      assert.equal((await fieldState()).value, 'hrs/', 'filter: / typed in the box is a character');
      assert.equal((await lastSeen()).prevented, false);
      await key('Escape', 'Escape', 27);
      await key('Escape', 'Escape', 27);
      // With the filter switched off, / is left to the browser again.
      await setFeature('service-filter', false);
      await blurAll();
      await stays('filter off /', '/');

      // Wall mode on the overview: the top bar is hidden, h still does nothing, the others work.
      await setFeature('service-filter', true);
      await setFeature('wall-mode', true);
      await blurAll();
      assert.equal(await evaluate('getComputedStyle(document.querySelector("#nav")).display'), 'none');
      await stays('wall h', 'h');
      await stays('wall /', '/', { prevented: true });
      assert.equal((await fieldState()).focused, true);
      await blurAll();
      await opensPanel('wall');
      assert.equal(await isOn('wall-mode'), true, 'wall mode stays on');
      await follows('wall r', 'r', '/_runtime');
      await visit('/filter', settingsOrigin);
      await settled();
      await setFeature('wall-mode', false);
      await setFeature('service-filter', false);

      // Pages that are not Monit's own shell: no listener of ours, no effect.
      for (const page of ['/_about', '/missing', '/bad']) {
        await visit(page, settingsOrigin);
        await settled();
        await watch();
        assert.equal(await listeners(), base, page + ': only the panel\'s own listener');
        for (const name of ['h', 'r', 's', '/']) await stays(page + ' ' + name, name);
        await panelShut(page);
      }
      await visit('/lookalike-nav', settingsOrigin);
      await settled();
      await watch();
      assert.equal(await listeners(), 0, 'lookalike: no listener at all');
      for (const name of ['h', 'r', 's', '/']) await stays('lookalike ' + name, name);
      assert.equal(await bare(), true);

      // A second injection does not double an action; off removes the listener, also after a reload; Reset turns it off.
      await visit('/sample-worker', settingsOrigin);
      await arrive();
      assert.equal(await listeners(), base + 1);
      await evaluate(source);
      assert.equal(await listeners(), base + 1, 'a second injection adds no listener');
      await press('s');
      assert.equal(await panelOpen(), true, 'a second injection: one key press, one toggle');
      await blurAll();
      await press('s');
      assert.equal(await panelClosed(), true);
      await setFeature('keyboard-shortcuts', false);
      assert.equal(await listeners(), base, 'off: the listener is removed');
      await blurAll();
      for (const name of ['s', 'h', 'r', '/']) await stays('switched off ' + name, name);
      await panelShut('switched off');
      assert.equal((await storedSettings())['keyboard-shortcuts'], false);
      await visit('/sample-worker', settingsOrigin);
      await arrive();
      assert.equal((await earlyState()).tweaks.includes('keyboard-shortcuts'), false, 'off after a reload');
      assert.equal(await listeners(), base);
      for (const name of ['s', 'h']) await stays('after reload ' + name, name);
      await panelShut('after reload');
      await setFeature('keyboard-shortcuts', true);
      assert.equal(await listeners(), base + 1);
      await evaluate('document.querySelector("#monit-toolkit-panel button").click()'); // Reset to defaults.
      assert.equal(await evaluate(box('keyboard-shortcuts') + '.checked'), false, 'Reset turns it off');
      assert.equal(await listeners(), base, 'Reset removes the listener');
      await blurAll();
      await stays('after Reset s', 's');
      await panelShut('after Reset');
      assert.equal(await stored(settingsKey), null);
      await evaluate('localStorage.removeItem(' + JSON.stringify(settingsKey) + '); sessionStorage.clear()');
    }
  }
  // Known origin: HTML pages that are not Monit get the early theme, then lose all of it.
  for (const path of ['/_ping', '/lookalike-nav', '/lookalike-about', '/other/_about', '/lookalike-error', '/lookalike-buttons']) {
    await visit(path);
    assert.deepEqual(await earlyState(), applied('light'), path);
    assert.equal(await evaluate(button), null, path);
    assert.equal(await evaluate(opener), null, path);
    assert.equal(await evaluate(panel), null, path);
    assert.equal(await bare(), true, path);
    assert.equal(await evaluate('document.title === window.titleBefore'), true, path + ' title untouched');
    assert.equal(await evaluate('document.querySelector("[data-monit-toolkit]")'), null, path + ' nothing of ours inserted');
  }
  // A lookalike with a stop form in a #buttons table is not Monit: no dialog, the form submits.
  await pressSubmit('lookalike', 'input[value="Stop outside"]', { ask: null, sent: bodyFor('stop'), to: '/sample-worker' });
  // Failure isolation: a feature that throws in run, or in its cleanup, must not stop the others. Fresh origin, test copies of the script (see summaryRun).
  {
    const logged = () => evaluate('window.errorLog');
    const runError = [['Monit Toolkit: status-summary failed', 'Error: test failure in status-summary']];
    const cleanError = [['Monit Toolkit: status-summary failed', 'Error: test failure in the cleanup of status-summary']];
    const summary = 'document.querySelectorAll("#monit-toolkit-summary").length';
    const ages = 'document.querySelectorAll(".mt-ago").length';
    const filterBox = 'document.querySelectorAll("#monit-toolkit-filter input").length';
    const quiet = async (what, act) => { // Nothing uncaught while act() runs.
      const errors = failures.length;
      await act();
      await evaluate('1');
      assert.deepEqual(failures.slice(errors), [], what + ': nothing thrown');
    };
    const themeWorks = async what => { // The top-bar button still switches the theme, and the panel still opens.
      const before = await evaluate(pressed);
      await click('#monit-toolkit-toggle');
      assert.notEqual(await evaluate(pressed), before, what + ' theme switches');
      await click('#monit-toolkit-toggle');
      assert.equal(await evaluate(pressed), before, what);
      await click('#monit-toolkit-settings');
      assert.equal(await panelOpen(), true, what + ' panel opens');
      await click('#monit-toolkit-settings');
      assert.equal(await panelClosed(), true, what + ' panel closes');
    };
    // 1. status-summary throws when it starts.
    await visit('/fx-run', failOrigin);
    assert.deepEqual(await earlyState(), none, 'run failure: first visit applies nothing early');
    assert.deepEqual(await logged(), runError, 'run failure: exactly one error, with the feature\'s id');
    assert.equal(await evaluate(summary), 0, 'run failure: the failed feature shows nothing');
    assert.equal(await evaluate(ages), 1, 'run failure: relative-times (after it in the list) started');
    assert.equal(await evaluate('localStorage.getItem(' + JSON.stringify(pref) + ')'), 'dark', 'run failure: the address is still marked known');
    assert.equal(await evaluate('document.title'), pageTitles['/'], 'run failure: tab-status (before it) works');
    await themeWorks('run failure');
    await setFeature('service-filter', true);
    await setFeature('keyboard-shortcuts', true);
    assert.equal(await evaluate(filterBox), 1, 'run failure: service-filter starts when switched on');
    assert.deepEqual(await logged(), runError, 'run failure: switching other features on does not try the failed one again');
    await visit('/fx-run', failOrigin);
    assert.equal((await earlyState()).theme, 'dark', 'run failure: the next load themes the page early');
    assert.deepEqual(await logged(), runError, 'run failure: one error on the second load');
    assert.equal(await evaluate(ages), 1, 'run failure: relative-times starts on load');
    assert.equal(await evaluate(filterBox), 1, 'run failure: service-filter (second to last) starts on load');
    await key('s', 'KeyS', 83);
    assert.equal(await panelOpen(), true, 'run failure: keyboard-shortcuts (last in the list) starts on load: s opens the panel');
    await evaluate(opener + '.click()');
    assert.equal(await panelClosed(), true);
    await themeWorks('run failure, after a reload');
    await quiet('run failure: switching others', async () => {
      await setFeature('relative-times', false);
      assert.equal(await evaluate(ages), 0, 'run failure: relative-times off');
      await setFeature('relative-times', true);
      assert.equal(await evaluate(ages), 1, 'run failure: relative-times on again');
      await setFeature('service-filter', false);
      assert.equal(await evaluate(filterBox), 0);
      await setFeature('service-filter', true);
      assert.equal(await evaluate(filterBox), 1);
    });
    assert.deepEqual(await logged(), runError, 'run failure: still one error after switching others');
    await quiet('run failure: the failed feature off and on', async () => {
      await setFeature('status-summary', false);
      assert.deepEqual(await logged(), runError, 'run failure: nothing to clean up, nothing more logged');
      await setFeature('status-summary', true);
    });
    assert.deepEqual(await logged(), [...runError, ...runError], 'run failure: switched on again, it is tried again, and logged again');
    assert.equal(await evaluate(ages), 1);
    // 2. status-summary's cleanup throws.
    await evaluate('localStorage.removeItem(' + JSON.stringify(settingsKey) + ')');
    await visit('/fx-clean', failOrigin);
    assert.deepEqual(await logged(), [], 'cleanup failure: nothing logged while nothing is switched');
    assert.equal(await evaluate(summary), 1, 'cleanup failure: the summary shows');
    await quiet('cleanup failure: off', async () => { await setFeature('status-summary', false); });
    assert.deepEqual(await logged(), cleanError, 'cleanup failure: exactly one error, with the feature\'s id');
    assert.equal(await evaluate(summary), 0, 'cleanup failure: the feature did stop');
    assert.equal((await storedSettings())['status-summary'], false, 'cleanup failure: the switch was saved');
    await quiet('cleanup failure: switching others', async () => {
      await setFeature('relative-times', false);
      assert.equal(await evaluate(ages), 0);
      await setFeature('relative-times', true);
      assert.equal(await evaluate(ages), 1);
      await setFeature('service-filter', true);
      assert.equal(await evaluate(filterBox), 1);
      await setFeature('keyboard-shortcuts', true);
    });
    await key('s', 'KeyS', 83);
    assert.equal(await panelOpen(), true, 'cleanup failure: keyboard-shortcuts works');
    await evaluate(opener + '.click()');
    await themeWorks('cleanup failure');
    await quiet('cleanup failure: back on', async () => { await setFeature('status-summary', true); });
    assert.equal(await evaluate(summary), 1, 'cleanup failure: counted as stopped, so it starts again');
    assert.deepEqual(await logged(), cleanError, 'cleanup failure: no second error');
    await evaluate('localStorage.removeItem(' + JSON.stringify(settingsKey) + ')');
  }
  // Non-HTML responses are never touched at all.
  await visit('/plain');
  assert.deepEqual(await earlyState(), none);
  assert.equal(await bare(), true);
  await visit('/xml');
  assert.deepEqual(await earlyState(), none); // Chrome's XML viewer has a body; nothing was applied.
  assert.equal(await evaluate('document.getElementById("monit-toolkit-style") === null && !document.documentElement.hasAttribute("data-monit-toolkit-theme")'), true);
  await visit('/frame'); // A non-Monit HTML page with a Monit frame in it.
  assert.deepEqual(await earlyState(), applied('light'));
  assert.equal(await bare(), true);
  expectedDocuments.push(origin + '/sample-worker');
  await until('document.querySelector("iframe").contentDocument?.querySelector("#nav")');
  await evaluate('document.querySelector("iframe").contentWindow.eval(' + JSON.stringify(source) + ')');
  assert.equal(await evaluate('document.querySelector("iframe").contentDocument.querySelector("button")'), null);
  assert.equal(await evaluate('document.querySelector("iframe").contentDocument.querySelector("#monit-toolkit-settings, #monit-toolkit-panel")'), null);
  assert.deepEqual(failures, []);
  assert.deepEqual(requests, expectedDocuments);
  console.log('Passed pause button (off by default, nothing stopped and the 2-second page reloading; on, disabled until the load event and enabled after, one button, ours, not a live region, Monit still reloading; pressed, no document request for more than four intervals, Resume with aria-pressed, the paused text counting down, the refresh tag and all native markup as served; Resume sends exactly one GET of the address without its fragment, keeps the history length, and the page is not paused and reloads on schedule again; the hold ends by itself at the limit, counted from the page load and not the press (a test copy with the one constant changed, and the shipped 540 s through the clock skew); a page too old is disabled with its reason, at the start and at the mark, and pressing does nothing; a page first reached by a form POST resumes with a GET and no dialog; off or Reset while paused resume at once with one GET and leave no button, text or timer; the countdown label reads paused and does not count down while held; button, text, label and gear never overlap at 375, 780 and 1400 px in both themes; readable and hidden in print; none on About, error, lookalike and malformed pages; confirm-actions still asks while paused; service filter text comes back after a resume; panel switch, persistence, second injection), plus keyboard shortcuts (off by default; h follows Monit\'s Home link from the service, Runtime and log pages and does nothing on the overview, also in wall mode; r follows the banner\'s Runtime link on the overview and does nothing elsewhere; s opens the settings panel and closes it again with no blur in between, the focus going back to the gear; with the focus on a panel checkbox s closes the panel and h still follows Home; / focuses and selects the service filter box without letting the browser\'s own find open, and does nothing, leaving the default alone, when there is no box; ignored with Ctrl, Alt or Meta, on repeats, with Shift, while composing, when another handler used the key, and in a text area, filter box, select, editable element or any input that takes text (text, search, email, url, tel, password, number, date, time, month, week, datetime-local, no type), while checkbox, radio, button, submit, reset, image, range, color and file inputs are not typing; one listener, removed by switching off and by Reset, none after a reload with it off, none on About, error or lookalike pages, one toggle after a second injection), plus service filter (off by default; on the overview only, one labelled search box after the problems bar, else the summary, else the banner, in whichever order the features are switched on; typing hides the rows whose names do not contain the text, ignoring case and surrounding spaces, with emptied tables and their headers, and shows the count; clearing restores everything; composes with problems only both ways and in both switch-off orders, a row problems only hides stays hidden; tab title, summary and problems bar unchanged; text, filtering, focus and caret come back after a reload and focus is not taken when the box had none; blocked session storage does not throw; Escape clears then leaves the box without closing the settings panel or leaving wall mode; Enter sends nothing; no box on other pages; off, Reset and a second injection; Monit\'s markup as served; quiet in both themes, at 375px and in wall mode), plus seven themed layouts, early theming on known origins (and none on first visit or blocked storage), cleanup on non-Monit pages, layout tweaks (promo hidden, Status aligned, narrow release) in dark and light, dark/light and keyboard behavior, native markup, refresh, duplicate, storage, frame and MIME checks, plus the settings panel (one button and panel per layout in the bottom-right corner, mouse and keyboard open/close, immediate and persisted feature switches with early application on reload, Dark mode checkbox kept in step with the top-bar button, reset, corrupt and blocked storage, narrow viewport, version match, none on non-Monit pages or in frames), plus multi-origin (HTTP, bare IP, no port), reverse-proxy sub-path and lookalike-page checks, plus status pills (status spans only, text colour kept, row height kept, panel switch and persistence) and content width (capped and centred at 1920px, unchanged at 1000px, panel switch and persistence) in dark and light, plus compact rows (off by default, vertical padding only, status-table rows dark-only and no taller in light mode, pills not clipped, panel switch, persistence and reset), plus tab status (overview count, breadcrumb and "(not OK)" on service, runtime and log pages, untouched on About, error and lookalike pages, off restores the title at once and after reload, back on and reset set it once, no doubling on a second injection), plus the status summary (exact text and links on the overview and variants, absent elsewhere, placed between banner and first table, readable and quiet in both themes, Monit elements unchanged, switch off, reload, back on, reset, second injection), plus log tail (scrolled to the end once and left alone after, off from the panel, notice only from 1,040,000 bytes with the text and form untouched, no text area), plus problems only (off by default, OK rows and all-OK tables hidden before the script runs, the bar and Show all, all-OK and pending and uncoloured cases, summary and title unaffected, other pages unaffected, reset), plus confirm risky actions (on by default; Stop, Restart and Disable monitoring on a service and Stop on the Runtime page ask with the exact message, dismissed sends nothing and accepted sends one unchanged POST; Start, Enable monitoring, validate, View log, forms outside #buttons, read-only pages and lookalikes never ask; forms as served; off from the panel at once, after reload, back on and reset; one dialog after a second injection), plus row highlight (on by default; in dark and light, pointer hover and keyboard focus tint every cell of a plain and of a striped row with the switch on and change nothing with it off; the dark tint is the 0.3.13 colour, the light tint differs from white and from the stripe and keeps text and link contrast at 4.5:1 or more; header rows are never tinted; panel switch, early attribute after reload, reset) and the panel with every checkbox inside an 800x600 window), plus readable pills in light mode (six darker colours, one per colour class, each at least 4.5:1 against the pill over a plain and a striped cell, on overview and service pages; only with the theme light, Status pills on and this switch on; dark mode and metric cells unchanged; panel switch, early attribute after reload, reset), plus jump to actions (on by default; on tall service and Runtime pages exactly one link of ours directly before the first status table, or before the buttons or their block when there is none; none when the buttons are in view, absent, read-only or without a form, or on the overview, log, About, error and lookalike pages; a click or Enter scrolls the buttons into view, instantly with reduced motion, without changing the address, firing hashchange or moving focus into the buttons; readable in both themes; Monit\'s forms unchanged; off at once, after reload, back on, reset, one link after a second injection), plus narrow-window tables (on by default; at 375px in dark and light a wide overview or service table scrolls inside its own box with every cell reachable and columns aligned, while the page, #main, top bar and banner stay inside the window; tables that fit keep their size and position cell by cell, also with content width, column alignment, pills, compact rows and the summary switched; problems-only still hides its tables and rows; the light button row wraps; the jump link works on a tall wide page; at 1000px every table is a table of the same size; off at once, after reload, back on, reset), plus the sticky top bar (off by default; on tall overview, service and log pages and a service page with a transparent native bar, in dark and light, the document size, footer, bar and every content block are unchanged at scroll 0 and #main has Monit\'s own overflow and display when off; after scrolling the bar is at the top, opaque, on top with content under it and below the gear and panel; scroll targets and a Tab-focused link land below the bar, also at 375px; the jump link leaves the buttons below the bar; short pages keep the footer at the bottom; wide pages scroll sideways until every cell is reached; panel switch, early rule, reset), plus wall display mode (off by default; on the overview in dark and light the top bar and footer are not displayed and tables, summary and problems bar are at least 1.25 times as large, the banner stays, the gear and panel work and the panel\'s Dark mode box switches the theme; Escape with the panel closed leaves it (stored, unchecked, bars back, listener and notice removed), Escape with the panel open or in a field does not; the notice shows for about four seconds only when switched on from the panel and never after a reload; early attribute and bars hidden before the ready phase; service, runtime, log, About and error pages keep their bars and Escape does not switch it off there; tab title, summary and problems-only unchanged; works with sticky-bar, compact-rows, problems-only, content-width and narrow-tables; reset), plus the refresh countdown (off by default; on a controlled clock and time zone (Date and performance.now start at 14:03:12.500 Europe/Berlin and are moved on by a test skew): switched on mid-page it shows the true remaining time, then falls, reaches `next: now` and never goes below; the load time is the one the navigation recorded; one timer while it runs and none after switching off, Reset or a reload with it off; an unquoted upper-case tag, mixed case, `60; url=/` and spaces work, an interval of 10 s counts down and 9 s or 5 s shows only the time, `abc`, `-5`, `0`, empty, `1.5`, `60abc`, `url=/` and a huge number show nothing and throw nothing; none on About, error and lookalike pages; the refresh tag and all native markup as served; not a live region, titled, hidden in print; bottom-left, level with and clear of the gear at 375px, the normal window and 1400px, no more over a footer link than the gear is, readable dimmed in dark and light, still shown in wall mode; panel switch, reload and Reset), plus relative times (on by default; on the controlled clock and zone: both date forms at 30 s, 3 min, 59 min, 2 h, 47 h, 48 h and 3 days read just now, N min ago, N h ago and N days ago; 60 s ahead reads just now, 100 s and 5 min ahead get nothing; an impossible date, a wrong weekday, a wrong month name, an uptime, a date with other text, a link or a second line, hour 24, second 60, a one-digit hour and a year out of range get nothing; every date cell keeps Monit\'s own text node, its markup and its text, with one span of ours added after it carrying the original text as its title; none in other tables, About, error or lookalike pages; muted, regular weight, one line, readable in dark and light, scaled in wall mode; tab title, summary and problems bar unaffected; off at once, after a reload, back on, Reset, a second injection; a New York clock reads the same text as local time and agrees with Berlin when the clock is moved on by six hours; ages are not updated by a timer), plus the top bar (on the overview and a service page, in dark and light at 1280 and 375px: in light mode at 1280px the bar with the Dark mode button is at most 4px taller than Monit\'s own bar measured on the same page with the toolkit\'s style taken out; the button and its focus ring lie inside the bar and the button inside the window; the button is what a real click at its middle reaches and it switches the theme; the dark bar is as tall as in 0.3.26), plus failure isolation (on a fresh origin, in test copies of the script in which one feature in the middle of the list throws when it starts, or throws in its cleanup: exactly one error is logged with the feature\'s id, the features after it (relative times, service filter, keyboard shortcuts, the last in the list) start on load and when switched on, the panel and the theme button work, the address is marked known so the next load is themed early, switching other features on and off works and does not try the failed one again, switching the failed one off and on does not throw; a cleanup that throws still counts as stopped, is saved and starts again when switched on).');
} finally {
  clearTimeout(timer);
  chrome.kill();
  await exited;
  await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
