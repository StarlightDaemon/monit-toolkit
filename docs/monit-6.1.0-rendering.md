# Monit Toolkit compatibility notes for Monit 6.1.0

The source for this audit was the publisher's 1,548,992-byte tarball. Its SHA-256 digest was `c28406dc922e64560095ec3ec99feb8eddd3f96e7b6eed22309a5865d1eab226`, matching the FreeBSD ports record. Source locations below refer to this archive. [Monit 6.1.0 source](https://mmonit.com/monit/dist/monit-6.1.0.tar.gz) · [FreeBSD ports record](https://cgit.freebsd.org/ports/tree/sysutils/monit/distinfo)

## Page map

Most HTML pages share `do_head` and `do_foot` in `src/http/cervlet.c` (lines 845–923). The shell includes a stylesheet in the head, refresh and cache metadata, `#wrap > #main`, a three-cell `table#nav`, a centered content area and a sibling footer. The navigation includes external links. The favicon uses a relative URL.

| Page | Renderer | Native markup and behavior |
|---|---|---|
| Overview, `/` | `do_home`, line 926, and nine category helpers, lines 1416–1931 | Banner table `#header`, then tables sharing `id="header-row"`. Categories cover system, process, program, filesystem, file, FIFO, directory, network and host. The first row uses `th` directly inside `tr`. Refresh follows `Run.polltime`. |
| Service detail, named path | `do_service`, line 1326, plus row, rules, alert and button helpers | Two-column `#status-table` with metrics, links, alerts and `tr.rule` for configured rules. Escaped multiline values can be wrapped in `pre` inside cells. Cron expressions can appear in `code`. Refresh follows `Run.polltime`. |
| Runtime, `/_runtime` | `do_runtime`, line 989 | Two-column `#status-table`, optional `#buttons`, hardcoded inline red on the HTTP server stop control's cell. Refresh is 1000 seconds. |
| Log, `/_viewlog` | `do_viewlog`, line 1176 | A form contains a read-only 120-column, 30-row textarea with escaped log text. The shell can instead contain a plain explanation when file logging is unavailable. Read-only users receive an HTML error. The log shell refreshes after 100 seconds. |
| About, `/_about` | `do_about`, line 955 | Separate document with a white `bgcolor`, links, list, horizontal rule and centered return link. No shared navigation or refresh. |
| Error responses, various paths | `send_error` and `internal_error` in `src/http/processor.c`, lines 200 and 885 | Both use a white `bgcolor`, heading, message, rule and signature link containing `font`. The normal template puts the code and reason in the title. The early error template uses the reason alone. Both omit the dashboard shell and refresh. |

The dispatchers at lines 748 and 781 also handle non-dashboard responses. Status supports plain text and XML, summary and report return text, the favicon is binary, and the running check, ping and ID endpoints have empty or scalar bodies. Some inherit the default HTML content type. A positive page-structure check is more reliable than MIME type alone for deciding when to add a theme control. An HTTP authentication prompt belongs to the browser.

## Styling and behavior to preserve

- CSS ID selectors match every repeated ID. A selector such as `html[data-theme="dark"] #header-row th` can override the native ID rule on every category table. A bare attribute selector can lose to the native ID rule. Several headers supply two separate class attributes. Target the first header cell structurally if its position matters.
- Keep numeric cells right-aligned and keep status text legible on both striped and ordinary rows. Failure can be a class directly on a metric cell or one of several colored spans inside a cell. A broad cell or `pre` foreground rule can hide the inherited status color. `get_service_status` and `get_monitoring_status` at the end of the file also emit uncolored states and pending-action text. Preserve their wording.
- The native stylesheet defines six status colors, including yellow. Its `.short` and `.column` rules handle output truncation and minimum column width. Let wide tables scroll within the content area and constrain the log textarea to its container. Keep all columns and log content accessible.
- Runtime and service action forms use POST and hidden fields. Read-only views omit the buttons, and available service actions depend on the service configuration. The POST dispatcher can redirect back to the URL after successful actions. Keep the theme button outside native forms, preserve the destructive-action warning color, and leave all fields, links, request methods and refresh metadata in Monit's control.
- About and error pages need a placement fallback if the theme button normally uses the navigation. A browser can replace an error document with its own UI. Verify the actual userscript-manager behavior during acceptance.

## Evidence and remaining checks

The seven [local fixtures](../tests/fixtures/) are small source-derived examples with synthetic data, selected native style declarations and local links. They cover the overview, service detail, runtime, log, About and both error layouts. The 60-second overview and service intervals are example poll times.

On 2026-12-06, headless Chrome for Testing 158.0.8127.107 loaded all seven files locally. Parsed-DOM checks passed for each layout and its refresh metadata. Checks also covered the repeated category tables, metric cell classes, multiline values, form actions and placeholder fields, inline runtime warning, and read-only log textarea. These checks exercised the fixtures alone.

The supplied archive contains the same renderer bytes audited above. Both historical 5.34.3 exports matched the shared navigation selector. Comparing the v0.2.0 prototype with the renamed working baseline found identical JavaScript after the metadata block. Version 0.3.0 keeps its palette and preference key. The code now uses scoped ID selectors for category tables, inherited color for multiline failure output, a warning style for the runtime stop cell, a width limit for the log textarea, and recognition of the standalone page templates. See the [validation instructions and outstanding acceptance checks](../README.md#compatibility-and-validation).
