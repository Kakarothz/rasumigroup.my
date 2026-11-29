# Admin Console coverage: Rasumi Apps ↔ Admin Console

Audit of 29/11/2026. Evidence: `app.js` (RPC/table usage), the database (`_sys_health_scan`, cron jobs, tables).
Legend: **Monitor** = can see it, **Control** = can change it, **Auto alert** = raised by `_sys_health_scan` (every 5 min) into Alerts / WhatsApp, auto-resolved when healthy.

| Rasumi Apps module | Monitor | Control | Auto alert | Gap |
|---|---|---|---|---|
| Device fleet (PCs, telemetry, versions) | Dashboard, Device Fleet | Commands, Release, rollout | offline, old version, disk ≥ 90 % | none |
| Renamer HQ / FV, PDF Splitter, PDF Studio, Quick Rename, Scanify | App Activity logs | per-user app access | repeating app errors | none |
| VIBES agent | Agents › VIBES | resolve errors | agent stopped / failing | none |
| VIMS agent + VIMS runner | Agents › VIMS | none | runner stopped / cannot reach VIMS | VIMS report sync errors (`rep_vims_sync_run`) not alerted |
| PO Auto Email (orders, delivery status, Gmail 2FA, templates, DocuShare, AutoCount requests, quotations) | PO Auto Email (8 tabs) | settings, templates, recipients, portals | delivery sync, AC requests, DocuShare, quotation read | none |
| e-Tender | e-Tender (7 tabs) | sources, scan, profile, documents | reminders, document expiry | **scanner silent** (no run for many hours) not alerted |
| Store Portal (receive/GRN, transfer, stock count, bincard, TNB, special request, invoice ingest, reorder, offline queue) | staff, TOTP devices, SSO, auto settings only | staff accounts | GRN failed, auto-sync failed | **no operations view**; auto-sync stuck in RUNNING not detected; PC offline queue failures (`store_queue_status`) not alerted |
| AutoCount bridge (7 books) | alerts only | none | bridge down, book not syncing, requests stuck | **no per-book status view** |
| Reports / Executive (rep_*, exec_*) | separate Sales Report module (Monitoring Hub) | none | via database-job check | none inside Admin Console (by design) |
| Doc Assembler | none | per-user access (HQ only) | app errors | none |
| Notifications (in-app, e-mail, WhatsApp SMS360) | Alerts | WA alert recipients | WA failing, e-mail failing, invitations | none |
| Supplier portals, Google/Microsoft sign-in secrets | Settings › Supplier Portals, App Users | yes | disconnected, secret expiry | none |
| Users, admins, store staff | Settings | yes | none needed | none |
| Announcements, banners, tips | Commands | yes | none needed | none |
| Database (cron jobs, size) | none | none | job failing, size > 5 GB | **no view** |
| Support assistant (`support_tickets`, `support_ai_log`) | none | none | none | **not covered** |

## What already runs automatically

- `_sys_health_scan` (every 5 min): ~25 checks across portals, AutoCount, workers, VIMS runner, WhatsApp, SMTP, invitations, cron jobs, DB size, app errors, DocuShare, sign-in secrets, versions, disks. Raises one alert per issue (deduplicated), auto-resolves when healthy, quiet outside work hours where it makes sense.
- `_admin_notif_scan`, `notify-outbox-flush` (alerts → e-mail / WhatsApp every minute), cleanups, nightly rebuilds.

## Gaps closed by the System Health step

1. One-glance **System Health** board (Dashboard › System Health): every service with green / amber / red, last OK time, and the fix action. Includes the AutoCount per-book view and the database jobs.
2. New automatic checks: e-Tender scanner silent, Store auto-sync stuck in RUNNING, PC offline queue failures, VIMS report sync errors.

## Still open (proposed next)

- Store Portal operations page (GRN queue, transfers, stock counts, invoice ingest per branch).
- Support assistant page (tickets, AI answers, ratings).
