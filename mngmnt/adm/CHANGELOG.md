# Changelog

## [v11.1] - 2026-12-01

### Changed
- **Alerts › Refresh** (was "Refresh Errors") reloads the whole page: admin notifications, WhatsApp / store settings, VIBES skipped docs and app errors. The button spins and is disabled until everything is back.
- App errors load when the page opens; the app / status filters reload on change.
- Every other Refresh button (PO Mailer tabs, portal status, fleet, e-Tender) has the same icon, spins and is disabled until its list is back.
- One dropdown style everywhere (same chevron, height and colours as the filter bar), including the WhatsApp window and the VIBES device filter.

- **System Health › Store auto-sync:** one row per branch with its latest run; pressing Sync now again updates that row instead of adding one. Earlier attempts sit behind "n earlier (n failed)" and open on click.

- **Invite user:** new "Purchaser (PO notifications)" tick. New accounts are not purchasers unless ticked here or switched on later in App Users › WhatsApp. Purchaser no longer needs a WhatsApp number (without one only the in-app notifications are sent).

- **App Users › WhatsApp alerts:** "Store alerts" can be switched on for any user (was Super Admin only); staff get the GRN alerts of the branch in their Store Portal profile. A new "Receives on WhatsApp" box lists exactly which messages the user gets, and updates as the switches change, with a warning when the number or the Store Portal profile is missing.

- **Header:** "Rasumiapps" wordmark (Rasumi logo + "apps" in magenta), same as the invitation page.
- **App Users:** a card shows "Signed up on <PC> · from <shared ID>" when the account was made from a PC's shared ID.

### Fixed
- Resolve on the Alerts page: the row slides out again. A live reload no longer replaces the list in the middle of the slide, and the "(n open)" count updates.
- Resolve all: every open row slides out together.

## [v11.0] - 2026-11-30

### Added
- **Top navigation:** 7 image icons (name on hover) with tabs per group; header "?" shows help for the page.
- **System Health** (Dashboard): every service with status, last OK and fix; Re-check now, Mark resolved, Store auto-sync "Sync now" per branch.
- **Automatic checks:** e-Tender scanner silent, Store auto-sync stuck, PC offline queue, VIMS report sync, AutoCount AR not syncing.
- **Settings › Notifications:** channel status and test sends, who gets P1 / P2 / e-Tender alerts, WhatsApp send window, delivery log, unsubscribed people with "Subscribe again".
- **Live lists:** new alerts and rows slide in, resolved ones slide out (bell, Alerts, System Health, delivery log).
- **Settings › Controlled items · JHEV:** the list of items that need JHEV approval (63 items at start). Switch an item on or off, or add one by its AutoCount code; every change is in the audit log. The "PO without Special Request" tab lists AutoCount POs for these items that did not come from a Special Request.
- **System Health:** a P2 alert, "JHEV item ordered without Special Request", for live-book POs from 01/12/2026.
- **Settings › App updates · no reinstall:**
  - **Web patch**: pick the Rasumi Apps `src\web` folder, write what changed, and publish. Only new files are uploaded, by sha256. PCs on that exact version load the patch at their next start, or from the Reload bar. Each patch can be revoked.
  - **App rules**: limits such as item code length, purchase UOM rate, JHEV upload size and Store password length. They take effect within 5 minutes.
  - **Devices**: which patch each PC loaded, including any it rolled back.
- **WhatsApp STOP:** anyone can reply STOP / UNSUBSCRIBE (or STOP TENDER / STOCK / GRN / SYSTEM) to stop WhatsApp alerts, and START to turn them on again. E-mail and in-app alerts are not affected. Settings › Notifications › Recipients lists who stopped, with "Turn on again", and marks them WA STOPPED.
- **Controlled items › Discontinued:** items that stay active in AutoCount until their stock runs out, but are hidden from Stock Alert and cannot be ordered. Starts with Betaloc 50mg (B0200, 01010835). System Health raises a P2 alert, "Discontinued item ordered", if one is ordered in AutoCount.

### Changed
- Feature icons and emoji use the Rasumi Apps image library.
- e-Tender summary is one compact row.
- Script errors show a small bar instead of replacing the page.

### Fixed
- Resolve in the bell panel no longer closes the panel.
- Nav tooltip no longer goes off the left edge.

## [v10.2] - 2026-06-29

### Added
- **PING (Rich System Health Status):** Agent now returns critical system metrics (Uptime, CPU, RAM) instead of just 'EXECUTED'.
- **RESTART (Confirmation & Boot Duration):** Agent verifies successful restarts and reports boot duration.
- **GET_LOGS (Fetch Latest Error Logs):** Admin can retrieve the last 20 lines of the local error log directly from the device.
- **VERSION_CHECK (Check Agent & OS Version):** Gathers Agent version, OS details, and local IP.
- **CHECK_DISK (Storage Full Warning):** Alerts admin if the primary drive (C:) is running out of space.
- **SCREENSHOT (Remote Screen Capture):** Silently captures the target computer's screen and uploads it to Supabase Storage.
- **SPEED_TEST (Network Speed Test):** Performs internal ping, download, and upload tests to check network latency.
- **UPDATE_AGENT (Force Software Update):** Supports OTA (Over-The-Air) automatic updates forced by the admin console.
- **CLEAR_CACHE (System Cleanup):** Instructs the device to clear temporary files and logs to free up storage space.
- **RUN_SCRIPT (Execute Custom Scripts):** Executes CMD/PowerShell scripts remotely and returns the stdout.
- **PROACTIVE_ALERT (Automated Warnings):** Agent monitors CPU/RAM and automatically sends WARNING (90%) and CRITICAL (100%) alerts.
- **FETCH_FILE (Remote File Retrieval):** Fetches specific failed files or reports and uploads them for the admin to review.
- **CAPTURE_PUBLIC_IP (Capture Public IP & Geolocation):** Agent captures exact Public IP and Latitude/Longitude using ip-api.com to support the real-time Google Maps feature on the Device Profile.

### Fixed
- **UI:** Realigned `r-filter-bar` dropdowns to sit side-by-side with fixed equal widths.
- **UI:** Fixed CPU chart touch scrolling issue on iOS (iPhone) by adjusting `touch-action`.
- **UI:** Fixed map iframe escaping syntax bug in `app.js` device profile.

### Changed
- **UI:** Standardized character encoding (UTF-8) across `app.js` to replace legacy symbols.
- **UI:** Inserted Google Maps panel beside the Live Stream terminal in the Device Profile view.
