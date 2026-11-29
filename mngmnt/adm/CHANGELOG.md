# Changelog

## [v11.0] - 2026-11-30

### Added
- **Top navigation:** 7 image icons (name on hover) with tabs per group; header "?" shows help for the page.
- **System Health** (Dashboard): every service with status, last OK and fix; Re-check now, Mark resolved, Store auto-sync "Sync now" per branch.
- **Automatic checks:** e-Tender scanner silent, Store auto-sync stuck, PC offline queue, VIMS report sync, AutoCount AR not syncing.
- **Settings › Notifications:** channel status and test sends, who gets P1 / P2 / e-Tender alerts, WhatsApp send window, delivery log, unsubscribed people with "Subscribe again".
- **Live lists:** new alerts and rows slide in, resolved ones slide out (bell, Alerts, System Health, delivery log).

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
