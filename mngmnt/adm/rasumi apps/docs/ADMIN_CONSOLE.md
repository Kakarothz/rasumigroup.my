# Admin Console: maintenance guide

The web console for monitoring and controlling Rasumi Apps. It lives at `rasumigroup.my/mngmnt/adm/rasumi apps/` and is deployed by pushing the **rasumigroup.my** repo.

## Daily use (2 minutes)
1. **Dashboard › System Health.** Fix red cards first, then amber. Each card says what to do.
2. **Bell / Logs & Alerts › Alerts.** Open issues raised by the automatic checks. They clear themselves when fixed.
3. **Header "?"** on any page explains that page.

## Files
| File | What it is |
|---|---|
| `index.html` | Loads everything, Supabase auth guard, error bar |
| `app.js` | All existing pages (rendering + actions). Large; change carefully |
| `style.css`, `admin.css`, `rdd.css`, `mobile.css` | Existing styles |
| `noc_shell.js` / `.css` | Top nav: 8 icons (hover = name) + tabs per group. **`GROUPS` is the menu registry** |
| `noc_icons.css` | Draws feature icons with the image library (`assets/icons/`). Delete the file to get font icons back |
| `noc_health.js` | Dashboard › System Health (`admin_health_board()` RPC) |
| `noc_help.js` | Header "?" help text per page (`HELP`) |
| `noc_notify.js` | Settings › Notifications: channel status + test sends, who gets which alert (`notify_routes`), WhatsApp send window, delivery log |
| `assets/icons/<folder>/<name>.webp` | Same icon names as Rasumi Apps (`src/web/assets/icons/`) |
| `docs/` | This guide, `COVERAGE.md` (what is monitored), `SECURITY.md` |

## Add a page
1. `app.js`: add a `case 'r-xxx': renderXxx(); break;` in `rNav`, plus `LABELS['r-xxx']`.
   Or, like `noc_health.js`, put the page in its own `noc_xxx.js` that wraps `rNav` for its route. This is preferred because `app.js` stays untouched.
2. `noc_shell.js`: add `['r-xxx', 'Tab name', 'img:folder/icon']` to the right group in `GROUPS`.
3. `noc_help.js`: add a `HELP['r-xxx']` entry.
4. `index.html`: load the new file and bump the `?v=` numbers of every file you changed.

## Who gets alerts
Settings (gear) › Notifications. System P1 / P2 and e-Tender recipients are chosen there (table `notify_routes`); PO / Store WhatsApp stays per user in App Users. Sending: `notify_outbox` → edge function `send-alert-emails` (every minute).

## Add an automatic check
Add it to `_sys_health_scan_extra()` in the database, using `_sys_issue(key, is_bad, 'p1'|'p2'|'p3', title, body, fix)`. It dedupes, alerts (Alerts + WhatsApp for p1) and auto-resolves.
To show it on the board, add a card in `admin_health_board()`.
Cron: `sys-health-scan` every 5 min, `sys-health-scan-extra` every 10 min.

## Before every deploy
1. Screenshot test (offline, nothing is written to the database):
   `NOC_ROOT=<rasumigroup.my folder> python "rasumi apps V9.0/scripts/dev_tools/noc_harness/run.py" before` → make the change → run again into `after` → compare. Page content must not change unless that was the goal.
2. Bump the `?v=` cache numbers in `index.html` for changed files.
3. Commit in the rasumigroup.my repo, push.

## Rollback
- Nav: remove the `noc_shell.*` lines from `index.html` to get the old text nav back.
- Icons: remove the `noc_icons.css` line.
- Any change: `git revert <commit>` in rasumigroup.my and push.
