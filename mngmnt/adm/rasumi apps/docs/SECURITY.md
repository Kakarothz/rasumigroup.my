# Admin Console security notes (29/11/2026)

## Done
- **Page-wiping error handler removed.** `index.html` used to replace the whole page with the stack trace on any script error. It now shows a small dismissible bar and logs to the console.
- **System Health is superadmin-only.** `admin_health_board()` checks `_is_admin_console_superadmin()`; the scan functions are not callable by anon or authenticated users.
- **Secrets are not deployed.** `mngmnt/adm/rasumi-apps-firebase-adminsdk.json` and `mngmnt/adm/.env` are excluded by `mngmnt/adm/.gitignore` in the rasumigroup.my repo. They still sit in the web folder on this PC. Move them out of the site folder, and rotate the Firebase service-account key if it was ever uploaded by hand.
- **SMTP password** lives in `app_smtp_config` (no anon access) since phase 1. `app_settings.smtp_app_password` is blank.

## Open: anon key can read operational tables
The public (publishable) key can SELECT: `logs`, `commands`, `machine_status`, `machine_telemetry`, `app_settings` (version, theme, background, AutoCount book map), `device_releases`, `renamer_docs`, `vims_*`, `store_locations`, `store_batches`, `store_stock_movements`, `store_notifications`, `app_run_stats`, `departments`, `po_item_order_profile`, `auth_rollout`.

This is by design today: the desktop app talks to Supabase with the anon key (see `sql/security/fix_anon_read_logs.sql`), so removing these policies now would break Rasumi Apps on every PC.

Safe path (same pattern as the store lockdown phases 3/6b):
1. Desktop: read these tables through RPCs gated by `_app_session(p_token)` / the app secret, the way the store pages already do.
2. Ship that build. Wait until `app_license_log` shows no PC on an older version.
3. Database: drop the anon SELECT policies table by table, each with a written rollback.
