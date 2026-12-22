/* Rasumi Store Portal - Mobile JS Controller
 *
 * SECURITY NOTE (read before touching this file): this page used to
 * create a Supabase client directly in the browser with a hardcoded
 * SUPABASE_URL/SUPABASE_ANON_KEY. That key is enough, on its own, to
 * read AND write every store_* table (their RLS is `TO anon USING(true)/
 * WITH CHECK(true)` by design — see sql/store_credential_removal_v6.sql
 * — safe only as long as the key never reaches a public browser). This
 * page IS public (served from rasumigroup.my), so that key would have
 * been extractable by anyone via view-source the moment this file went
 * live.
 *
 * Every data operation now goes through the store-api Cloudflare Worker
 * (cloudflare/store-api/) instead — it holds the real Supabase
 * credentials server-side and does its own login/role/branch checks
 * before touching Supabase. This file only ever sees STORE_API_BASE_URL
 * (a public endpoint, not a secret) and the session token that endpoint
 * issues after a real login.
 */

// Set this to the deployed Worker URL after `npx wrangler deploy` — see
// cloudflare/store-api/README.md. Looks like:
// https://rasumi-store-api.<your-subdomain>.workers.dev
// (or the custom domain, if one was attached in the Cloudflare dashboard)
const STORE_API_BASE_URL = "https://rasumi-store-api.captainclaw77.workers.dev";

const SESSION_STORAGE_KEY = "rasumi_store_mobile_session";
// Long-lived, independent of the 8h session JWT — this is what lets a
// staff member log out/back in on the SAME phone without re-entering a
// TOTP code. Only cleared if the account's admin revokes this device from
// the Admin Console (in which case the next /login attempt gets
// totp_required again, same as a brand new device).
const DEVICE_TOKEN_STORAGE_KEY = "rasumi_store_device_token";

let currentBranch = "FVKL";
let currentMobTab = "dash"; // kept in sync by switchMobTab() — used by the
                            // background refresh poller below to know which
                            // panel's data to silently re-fetch.
let masterlistData = [];
let movementChart = null;
let mobSession = null; // { token, user }
let pendingTotpToken = null; // short-lived, only while mid-2FA-challenge
let qrRenderer = null; // QRCode instance, torn down/recreated per setup screen visit

// Transfer Queue Review modal state — the queued lines for the caller's
// branch's single open (resolved_at IS NULL) TRANSFER_QUEUE notification,
// kept in memory between openTransferQueueModal() and
// submitTransferQueueConfirm() the same way masterlistData/dashOutOfStockData
// back their own panels.
let tqNotificationId = null;
let tqLines = [];

// Profile Settings state — fetched separately from GET /profile rather
// than carried in the session JWT (the token is deliberately kept small;
// an avatar_data_url can be tens of KB, far too big to put in a header
// sent on every single request). pendingAvatarChange tracks whether the
// user actually touched the photo this modal visit, so Save Profile only
// sends avatar_data_url when it's really changing (see
// store_update_profile()'s NULL-vs-empty-string "don't touch" convention
// in sql/store_mobile_profile_v18.sql).
let mobProfile = null;
let pendingAvatarDataUrl = undefined;
let pendingAvatarChanged = false;

// Dashboard list data kept in memory so the search boxes on Out of
// Stock/Expiring Soon can filter client-side without re-hitting the API,
// same pattern as masterlistData/filterMobMasterlist().
let dashOutOfStockData = [];
let dashExpiringSoonData = [];
let dashMovementsTab = "fast"; // "fast" | "slow" | "recent" — which list the segmented tab control shows

const DEST_SHORTFORMS = {
    "RASUMI SHAH ALAM": "RSA",
    "FARMASI VETERAN TERENDAK": "FVT",
    "FARMASI VETERAN LUMUT": "FVL",
    "FARMASI VETERAN GEMAS": "FVG",
    "FARMASI VETERAN KUALA LUMPUR": "FVKL",
    "RASUMI HQ": "HQ",
    "STAFF": "STAFF",
};

function formatDestShortform(destStr) {
    if (!destStr) return "HQ";
    const upper = destStr.toUpperCase().trim();
    if (DEST_SHORTFORMS[upper]) return DEST_SHORTFORMS[upper];
    for (const [longName, shortName] of Object.entries(DEST_SHORTFORMS)) {
        if (upper.includes(longName) || longName.includes(upper)) return shortName;
    }
    return destStr.substring(0, 5).toUpperCase();
}

function escapeHtml(str) {
    const div = document.createElement("div");
    div.textContent = str == null ? "" : String(str);
    return div.innerHTML;
}

// ── 0. store-api fetch helper ───────────────────────────────────────
async function apiFetch(path, { method = "GET", body, auth = true } = {}) {
    const headers = { "Content-Type": "application/json" };
    if (auth && mobSession && mobSession.token) {
        headers.Authorization = `Bearer ${mobSession.token}`;
    }
    const res = await fetch(`${STORE_API_BASE_URL}${path}`, {
        method,
        headers,
        body: body ? JSON.stringify(body) : undefined,
    });
    if (res.status === 401) {
        // Session expired/invalid server-side — force back to login
        // rather than showing a confusing half-loaded app.
        clearMobSession();
        showLoginScreen("Session expired. Please log in again.");
        throw new Error("Session expired.");
    }
    const data = await res.json().catch(() => ({}));
    return { ok: res.ok, status: res.status, data };
}

// Separate from apiFetch on purpose: the /totp/* routes accept a
// short-lived pending token (from /login's totp_setup_required /
// totp_required response), never the real mobSession token — reusing
// apiFetch's auth logic would silently send the wrong bearer.
async function totpFetch(path, body) {
    const res = await fetch(`${STORE_API_BASE_URL}${path}`, {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${pendingTotpToken}`,
        },
        body: JSON.stringify(body || {}),
    });
    const data = await res.json().catch(() => ({}));
    return { ok: res.ok, status: res.status, data };
}

// ── 1. Device Guard (Mobile-Only Enforcer) ──────────────────────────
function checkDeviceGuard() {
    const isMobileUA = /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent);
    const isSmallScreen = window.innerWidth <= 1024;
    const isMobileDevice = isMobileUA || isSmallScreen;

    if (!isMobileDevice) {
        document.getElementById("mob-login-screen").style.display = "none";
        document.getElementById("mobile-app-wrapper").style.display = "none";
        document.getElementById("desktop-blocked-screen").style.display = "flex";
        return false;
    }
    document.getElementById("desktop-blocked-screen").style.display = "none";
    return true;
}

// ── 2. Session persistence ──────────────────────────────────────────
function loadStoredSession() {
    try {
        const raw = localStorage.getItem(SESSION_STORAGE_KEY);
        return raw ? JSON.parse(raw) : null;
    } catch {
        return null;
    }
}

function saveMobSession(session) {
    mobSession = session;
    localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(session));
}

function clearMobSession() {
    mobSession = null;
    localStorage.removeItem(SESSION_STORAGE_KEY);
}

function loadStoredDeviceToken() {
    try {
        return localStorage.getItem(DEVICE_TOKEN_STORAGE_KEY) || null;
    } catch {
        return null;
    }
}

function saveDeviceToken(token) {
    if (!token) return;
    try {
        localStorage.setItem(DEVICE_TOKEN_STORAGE_KEY, token);
    } catch {
        // localStorage unavailable (private browsing etc.) — device just
        // won't be remembered; every login will re-prompt for TOTP. Not
        // fatal, so fail silently rather than blocking login.
    }
}

function hideAllAuthScreens() {
    document.getElementById("mob-login-screen").style.display = "none";
    document.getElementById("mob-totp-setup-screen").style.display = "none";
    document.getElementById("mob-totp-verify-screen").style.display = "none";
    document.getElementById("mobile-app-wrapper").style.display = "none";
}

function showLoginScreen(errorMsg) {
    hideAllAuthScreens();
    document.getElementById("mob-login-screen").style.display = "flex";
    const errEl = document.getElementById("mob-login-error");
    if (errorMsg) {
        errEl.textContent = errorMsg;
        errEl.style.display = "block";
    } else {
        errEl.style.display = "none";
    }
}

function showTotpSetupScreen(secret, otpauthUri) {
    hideAllAuthScreens();
    document.getElementById("mob-totp-setup-screen").style.display = "flex";
    document.getElementById("mob-totp-secret-fallback").textContent = secret;

    const qrEl = document.getElementById("mob-totp-qr");
    qrEl.innerHTML = "";
    qrRenderer = new QRCode(qrEl, { text: otpauthUri, width: 180, height: 180 });
}

function showTotpVerifyScreen() {
    hideAllAuthScreens();
    document.getElementById("mob-totp-verify-screen").style.display = "flex";
}

async function showAppScreen() {
    hideAllAuthScreens();
    document.getElementById("mobile-app-wrapper").style.display = "block";
    // SUPER_ADMIN accounts carry home_branch_code = "ALL" (all-branch
    // access), which isn't a real store_locations row — passing it
    // straight to /dashboard, /masterlist etc. gets rejected server-side
    // ("Branch ALL does not exist."). Fall back to the default FVKL for
    // those accounts; the branch selector still lets them switch to any
    // real branch afterward.
    const homeBranch = mobSession && mobSession.user && mobSession.user.home_branch_code;
    if (homeBranch && homeBranch.toUpperCase() !== "ALL") {
        currentBranch = homeBranch;
        const sel = document.getElementById("mob-branch-select");
        if (sel) sel.value = currentBranch;
    }
    renderMobGreeting();
    // These 4 network calls are independent of each other (none reads
    // another's result — dashboard stats don't need masterlistData, the
    // notif badge/profile fetches don't need either) so they run
    // concurrently instead of one after another. Previously
    // loadMobMasterlist and loadMobDashboardStats were sequential
    // `await`s — each a full Worker->Supabase round trip — so page load
    // took roughly their SUM; this brings it down to roughly the slowest
    // of the four. loadMobBinCardDropdown() is a synchronous no-op, not
    // part of this (see its own comment).
    await Promise.all([loadMobMasterlist(), loadMobDashboardStats(), refreshNotifBadge(), loadMobProfile()]);
    loadMobBinCardDropdown();
    startMobRefreshPoll();
}

// ── Background refresh poll ──────────────────────────────────────────
// Desktop (Eel/Python) got a true real-time Supabase push (websocket) so a
// change from ANY source shows up instantly with no manual reload. Mobile
// can't do the same thing safely: it would require putting the Supabase
// anon key back in this public browser file, and store_* RLS here is
// `TO anon USING(true) WITH CHECK(true)` — wide open read+write, not just
// read — so that key alone would let anyone viewing this page's source
// read AND write any store data directly, bypassing every login/role/
// branch check the store-api Worker does. Not worth it just for a nicer
// refresh. Instead: poll the SAME store-api endpoints the UI already uses
// (session-token authenticated, same as every other request in this file)
// every ~20s, but only refresh whichever tab is actually on screen right
// now — this still kills the "have to pull-to-refresh / reopen the page to
// see a change" complaint, just with up to ~20s of lag instead of instant.
let _mobRefreshTimer = null;
let _mobRefreshInFlight = false;

function startMobRefreshPoll() {
    if (_mobRefreshTimer) return; // already running — don't stack intervals
    _mobRefreshTimer = setInterval(async () => {
        // Skip entirely while the tab/app is backgrounded (phone screen
        // off, browser tab switched away) — no point burning battery/data
        // refreshing something nobody can see, and Chrome/Safari throttle
        // background timers anyway.
        if (document.hidden || _mobRefreshInFlight || !mobSession) return;
        _mobRefreshInFlight = true;
        try {
            const tasks = [refreshNotifBadge()];
            if (currentMobTab === "dash") {
                tasks.push(loadMobDashboardStats());
            } else if (currentMobTab === "masterlist") {
                // loadMobMasterlist() re-renders the FULL unfiltered list —
                // re-apply whatever search/category filter the user has
                // active right now so a background refresh doesn't wipe it
                // out from under them mid-search.
                tasks.push(loadMobMasterlist().then(() => filterMobMasterlist()));
            } else if (currentMobTab === "bincard") {
                const sel = document.getElementById("mob-bincard-sku-select");
                if (sel && sel.value) tasks.push(loadMobBinCard(sel.value));
            }
            await Promise.all(tasks);
        } catch (e) {
            console.error("[Poll] background refresh failed:", e);
        } finally {
            _mobRefreshInFlight = false;
        }
    }, 20000);
}

function stopMobRefreshPoll() {
    if (_mobRefreshTimer) {
        clearInterval(_mobRefreshTimer);
        _mobRefreshTimer = null;
    }
}

// Fetches the caller's own profile row (Full Name + avatar) so the
// profile dropdown can show a real photo instead of the generic icon.
// Non-fatal on failure — the dropdown just keeps showing the icon.
async function loadMobProfile() {
    try {
        const { ok, data } = await apiFetch("/profile");
        if (ok && data.success) {
            mobProfile = data.profile;
            renderProfileAvatar();
        }
    } catch {
        // Non-fatal — see comment above.
    }
}

function renderProfileAvatar() {
    const hasPhoto = !!(mobProfile && mobProfile.avatar_data_url);
    // SUPER_ADMIN gets the multi-color gradient ring (a visual "this
    // account can act on any branch" cue); every other role gets a
    // plain magenta ring — role-super-admin toggles which background
    // .mob-profile-avatar/#header-profile-icon's CSS paints behind the
    // padding that forms the ring.
    const isSuperAdmin = !!(mobProfile && mobProfile.role === "SUPER_ADMIN");
    const dropdownEl = document.getElementById("mob-profile-avatar");
    if (dropdownEl) {
        dropdownEl.innerHTML = hasPhoto ? `<img src="${mobProfile.avatar_data_url}" alt="">` : `<i class="fa-solid fa-user"></i>`;
        dropdownEl.classList.toggle("role-super-admin", isSuperAdmin);
    }
    // Header's own profile icon button — same photo, smaller, so the
    // header itself shows who's logged in, not just the dropdown.
    const headerEl = document.getElementById("header-profile-icon");
    if (headerEl) {
        headerEl.innerHTML = hasPhoto ? `<img src="${mobProfile.avatar_data_url}" alt="">` : `<i class="fa-regular fa-circle-user"></i>`;
        headerEl.classList.toggle("role-super-admin", isSuperAdmin);
    }
}

// Time-based greeting using the logged-in staff's own name (already in
// the session — no backend change needed) + today's date computed
// client-side. Branch chip is updated separately by
// loadMobDashboardStats() (id="dt-dash-branch").
function renderMobGreeting() {
    const hour = new Date().getHours();
    const label = hour < 12 ? "Good Morning," : hour < 18 ? "Good Afternoon," : "Good Evening,";
    setText("dt-greeting-label", label);

    const user = mobSession && mobSession.user;
    const name = (user && (user.full_name || user.name)) || "Staff";
    setText("dt-greeting-name", name.toUpperCase());

    const dateStr = new Date().toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric" });
    setText("dt-greeting-date-text", dateStr);
}

// ── Header: notification bell (Transfer Queue) + profile menu ───────
// The bell is desktop's real Transfer Queue notification system, not a
// shortcut to the Alerts & Notifications dashboard panel (that panel is
// unrelated stock-health info, computed independently — see
// renderDashAlerts()). A Transfer Out queues into store_notifications
// instead of moving stock immediately (routes/transfer.js); this modal
// is where it gets reviewed and confirmed (POST /notifications/confirm),
// mirroring confirm_transfer_queue_lines() in
// store_manager_controller.py exactly.
function renderHeaderNotifBadge(count) {
    const badge = document.getElementById("mob-notif-badge");
    if (!badge) return;
    if (count > 0) {
        badge.textContent = count > 9 ? "9+" : String(count);
        badge.style.display = "flex";
    } else {
        badge.style.display = "none";
    }
}

// Refreshes just the badge count without opening the modal — called
// after login, after switching branch, after queueing a new transfer,
// and after any confirm action. "ALL" (SUPER_ADMIN's home_branch_code)
// isn't a real branch, so skip the call rather than let it 400.
async function refreshNotifBadge() {
    if (!currentBranch || currentBranch.toUpperCase() === "ALL") {
        renderHeaderNotifBadge(0);
        return;
    }
    try {
        const { ok, data } = await apiFetch(`/notifications?branch_code=${encodeURIComponent(currentBranch)}`);
        if (ok && data.success) {
            renderHeaderNotifBadge(data.notification ? data.notification.line_count : 0);
        }
    } catch {
        // Non-fatal — badge just stays at its last known value.
    }
}

async function openTransferQueueModal() {
    closeProfileMenu();
    const overlay = document.getElementById("tq-modal-overlay");
    const list = document.getElementById("tq-line-list");
    const selectAllRow = document.getElementById("tq-select-all-row");
    const footer = document.getElementById("tq-modal-footer");
    if (!overlay) return;
    overlay.classList.add("open");
    list.innerHTML = `<div class="tq-empty">Loading&hellip;</div>`;
    selectAllRow.style.display = "none";
    footer.style.display = "none";
    tqNotificationId = null;
    tqLines = [];

    if (!currentBranch || currentBranch.toUpperCase() === "ALL") {
        list.innerHTML = `<div class="tq-empty">Select a branch first.</div>`;
        return;
    }

    try {
        const { ok, data } = await apiFetch(`/notifications?branch_code=${encodeURIComponent(currentBranch)}`);
        if (!ok || !data.success) throw new Error(data.message || "Failed to load Transfer Queue.");
        if (!data.notification) {
            list.innerHTML = `<div class="tq-empty">No pending transfers to confirm.</div>`;
            renderHeaderNotifBadge(0);
            return;
        }
        tqNotificationId = data.notification.id;
        renderHeaderNotifBadge(data.notification.line_count);
        const linesRes = await apiFetch(`/notifications/lines?notification_id=${encodeURIComponent(tqNotificationId)}`);
        if (!linesRes.ok || !linesRes.data.success) throw new Error(linesRes.data.message || "Failed to load queued lines.");
        tqLines = linesRes.data.lines || [];
        renderTransferQueueLines();
    } catch (e) {
        list.innerHTML = `<div class="tq-empty" style="color:var(--dt-danger);">${escapeHtml(e.message)}</div>`;
    }
}

function closeTransferQueueModal() {
    const overlay = document.getElementById("tq-modal-overlay");
    if (overlay) overlay.classList.remove("open");
}

function renderTransferQueueLines() {
    const list = document.getElementById("tq-line-list");
    const selectAllRow = document.getElementById("tq-select-all-row");
    const footer = document.getElementById("tq-modal-footer");
    if (!tqLines.length) {
        list.innerHTML = `<div class="tq-empty">No pending transfers to confirm.</div>`;
        selectAllRow.style.display = "none";
        footer.style.display = "none";
        return;
    }
    selectAllRow.style.display = "flex";
    footer.style.display = "flex";
    list.innerHTML = tqLines.map((l) => `
        <div class="tq-line-row ${l._error ? "has-error" : ""}">
            <input type="checkbox" class="tq-line-checkbox" data-line-id="${escapeHtml(l.line_id)}" checked onchange="updateTqSelectedCount()">
            <div class="tq-line-info">
                <div class="tq-line-name">${escapeHtml(l.name || l.sku)}</div>
                <div class="tq-line-meta">
                    <span>${escapeHtml(l.sku)}</span>
                    <span>&rarr; <span class="tq-line-dest">${escapeHtml(l.destination_label || l.destination_code || "")}</span></span>
                    ${l.batch_no ? `<span>Batch ${escapeHtml(l.batch_no)}</span>` : ""}
                </div>
                ${l._error ? `<div class="tq-line-error"><i class="fa-solid fa-triangle-exclamation"></i> ${escapeHtml(l._error)}</div>` : ""}
            </div>
            <input type="number" class="tq-line-qty" min="1" value="${Number(l.qty) || 1}" data-line-id="${escapeHtml(l.line_id)}">
        </div>
    `).join("");
    updateTqSelectedCount();
}

function toggleTqSelectAll(checked) {
    document.querySelectorAll("#tq-line-list .tq-line-checkbox").forEach((cb) => (cb.checked = checked));
    updateTqSelectedCount();
}

function updateTqSelectedCount() {
    const checkboxes = document.querySelectorAll("#tq-line-list .tq-line-checkbox");
    const checked = document.querySelectorAll("#tq-line-list .tq-line-checkbox:checked");
    const countEl = document.getElementById("tq-selected-count");
    const selectAll = document.getElementById("tq-select-all");
    const confirmBtn = document.getElementById("tq-confirm-btn");
    if (countEl) countEl.textContent = `${checked.length} of ${checkboxes.length} selected`;
    if (selectAll) selectAll.checked = checkboxes.length > 0 && checked.length === checkboxes.length;
    if (confirmBtn) confirmBtn.disabled = checked.length === 0;
}

async function submitTransferQueueConfirm() {
    const checkedBoxes = Array.from(document.querySelectorAll("#tq-line-list .tq-line-checkbox:checked"));
    if (!checkedBoxes.length || !tqNotificationId) return;
    const lineIds = checkedBoxes.map((cb) => cb.dataset.lineId);
    const qtyOverrides = {};
    document.querySelectorAll("#tq-line-list .tq-line-qty").forEach((input) => {
        const lineId = input.dataset.lineId;
        const original = tqLines.find((l) => l.line_id === lineId);
        const val = parseInt(input.value, 10);
        if (lineIds.includes(lineId) && Number.isFinite(val) && val > 0 && original && val !== Number(original.qty)) {
            qtyOverrides[lineId] = val;
        }
    });

    const confirmBtn = document.getElementById("tq-confirm-btn");
    if (confirmBtn) confirmBtn.disabled = true;
    try {
        const { ok, data } = await apiFetch("/notifications/confirm", {
            method: "POST",
            body: { notification_id: tqNotificationId, line_ids: lineIds, qty_overrides: qtyOverrides },
        });
        if (!ok) throw new Error(data.message || "Failed to confirm transfer.");

        const succeeded = (data.line_results || []).filter((r) => r.success).length;
        const failed = (data.line_results || []).filter((r) => !r.success);
        await refreshNotifBadge();
        await loadMobMasterlist(); // confirmed lines actually moved stock now

        if (data.remaining === 0) {
            rAlert(`✅ ${succeeded} item(s) confirmed. Transfer Queue cleared.`);
            closeTransferQueueModal();
            return;
        }

        // Some lines remain (unconfirmed selections + any failures) —
        // refetch the queue's current line list rather than trying to
        // reconstruct it from line_results, so the modal always reflects
        // the real store_notifications row.
        const linesRes = await apiFetch(`/notifications/lines?notification_id=${encodeURIComponent(tqNotificationId)}`);
        if (linesRes.ok && linesRes.data.success) {
            tqLines = linesRes.data.lines || [];
            renderTransferQueueLines();
        }
        if (failed.length) {
            rAlert(`${succeeded} confirmed, ${failed.length} failed:\n` + failed.map((f) => `• ${f.sku}: ${f.message}`).join("\n"));
        } else {
            rAlert(`✅ ${succeeded} item(s) confirmed.`);
        }
    } catch (e) {
        rAlert("❌ " + e.message);
    } finally {
        if (confirmBtn) confirmBtn.disabled = false;
    }
}

// Profile menu — real session data only (name/role/branch), no invented
// "Settings" screens with nothing behind them. SUPER_ADMIN accounts get
// the branch switcher here (moved out of the header); everyone else just
// sees their own name/role + Log Out.
function toggleProfileMenu() {
    const menu = document.getElementById("mob-profile-menu");
    if (!menu) return;
    if (menu.style.display === "block") {
        closeProfileMenu();
    } else {
        populateProfileMenu();
        menu.style.display = "block";
        setTimeout(() => document.addEventListener("click", handleProfileMenuOutsideClick), 0);
    }
}

function closeProfileMenu() {
    const menu = document.getElementById("mob-profile-menu");
    if (menu) menu.style.display = "none";
    document.removeEventListener("click", handleProfileMenuOutsideClick);
}

function handleProfileMenuOutsideClick(e) {
    const menu = document.getElementById("mob-profile-menu");
    if (!menu || menu.contains(e.target)) return;
    closeProfileMenu();
}

function populateProfileMenu() {
    const user = mobSession && mobSession.user;
    const name = (user && (user.full_name || user.name)) || "Staff";
    setText("mob-profile-name", name);
    const role = (user && user.role) || "";
    setText("mob-profile-role", role ? role.replace(/_/g, " ").toLowerCase() : "—");

    const branchRow = document.getElementById("mob-profile-branch-row");
    if (!branchRow) return;
    const isSuperAdmin = role === "SUPER_ADMIN";
    branchRow.style.display = isSuperAdmin ? "block" : "none";
    if (isSuperAdmin) {
        const sel = document.getElementById("mob-branch-select");
        if (sel) sel.value = currentBranch;
    }
}

// ── Profile Settings modal: Full Name + Change Password + Photo ─────
// Full Name/Change Password mirror desktop's real "My Account" panel
// (update_my_profile()/set_user_password() in
// store_manager_controller.py) exactly — two separate save actions with
// their own feedback line, same as desktop. Photo upload has no desktop
// equivalent at all (see sql/store_mobile_profile_v18.sql).
async function openProfileSettingsModal() {
    closeProfileMenu();
    const overlay = document.getElementById("ps-modal-overlay");
    if (!overlay) return;
    overlay.classList.add("open");

    pendingAvatarDataUrl = undefined;
    pendingAvatarChanged = false;
    document.getElementById("ps-avatar-file").value = "";
    setText("ps-profile-feedback", "");
    setText("ps-password-feedback", "");
    document.getElementById("ps-new-password").value = "";
    document.getElementById("ps-confirm-password").value = "";

    const nameInput = document.getElementById("ps-full-name");
    const user = mobSession && mobSession.user;
    nameInput.value = (mobProfile && mobProfile.full_name) || (user && (user.full_name || user.name)) || "";
    renderProfileSettingsAvatarPreview((mobProfile && mobProfile.avatar_data_url) || null);

    // Refresh from the server in case the cached mobProfile is stale
    // (e.g. photo set from a different device).
    try {
        const { ok, data } = await apiFetch("/profile");
        if (ok && data.success) {
            mobProfile = data.profile;
            nameInput.value = mobProfile.full_name || nameInput.value;
            renderProfileSettingsAvatarPreview(mobProfile.avatar_data_url || null);
        }
    } catch {
        // Non-fatal — modal still usable with whatever was cached.
    }
}

function closeProfileSettingsModal() {
    const overlay = document.getElementById("ps-modal-overlay");
    if (overlay) overlay.classList.remove("open");
}

function renderProfileSettingsAvatarPreview(dataUrl) {
    const preview = document.getElementById("ps-avatar-preview");
    const removeBtn = document.getElementById("ps-remove-avatar-btn");
    if (dataUrl) {
        preview.innerHTML = `<img src="${dataUrl}" alt="">`;
        removeBtn.style.display = "inline-flex";
    } else {
        preview.innerHTML = `<i class="fa-solid fa-user"></i>`;
        removeBtn.style.display = "none";
    }
}

// Resizes/compresses the chosen photo client-side via <canvas> before it
// ever reaches the network — keeps the data: URL small (avatar_data_url
// is stored directly in Postgres, see store_mobile_profile_v18.sql, so
// there's no server-side resize step the way an actual file-upload
// pipeline would have one).
const AVATAR_MAX_DIMENSION = 256;
const AVATAR_JPEG_QUALITY = 0.75;

function handleProfileAvatarSelect(input) {
    const file = input.files && input.files[0];
    if (!file) return;
    if (!file.type.startsWith("image/")) {
        rAlert("Please choose an image file.");
        return;
    }

    const reader = new FileReader();
    reader.onload = () => {
        const img = new Image();
        img.onload = () => {
            const canvas = document.createElement("canvas");
            canvas.width = AVATAR_MAX_DIMENSION;
            canvas.height = AVATAR_MAX_DIMENSION;
            const ctx = canvas.getContext("2d");
            // Cover-crop to a square so different aspect ratios don't
            // get squished into an oval-looking avatar.
            const side = Math.min(img.width, img.height);
            const sx = (img.width - side) / 2;
            const sy = (img.height - side) / 2;
            ctx.drawImage(img, sx, sy, side, side, 0, 0, AVATAR_MAX_DIMENSION, AVATAR_MAX_DIMENSION);
            const dataUrl = canvas.toDataURL("image/jpeg", AVATAR_JPEG_QUALITY);
            pendingAvatarDataUrl = dataUrl;
            pendingAvatarChanged = true;
            renderProfileSettingsAvatarPreview(dataUrl);
        };
        img.onerror = () => rAlert("Could not read that image — please try a different file.");
        img.src = reader.result;
    };
    reader.onerror = () => rAlert("Could not read that file.");
    reader.readAsDataURL(file);
}

function removeProfileAvatar() {
    pendingAvatarDataUrl = ""; // "" = explicit clear, per store_update_profile()'s convention
    pendingAvatarChanged = true;
    document.getElementById("ps-avatar-file").value = "";
    renderProfileSettingsAvatarPreview(null);
}

async function submitProfileSettings(e) {
    e.preventDefault();
    const fullName = document.getElementById("ps-full-name").value.trim();
    const feedback = document.getElementById("ps-profile-feedback");
    if (!fullName) {
        feedback.textContent = "Full Name cannot be empty.";
        feedback.className = "ps-feedback error";
        return;
    }

    feedback.textContent = "Saving...";
    feedback.className = "ps-feedback";
    try {
        const body = { full_name: fullName };
        if (pendingAvatarChanged) body.avatar_data_url = pendingAvatarDataUrl;

        const { ok, data } = await apiFetch("/profile", { method: "POST", body });
        if (!ok || !data.success) throw new Error(data.message || "Failed to save profile.");

        feedback.textContent = "Saved.";
        feedback.className = "ps-feedback success";
        pendingAvatarChanged = false;

        // Keep the session's cached name in sync everywhere it's shown
        // (greeting, profile menu, header) without forcing a re-login —
        // same reasoning as desktop's own in-memory session sync in
        // update_my_profile().
        if (mobSession && mobSession.user) {
            mobSession.user.full_name = fullName;
            saveMobSession(mobSession);
        }
        renderMobGreeting();
        populateProfileMenu();
        await loadMobProfile();
    } catch (err) {
        feedback.textContent = "❌ " + err.message;
        feedback.className = "ps-feedback error";
    }
}

async function submitProfilePassword(e) {
    e.preventDefault();
    const currentPassword = document.getElementById("ps-current-password").value;
    const newPassword = document.getElementById("ps-new-password").value;
    const confirmPassword = document.getElementById("ps-confirm-password").value;
    const feedback = document.getElementById("ps-password-feedback");

    if (!currentPassword) {
        feedback.textContent = "Enter your current password.";
        feedback.className = "ps-feedback error";
        return;
    }

    if (newPassword.length < 6) {
        feedback.textContent = "Password must be at least 6 characters.";
        feedback.className = "ps-feedback error";
        return;
    }
    if (newPassword !== confirmPassword) {
        feedback.textContent = "Passwords do not match.";
        feedback.className = "ps-feedback error";
        return;
    }

    feedback.textContent = "Updating...";
    feedback.className = "ps-feedback";
    try {
        const { ok, data } = await apiFetch("/profile/password", { method: "POST", body: { current_password: currentPassword, new_password: newPassword } });
        if (!ok || !data.success) throw new Error(data.message || "Failed to change password.");

        feedback.textContent = "Password changed.";
        feedback.className = "ps-feedback success";
        document.getElementById("ps-current-password").value = "";
        document.getElementById("ps-new-password").value = "";
        document.getElementById("ps-confirm-password").value = "";
    } catch (err) {
        feedback.textContent = "❌ " + err.message;
        feedback.className = "ps-feedback error";
    }
}

// ── 3. Initialization ───────────────────────────────────────────────
document.addEventListener("DOMContentLoaded", async () => {
    if (!checkDeviceGuard()) return;

    const stored = loadStoredSession();
    if (stored && stored.token) {
        mobSession = stored;
        // Verify the token is still valid server-side before trusting it
        // (it may have expired since the phone was last opened).
        try {
            const { ok, data } = await apiFetch("/resolve");
            if (ok && data.success) {
                mobSession.user = data.user;
                await showAppScreen();
                return;
            }
        } catch {
            // apiFetch already routed us to the login screen on 401
            return;
        }
    }
    showLoginScreen();
});

// ── 4. Login / 2FA / Logout ──────────────────────────────────────────
// Sequence: /login (password) -> either straight in (device already
// trusted), or a pending_token + one of totp_setup_required/totp_required
// -> submitMobTotpSetup / submitMobTotpVerify finishes the job and hands
// back the same {success, session_token, user} shape /login's direct
// success path would have returned.
// 10/12/2026 (owner): one ID for everything. The phone signs in with the Rasumi Apps e-mail + password and the SAME
// Rasumi Apps two-step code (POST /auth/login -> /auth/mfa). No separate Staff ID, password or authenticator any more.
// An account without two-step verification is told to turn it on in Rasumi Apps first.
let mobMfaMode = null;   // "rasumi" while the /auth/mfa code step is open
async function submitMobLogin(e) {
    e.preventDefault();
    const userId = document.getElementById("mob-login-userid").value.trim();
    const password = document.getElementById("mob-login-password").value;
    const submitBtn = document.getElementById("mob-login-submit");
    const errEl = document.getElementById("mob-login-error");
    const warnEl = document.getElementById("mob-login-warn");
    errEl.style.display = "none";
    if (warnEl) warnEl.style.display = "none";

    if (!userId) return;
    submitBtn.disabled = true;
    submitBtn.textContent = "Logging in...";
    try {
        const deviceToken = loadStoredDeviceToken();
        const res = await apiFetch("/auth/login", {
            method: "POST",
            body: { email: userId, password, device_token: deviceToken },
            auth: false,
        });
        const data = res.data || {};
        if (res.status === 404) {
            errEl.textContent = "The Store Portal server is being updated. Please try again in a few minutes.";
            errEl.style.display = "block";
            return;
        }
        if (data.status === "mfa_required") {
            pendingTotpToken = data.pending_token;
            mobMfaMode = "rasumi";
            showTotpVerifyScreen();
            return;
        }
        if (data.mfa_off) {
            if (warnEl) {
                warnEl.innerHTML = '<i class="fa-solid fa-shield-halved"></i> ' + escapeHtml(data.message || "Turn on two-step verification in Rasumi Apps first.");
                warnEl.style.display = "block";
            } else {
                errEl.textContent = data.message || "Turn on two-step verification in Rasumi Apps first.";
                errEl.style.display = "block";
            }
            return;
        }

        if (data.status === "totp_setup_required") {
            pendingTotpToken = data.pending_token;
            await beginMobTotpSetup();
            return;
        }
        if (data.status === "totp_required") {
            pendingTotpToken = data.pending_token;
            showTotpVerifyScreen();
            return;
        }
        if (!data.success) {
            errEl.textContent = data.message || "Login failed.";
            errEl.style.display = "block";
            return;
        }

        saveMobSession({ token: data.session_token, user: data.user });
        document.getElementById("mob-login-form").reset();
        await showAppScreen();
    } catch (err) {
        errEl.textContent = "Could not reach the server. Please try again.";
        errEl.style.display = "block";
    } finally {
        submitBtn.disabled = false;
        submitBtn.textContent = "SIGN IN";       // same label as the page shows before the first try
    }
}

// Fetches the QR/secret for a brand-new TOTP setup right after /login says
// this account has none confirmed yet.
async function beginMobTotpSetup() {
    try {
        const { data } = await totpFetch("/totp/setup");
        if (!data.success) {
            showLoginScreen(data.message || "Could not start 2FA setup. Please try again.");
            return;
        }
        showTotpSetupScreen(data.secret, data.otpauth_uri);
    } catch {
        showLoginScreen("Could not reach the server. Please try again.");
    }
}

async function submitMobTotpSetup(e) {
    e.preventDefault();
    const code = document.getElementById("mob-totp-setup-code").value.trim();
    const submitBtn = document.getElementById("mob-totp-setup-submit");
    const errEl = document.getElementById("mob-totp-setup-error");
    errEl.style.display = "none";

    submitBtn.disabled = true;
    submitBtn.textContent = "Verifying...";
    try {
        // trust_device: true — the device completing first-time setup IS
        // the device being registered, per the "bank app" model requested:
        // password + TOTP together is the registration event.
        const { data } = await totpFetch("/totp/verify-setup", { code, trust_device: true });
        if (!data.success) {
            errEl.textContent = data.message || "Incorrect code.";
            errEl.style.display = "block";
            return;
        }
        finishMobTotpLogin(data);
    } catch {
        errEl.textContent = "Could not reach the server. Please try again.";
        errEl.style.display = "block";
    } finally {
        submitBtn.disabled = false;
        submitBtn.innerHTML = '<i class="fa-solid fa-link"></i> Verify &amp; Link Device';
    }
}

async function submitMobTotpVerify(e) {
    e.preventDefault();
    const code = document.getElementById("mob-totp-verify-code").value.trim();
    const submitBtn = document.getElementById("mob-totp-verify-submit");
    const errEl = document.getElementById("mob-totp-verify-error");
    errEl.style.display = "none";

    submitBtn.disabled = true;
    submitBtn.textContent = "Verifying...";
    try {
        if (mobMfaMode === "rasumi") {
            // the Rasumi Apps authenticator code; the encrypted pending token carries the sign-in (5 min)
            const rem = document.getElementById("mob-totp-remember");
            const res = await fetch(`${STORE_API_BASE_URL}/auth/mfa`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ pending_token: pendingTotpToken, code, remember: !rem || rem.checked, device_token: loadStoredDeviceToken() }),
            });
            const d = await res.json().catch(() => ({}));
            if (d.expired) { mobMfaMode = null; pendingTotpToken = null; showLoginScreen(d.message || "This step timed out. Log in again."); return; }
            if (d.mfa_off) { mobMfaMode = null; showLoginScreen(); const w = document.getElementById("mob-login-warn"); if (w) { w.textContent = d.message; w.style.display = "block"; } return; }
            if (!d.success) {
                errEl.textContent = d.message || "Incorrect code.";
                errEl.style.display = "block";
                return;
            }
            mobMfaMode = null;
            finishMobTotpLogin(d);
            return;
        }
        const { data } = await totpFetch("/totp/verify", { code, trust_device: true });
        if (!data.success) {
            errEl.textContent = data.message || "Incorrect code.";
            errEl.style.display = "block";
            return;
        }
        finishMobTotpLogin(data);
    } catch {
        errEl.textContent = "Could not reach the server. Please try again.";
        errEl.style.display = "block";
    } finally {
        submitBtn.disabled = false;
        submitBtn.innerHTML = '<i class="fa-solid fa-check"></i> Verify';
    }
}

function finishMobTotpLogin(data) {
    pendingTotpToken = null;
    if (data.device_token) saveDeviceToken(data.device_token);
    saveMobSession({ token: data.session_token, user: data.user });
    document.getElementById("mob-totp-setup-form").reset();
    document.getElementById("mob-totp-verify-form").reset();
    showAppScreen();
}

function logoutMob() {
    stopMobRefreshPoll();
    clearMobSession();
    // Deliberately NOT clearing the device token here — logging out and
    // back in on the same phone shouldn't force a fresh TOTP prompt. Only
    // an admin revoking this device (Admin Console) should do that.
    showLoginScreen();
}

// ── 5. Branch Change Handler ─────────────────────────────────────────
async function onMobBranchChange(branchCode) {
    currentBranch = branchCode;
    closeProfileMenu(); // branch switcher now lives in the profile menu
    // Independent calls — run concurrently rather than sum their latency
    // (see the matching comment in showAppScreen()).
    await Promise.all([loadMobMasterlist(), loadMobDashboardStats(), refreshNotifBadge()]);
    const bincardSelect = document.getElementById("mob-bincard-sku-select");
    if (bincardSelect && bincardSelect.value) {
        loadMobBinCard(bincardSelect.value);
    }
    if (currentMobTab === "delivery") loadMobDelivery();
}

// ── 6. Tab Navigation Switcher ───────────────────────────────────────
// The top horizontal sub-tabs bar is gone — the bottom nav is now the
// only navigation, so this only needs to touch panels + bottom nav items.
// IMPORTANT: scope the nav-item lookup to .mobile-bottom-nav specifically.
// A bare ".nav-item" query used to also match the old header logout
// button (it shared the same class), which shifted every active-state
// index off by one — e.g. clicking "Home" would highlight the logout
// icon instead of the actual Home button. The logout button now lives in
// the profile menu with its own class, but scoping here defensively
// prevents this exact class-collision bug from recurring.
function switchMobTab(tabName) {
    currentMobTab = tabName;
    document.querySelectorAll(".panel").forEach((p) => p.classList.remove("active"));

    const targetPanel = document.getElementById(`panel-${tabName}`);
    if (targetPanel) targetPanel.classList.add("active");

    const tabsMap = { dash: 0, masterlist: 1, bincard: 2, receive: 3, transfer: 4, delivery: 5 };
    const tabIdx = tabsMap[tabName] || 0;

    const bottomNavBtns = document.querySelectorAll(".mobile-bottom-nav .nav-item");
    bottomNavBtns.forEach((n) => n.classList.remove("active"));
    if (bottomNavBtns[tabIdx]) bottomNavBtns[tabIdx].classList.add("active");

    if (tabName === "delivery") loadMobDelivery();

    window.scrollTo({ top: 0, behavior: "smooth" });
}

// ── 6b. Delivery Invoices (Available / History) ─────────────────────
// Delivered FV lines of the caller's branch + the supplier invoice PDF. Separate from PO Mailer:
// GET /delivery and GET /delivery/download on store-api (branch scope enforced there and in the DB).
let mobDeliveryTab = "AVAILABLE";
let mobDeliveryRows = [];
let mobDeliveryReq = 0;

function setMobDeliveryTab(tab) {
    mobDeliveryTab = tab === "HISTORY" ? "HISTORY" : "AVAILABLE";
    document.querySelectorAll("#panel-delivery .dt-seg-tab").forEach((b) => b.classList.toggle("active", b.dataset.tab === mobDeliveryTab));
    const s = document.getElementById("mob-delivery-search");
    if (s) s.value = "";
    loadMobDelivery();
}

function _mobDeliveryWhen(iso) {
    const d = iso ? new Date(iso) : null;
    if (!d || isNaN(d.getTime())) return "";
    const p = (n) => String(n).padStart(2, "0");
    return `${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

function _mobDeliveryAgo(iso) {
    const t = iso ? new Date(iso).getTime() : 0;
    if (!t) return "";
    const m = Math.max(0, Math.round((Date.now() - t) / 60000));
    if (m < 1) return "just now";
    if (m < 60) return `${m} min ago`;
    const h = Math.round(m / 60);
    return h < 48 ? `${h} h ago` : `${Math.round(h / 24)} d ago`;
}

async function loadMobDelivery() {
    const tbody = document.getElementById("mob-delivery-tbody");
    if (!tbody) return;
    const myReq = ++mobDeliveryReq;
    tbody.innerHTML = `<tr><td colspan="4" class="dl-empty">Loading...</td></tr>`;
    try {
        const { ok, data } = await apiFetch(`/delivery?branch_code=${encodeURIComponent(currentBranch)}&tab=${mobDeliveryTab}`);
        if (myReq !== mobDeliveryReq) return;
        if (!ok || !data.success) throw new Error((data && data.message) || "Could not load deliveries.");
        mobDeliveryRows = data.rows || [];
        const c = data.counts || {};
        const a = document.getElementById("mob-delivery-count-AVAILABLE"); if (a) a.textContent = c.available || 0;
        const h = document.getElementById("mob-delivery-count-HISTORY"); if (h) h.textContent = c.history || 0;
        const chip = document.getElementById("mob-delivery-branch"); if (chip) chip.textContent = data.branch || currentBranch;
        const u = document.getElementById("mob-delivery-updated");
        if (u) u.textContent = c.last_checked_at ? `Status updated ${_mobDeliveryAgo(c.last_checked_at)}` : "";
        renderMobDelivery();
    } catch (e) {
        if (myReq !== mobDeliveryReq) return;
        tbody.innerHTML = `<tr><td colspan="4" class="dl-empty">${escapeHtml(e.message || "Could not load deliveries.")}</td></tr>`;
    }
}

function renderMobDelivery() {
    const tbody = document.getElementById("mob-delivery-tbody");
    if (!tbody) return;
    const q = ((document.getElementById("mob-delivery-search") || {}).value || "").trim().toLowerCase();
    const rows = mobDeliveryRows.filter((r) => !q || [r.po_no, r.description, r.invoice_no].some((v) => String(v || "").toLowerCase().includes(q)));
    const cnt = document.getElementById("mob-delivery-total");
    if (cnt) cnt.textContent = `${rows.length} ${mobDeliveryTab === "HISTORY" ? "downloaded" : "delivered"} item${rows.length === 1 ? "" : "s"}`;
    if (!rows.length) {
        const msg = q ? "No matching item." : (mobDeliveryTab === "HISTORY" ? "No invoice has been downloaded yet." : "No delivered item waiting for download.");
        tbody.innerHTML = `<tr><td colspan="4" class="dl-empty">${msg}</td></tr>`;
        return;
    }
    const dlIcon = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v12M7 10l5 5 5-5M4 21h16"/></svg>`;
    const clockIcon = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>`;
    tbody.innerHTML = rows.map((r) => {
        const hist = mobDeliveryTab === "HISTORY";
        let btn;
        if (!r.has_file) btn = (r.file_status === "FAILED")      // no button until a real PDF exists
            ? `<span class="dl-none" title="Not found yet - retrying">&mdash;</span>`
            : `<span class="dl-spin" title="Preparing..."></span>`;
        else {
            const id = Number(r.item_id);
            const penIcon = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>`;
            btn = `<span class="dl-acts"><button class="dl-btn${hist ? " dl-got" : ""}" title="${hist ? "Download original again" : "Download original invoice"}" onclick="downloadMobDelivery(${id}, this, false)">${dlIcon}</button>` +
                (((mobSession && mobSession.user && mobSession.user.role === "SUPER_ADMIN") || (mobSession && mobSession.user && mobSession.user.capabilities && mobSession.user.capabilities.signed_invoice))
                    ? `<button class="dl-btn dl-sign" title="Download signed copy (my signature + company chop)" onclick="downloadMobDelivery(${id}, this, true)">${penIcon}</button>` : "") + `</span>`;
        }
        const statusCell = hist
            ? `<span class="dl-done">Downloaded</span><div class="dl-po">${escapeHtml(_mobDeliveryWhen(r.last_dl_at))}${r.last_dl_by ? " · " + escapeHtml(r.last_dl_by) : ""}</div>`
            : `<span class="dl-badge">Delivered</span>`;
        return `<tr>
            <td><div class="dl-item">${escapeHtml(r.description || "")}${r.received ? ` <span style="display:inline-block;margin-left:4px;padding:0 6px;border-radius:999px;font-size:10px;font-weight:700;color:#15803d;background:#dcfce7;border:1px solid #86efac">Received</span>` : ""}</div><div class="dl-po">${escapeHtml(r.po_no || "")} &middot; Qty ${Number(r.qty || 0).toLocaleString()}</div><div class="dl-po">${escapeHtml(String(r.supplier || "").replace(/\s+pharma$/i, ""))} &middot; ${escapeHtml(String(r.delivery_date || "").slice(0, 10).split("-").reverse().join("/"))}</div></td>
            <td class="dl-inv">${escapeHtml(r.invoice_no || "")}</td>
            <td>${statusCell}</td>
            <td class="dt-tc">${btn}</td></tr>`;
    }).join("");
}

async function downloadMobDelivery(itemId, btn, signed) {
    if (btn) btn.disabled = true;
    try {
        const headers = {};
        if (mobSession && mobSession.token) headers.Authorization = `Bearer ${mobSession.token}`;
        const res = await fetch(`${STORE_API_BASE_URL}/delivery/download?item_id=${encodeURIComponent(itemId)}${signed === true ? "&signed=1" : ""}`, { headers });
        if (res.status === 401) {
            clearMobSession();
            showLoginScreen("Session expired. Please log in again.");
            return;
        }
        if (!res.ok) {
            const j = await res.json().catch(() => ({}));
            rAlert(j.message || "Could not download the invoice.");
            if (btn) btn.disabled = false;
            return;
        }
        const name = res.headers.get("X-Delivery-File") || "invoice.pdf";
        const url = URL.createObjectURL(await res.blob());
        const a = document.createElement("a");
        a.href = url;
        a.download = name;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 30000);
        loadMobDelivery();                         // the line moves to History
    } catch (e) {
        rAlert("Could not download the invoice.");
        if (btn) btn.disabled = false;
    }
}

// ── 7. Masterlist Loader ─────────────────────────────────────────────
async function loadMobMasterlist() {
    try {
        const { ok, data } = await apiFetch(`/masterlist?branch_code=${encodeURIComponent(currentBranch)}`);
        if (!ok) throw new Error(data.message || "Failed to load masterlist.");
        masterlistData = Array.isArray(data) ? data : [];

        // Route through the same filter pipeline the search/category
        // controls use (adds the active-only default below) so the
        // very first render already matches what re-filtering later
        // would show, instead of briefly flashing inactive items.
        filterMobMasterlist();
        populateProductDropdowns(masterlistData);
    } catch (e) {
        console.error("Error loading masterlist:", e);
        const tbody = document.getElementById("mob-masterlist-tbody");
        if (tbody) tbody.innerHTML = `<tr><td colspan="7" style="text-align:center; color:var(--red-alert);">Error loading data: ${escapeHtml(e.message)}</td></tr>`;
    }
}

function renderMobMasterlist(items) {
    const tbody = document.getElementById("mob-masterlist-tbody");
    if (!items || items.length === 0) {
        tbody.innerHTML = `<tr><td colspan="7" style="text-align:center; color:var(--text-muted);">No products found</td></tr>`;
        return;
    }

    // BUG FIX: headers are no longer clickable/sortable (per explicit
    // instruction) — always sort by SKU/Item Code ascending, matching
    // desktop Masterlist's own default (masterlistSortCol = "sku" in
    // store_portal.js) rather than whatever order the /masterlist
    // response happened to arrive in (it's ordered by product NAME
    // server-side, not SKU).
    const sorted = items.slice().sort((a, b) => (a.sku || "").localeCompare(b.sku || ""));

    tbody.innerHTML = sorted.map((p) => {
        const packSize = p.pack_size || 1;
        // BUG FIX: selling_price in the DB is the price PER TAB/UNIT, not
        // per box — same convention documented in store_portal.js's
        // renderMasterlistTable() ("Note: selling_price in DB is price
        // per unit/tab"). This used to be read as a per-BOX price and
        // then (wrongly) divided by pack_size for "per tab", which is
        // backwards, and never fell back to unit_cost when selling_price
        // was unset — both together are why prices/Total Cost never
        // matched the desktop app. Also removed the separate "Price
        // (Box)" column entirely: desktop only ever shows ONE price
        // column (Selling Price, per tab) plus Total Cost — mobile
        // matches that now instead of inventing an extra column.
        const unitPrice = (p.selling_price && p.selling_price > 0) ? p.selling_price : (p.unit_cost || 0);
        // app_balance is in BOX units (same convention as the desktop
        // masterlist / bin card — see get_store_products()).
        const qtyOnHandBox = p.app_balance || 0;
        const qtyOnHandTab = packSize > 0 ? qtyOnHandBox * packSize : qtyOnHandBox;
        // Total Cost = total TAB units on hand × per-tab price — exactly
        // desktop's `tabVal * unitPrice` (renderMasterlistTable()), not
        // BOX qty × price like the old mobile code had.
        const totalCostEst = qtyOnHandTab * unitPrice;
        // VIMS comparison column — parity with desktop's Masterlist (which
        // shows app_balance alongside vims_balance so a staff member can
        // spot a portal-vs-VIMS mismatch at a glance). The Worker's
        // /masterlist response already includes vims_balance; mobile just
        // wasn't displaying it. vims_balance is in TABLET units (raw sum,
        // same convention as app_balance's underlying store, see
        // store_manager_controller.py) — divide by pack_size to compare
        // box-to-box against qtyOnHandBox.
        const vimsBox = packSize > 0 ? Math.floor((p.vims_balance || 0) / packSize) : (p.vims_balance || 0);
        const hasVimsData = p.vims_balance !== undefined && p.vims_balance !== null;
        const mismatch = hasVimsData && vimsBox !== qtyOnHandBox;

        return `
            <tr>
                <td><strong style="color:var(--primary-blue);">${escapeHtml(p.sku)}</strong></td>
                <td style="max-width: 140px; overflow:hidden; text-overflow:ellipsis;">${escapeHtml(p.name)}</td>
                <td style="text-align:center; font-weight:700; ${mismatch ? "color:var(--red-alert);" : ""}">${qtyOnHandBox}</td>
                <td style="text-align:center; ${mismatch ? "color:var(--amber-warn); font-weight:700;" : "color:var(--text-muted);"}">${hasVimsData ? vimsBox : "—"}${mismatch ? ' <i class="fa-solid fa-triangle-exclamation" title="Portal/VIMS mismatch"></i>' : ""}</td>
                <td><span class="price-tag-tab">RM ${unitPrice.toFixed(2)}</span></td>
                <td>RM ${totalCostEst.toFixed(2)}</td>
                <td>
                    <button class="mob-icon-btn" title="View Bin Card Ledger" onclick="openItemBinCard('${escapeHtml(p.sku)}')">
                        <i class="fa-solid fa-book"></i>
                    </button>
                </td>
            </tr>
        `;
    }).join("");
}

function filterMobMasterlist() {
    const query = (document.getElementById("mob-search-input").value || "").toLowerCase().trim();
    const cat = document.getElementById("mob-cat-select").value;

    const filtered = masterlistData.filter((p) => {
        const matchesQuery = !query || (p.sku || "").toLowerCase().includes(query) || (p.name || "").toLowerCase().includes(query);
        const matchesCat = cat === "ALL" || (p.category && p.category.toUpperCase() === cat);
        // BUG FIX: mobile had no active/inactive filtering at all, so a
        // product marked inactive on desktop (toggle_product_active_status)
        // still showed up here. Desktop's own Masterlist defaults its
        // status filter to "active" (masterlistStatusFilter = "active" in
        // store_portal.js) and hides is_active === false items unless the
        // user explicitly switches the filter — mobile has no such filter
        // UI, so it just always applies that same default instead.
        const isActive = p.is_active !== false;
        return matchesQuery && matchesCat && isActive;
    });

    renderMobMasterlist(filtered);
}

function populateProductDropdowns(prods) {
    const bincardSel = document.getElementById("mob-bincard-sku-select");
    const rcvSel = document.getElementById("mob-rcv-sku");
    const trfSel = document.getElementById("mob-trf-sku");

    const optionsHtml = '<option value="">-- Select Product --</option>' +
        prods.map((p) => `<option value="${escapeHtml(p.sku)}">${escapeHtml(p.sku)} - ${escapeHtml(p.name)}</option>`).join("");

    if (bincardSel) bincardSel.innerHTML = optionsHtml;
    if (rcvSel) rcvSel.innerHTML = optionsHtml;
    if (trfSel) trfSel.innerHTML = optionsHtml;
}

function loadMobBinCardDropdown() {
    // masterlist load already populates the dropdown; kept as a
    // separate no-op entry point so DOMContentLoaded's call sequence
    // reads the same as it always has.
}

function openItemBinCard(sku) {
    const bincardSel = document.getElementById("mob-bincard-sku-select");
    if (bincardSel) bincardSel.value = sku;
    switchMobTab("bincard");
    loadMobBinCard(sku);
}

// ── 8. Bin Card Ledger Loader ──────────────────────────────────────────
// Markup mirrors the desktop app's Stock Control Card exactly (grouped
// PARTICULARS/REMARKS header, MFG + EXPIRY columns the old mobile table
// didn't show at all) — see index.html #panel-bincard.
async function loadMobBinCard(sku) {
    if (!sku) {
        document.getElementById("mob-bin-name").textContent = "SELECT AN ITEM TO VIEW";
        document.getElementById("mob-bin-sku").textContent = "-";
        document.getElementById("mob-bin-price").textContent = "-";
        document.getElementById("mob-bin-pack").textContent = "-";
        document.getElementById("mob-bincard-tbody").innerHTML = `<tr><td colspan="11" class="dt-empty">Select a product above to load its transaction history ledger.</td></tr>`;
        return;
    }

    try {
        const { ok, data } = await apiFetch(`/bincard?sku=${encodeURIComponent(sku)}&branch_code=${encodeURIComponent(currentBranch)}`);
        if (!ok || data.error) throw new Error(data.error || "Failed to load bin card.");

        document.getElementById("mob-bin-name").textContent = (data.name || "").toUpperCase();
        document.getElementById("mob-bin-sku").textContent = data.sku || sku;
        document.getElementById("mob-bin-pack").textContent = data.pack_size || 1;
        document.getElementById("mob-bin-price").textContent = parseFloat(data.selling_price || 0).toFixed(2);

        const rows = data.ledger || [];
        const tbody = document.getElementById("mob-bincard-tbody");
        if (rows.length === 0) {
            tbody.innerHTML = `<tr><td colspan="11" class="dt-empty">No ledger movements recorded for this item</td></tr>`;
        } else {
            tbody.innerHTML = rows.map((r) => `
                <tr>
                    <td>${r.no}</td>
                    <td>${escapeHtml(r.date)}</td>
                    <td>${escapeHtml(r.po || "-")}</td>
                    <td>${escapeHtml(r.inv || "-")}</td>
                    <td class="dt-in">${r.in || "-"}</td>
                    <td class="dt-out">${r.out || "-"}</td>
                    <td><strong>${r.bal}</strong></td>
                    <td>${escapeHtml(r.batch || "-")}</td>
                    <td>${escapeHtml(r.mfg || "-")}</td>
                    <td>${escapeHtml(r.expiry || "-")}</td>
                    <td>${escapeHtml((r.staff || "SYSTEM").toUpperCase())}</td>
                </tr>
            `).join("");
        }
    } catch (e) {
        console.error("Error loading bin card:", e);
        document.getElementById("mob-bincard-tbody").innerHTML = `<tr><td colspan="11" class="dt-empty" style="color:var(--red-alert);">Error loading ledger: ${escapeHtml(e.message)}</td></tr>`;
    }
}

// ── 9. Dashboard Stats & Chart Loader ───────────────────────────────────
// 1:1 port of the desktop "Store Metrics Dashboard" (src/web/
// store_portal.html view-dashboard + store_portal.js renderInventoryFlow-
// Chart) — same 5 KPI fields, same panel sections, same mixed bar+line
// chart config. All fields below already exist in get_store_dashboard_
// stats()'s response (cloudflare/store-api/src/routes/dashboard.js) —
// this only changes how the mobile page RENDERS them, not the backend.
async function loadMobDashboardStats() {
    try {
        const { ok, data } = await apiFetch(`/dashboard?branch_code=${encodeURIComponent(currentBranch)}`);
        if (!ok || data.error) throw new Error(data.error || "Failed to load dashboard.");

        const branchLabelEl = document.getElementById("dt-dash-branch");
        if (branchLabelEl) branchLabelEl.textContent = currentBranch;

        setText("dt-stat-total-item", data.total_items);
        setText("dt-stat-out-stock", data.out_of_stock);
        setText("dt-stat-total-in", data.total_in);
        setText("dt-stat-total-out", data.total_out);
        setText("dt-stat-remaining", data.remaining_stock);

        renderKpiTrend("dt-trend-total-in", computeMonthTrend(data.chart_in || []));
        renderKpiTrend("dt-trend-total-out", computeMonthTrend(data.chart_out || []));

        dashOutOfStockData = data.out_of_stock_list || [];
        dashExpiringSoonData = data.expiring_soon || [];
        const outstockSearchEl = document.getElementById("dt-outstock-search");
        const expiringSearchEl = document.getElementById("dt-expiring-search");
        if (outstockSearchEl) outstockSearchEl.value = "";
        if (expiringSearchEl) expiringSearchEl.value = "";
        renderDashOutOfStock(dashOutOfStockData);
        renderDashExpiring(dashExpiringSoonData);

        renderDtTable("mob-dash-transfers-tbody", data.transfer_summary, 4, "No recent transfers", (t) => `
            <tr>
                <td>${escapeHtml(formatDestShortform(t.destination))}</td>
                <td class="dt-tc">${t.in_transit || 0}</td>
                <td class="dt-tc">${t.received || 0}</td>
                <td class="dt-tc">${t.pending || 0}</td>
            </tr>
        `);

        dashFastMovingData = data.fast_moving || [];
        dashSlowMovingData = data.slow_moving || [];
        dashRecentMovementsData = data.recent_movements || [];
        renderDashMovementsTab();

        renderDashAlerts(data);
        renderDashMiniStats(data);
        renderMobChart(data.chart_labels || [], data.chart_in || [], data.chart_out || []);
    } catch (e) {
        console.error("Error loading dashboard stats:", e);
    }
}

// ── Out of Stock / Expiring Soon — icon-row lists + client-side search ──
function renderIconList(containerId, list, emptyMsg, rowFn) {
    const el = document.getElementById(containerId);
    if (!el) return;
    const rows = list || [];
    if (rows.length === 0) {
        el.innerHTML = `<div class="dt-empty">${escapeHtml(emptyMsg)}</div>`;
        return;
    }
    el.innerHTML = rows.map(rowFn).join("");
}

function renderDashOutOfStock(list, hasQuery) {
    const emptyMsg = hasQuery ? "No matching items found" : "All items in stock";
    renderIconList("mob-dash-outstock-list", list, emptyMsg, (p) => `
        <div class="dt-icon-row">
            <span class="dt-icon-row-icon red"><i class="fa-solid fa-circle-exclamation"></i></span>
            <div class="dt-icon-row-body">
                <div class="dt-icon-row-title">${escapeHtml(p.name)}</div>
                <div class="dt-icon-row-sub">SKU: ${escapeHtml(p.sku)}</div>
            </div>
            <i class="fa-solid fa-chevron-right dt-icon-row-chevron"></i>
        </div>
    `);
    setText("dt-outstock-count", `${list.length} item${list.length === 1 ? "" : "s"}`);
}

function renderDashExpiring(list, hasQuery) {
    const emptyMsg = hasQuery ? "No matching items found" : "No items expiring within 8 months";
    renderIconList("mob-dash-expiring-list", list, emptyMsg, (p) => `
        <div class="dt-icon-row">
            <span class="dt-icon-row-icon orange"><i class="fa-solid fa-calendar-days"></i></span>
            <div class="dt-icon-row-body">
                <div class="dt-icon-row-title">${escapeHtml(p.name)}</div>
                <div class="dt-icon-row-sub">EXP: ${escapeHtml(p.expiry_date)}</div>
            </div>
            <span class="dt-days-left-badge">${p.days_left}d left</span>
        </div>
    `);
    setText("dt-expiring-count", `${list.length} item${list.length === 1 ? "" : "s"}`);
}

// which: "outstock" | "expiring" — mirrors filterMobMasterlist()'s pattern
// of filtering an in-memory array already fetched with the dashboard.
function filterDashList(which) {
    const inputId = which === "outstock" ? "dt-outstock-search" : "dt-expiring-search";
    const query = (document.getElementById(inputId).value || "").toLowerCase().trim();
    const source = which === "outstock" ? dashOutOfStockData : dashExpiringSoonData;
    const filtered = !query ? source : source.filter((p) =>
        (p.sku || "").toLowerCase().includes(query) || (p.name || "").toLowerCase().includes(query)
    );
    if (which === "outstock") renderDashOutOfStock(filtered, !!query);
    else renderDashExpiring(filtered, !!query);
}

// ── Fast Moving / Slow Moving / Recent Movements — segmented tab switcher ──
let dashFastMovingData = [];
let dashSlowMovingData = [];
let dashRecentMovementsData = [];

function switchDashMovementsTab(tab) {
    dashMovementsTab = tab;
    document.querySelectorAll(".dt-seg-tab").forEach((b) => b.classList.toggle("active", b.dataset.tab === tab));
    renderDashMovementsTab();
}

function renderDashMovementsTab() {
    const titleEl = document.getElementById("dt-movements-title");
    const badgeEl = document.getElementById("dt-movements-badge");
    if (dashMovementsTab === "fast") {
        if (titleEl) titleEl.textContent = "Fast Moving Items";
        if (badgeEl) badgeEl.textContent = "(Top 10)";
        renderDtTable("dt-movements-tbody", dashFastMovingData, 3, "No movement data yet", (p, i) => `
            <tr>
                <td><span class="dt-rank-badge">${i + 1}</span></td>
                <td>${escapeHtml(p.name)}</td>
                <td class="dt-tr">${p.total_qty}</td>
            </tr>
        `);
        setMovementsHeader([
            { label: "#", style: "width:36px;" },
            { label: "ITEM NAME" },
            { label: "QTY OUT (30D)", cls: "dt-tr" },
        ]);
    } else if (dashMovementsTab === "slow") {
        if (titleEl) titleEl.textContent = "Slow Moving Items";
        if (badgeEl) badgeEl.textContent = "(Top 10)";
        renderDtTable("dt-movements-tbody", dashSlowMovingData, 3, "No movement data yet", (p, i) => `
            <tr>
                <td><span class="dt-rank-badge">${i + 1}</span></td>
                <td>${escapeHtml(p.name)}</td>
                <td class="dt-tr">${p.total_qty}</td>
            </tr>
        `);
        setMovementsHeader([
            { label: "#", style: "width:36px;" },
            { label: "ITEM NAME" },
            { label: "QTY OUT (90D)", cls: "dt-tr" },
        ]);
    } else {
        if (titleEl) titleEl.textContent = "Recent Movements";
        if (badgeEl) badgeEl.textContent = "(Last 10)";
        renderDtTable("dt-movements-tbody", dashRecentMovementsData, 4, "No recent movements", (m) => {
            const isIn = m.direction === "IN";
            return `
                <tr>
                    <td>${escapeHtml(m.name)}</td>
                    <td style="color:var(--dt-text-muted); font-size:10px;">${escapeHtml(m.performed_at || "-")}</td>
                    <td class="dt-tc">${escapeHtml((m.movement_type || "").replace(/_/g, " "))}</td>
                    <td class="dt-tr" style="color:${isIn ? "var(--dt-success)" : "var(--dt-danger)"}; font-weight:700;">${isIn ? "+" : "-"}${m.qty}</td>
                </tr>
            `;
        });
        setMovementsHeader([
            { label: "ITEM NAME" },
            { label: "WHEN", cls: "dt-tc" },
            { label: "TYPE", cls: "dt-tc" },
            { label: "QTY", cls: "dt-tr" },
        ]);
    }
}

function setMovementsHeader(cols) {
    const theadRow = document.getElementById("dt-movements-thead");
    if (!theadRow) return;
    theadRow.innerHTML = cols.map((c) =>
        `<th${c.style ? ` style="${c.style}"` : ""}${c.cls ? ` class="${c.cls}"` : ""}>${escapeHtml(c.label)}</th>`
    ).join("");
}

function setText(id, value) {
    const el = document.getElementById(id);
    if (el) el.textContent = value == null ? "—" : value;
}

// Real "vs last month" trend for Total Stock In/Out — the only 2 of the 5
// KPI cards where a truthful month-over-month comparison is possible
// without new backend infrastructure: chart_in/chart_out are genuine
// monthly totals for the CURRENT year (Jan-index 0 .. Dec-index 11)
// already returned by /dashboard. Total Stock Item / Out of Stock /
// Remaining Stock are point-in-time snapshot counts with no history
// captured anywhere, so a "+X% vs last month" badge for those would have
// to be fabricated — deliberately not done here (see task #35: KPI cards
// must never show mock/fake numbers). In January there is no prior month
// inside this same Jan-Dec array (December belongs to the previous year's
// data, which this endpoint doesn't return), so trend is skipped that
// month and the static fallback text in the HTML is left as-is.
function computeMonthTrend(seriesArr) {
    const monthIdx = new Date().getMonth(); // 0 = Jan
    if (monthIdx === 0) return null;
    const current = seriesArr[monthIdx] || 0;
    const prev = seriesArr[monthIdx - 1] || 0;
    if (prev > 0) return Math.round(((current - prev) / prev) * 1000) / 10;
    return current > 0 ? 100 : 0;
}

function renderKpiTrend(id, pct) {
    if (pct == null) return; // leave the static fallback text untouched
    const el = document.getElementById(id);
    if (!el) return;
    const arrow = pct >= 0 ? "▲" : "▼";
    const sign = pct >= 0 ? "+" : "";
    el.textContent = `${arrow} ${sign}${pct}% vs last month`;
    el.style.color = pct >= 0 ? "var(--dt-success)" : "var(--dt-danger)";
}

// Shared table-body renderer for every dashboard panel — desktop's
// backend already returns these lists pre-sorted/pre-limited (fast_moving/
// slow_moving to top 10, expiring_soon to 30), so this just maps rows to
// markup and shows a friendly empty-state row otherwise.
function renderDtTable(tbodyId, list, colspan, emptyMsg, rowFn) {
    const tbody = document.getElementById(tbodyId);
    if (!tbody) return;
    const rows = list || [];
    if (rows.length === 0) {
        tbody.innerHTML = `<tr><td colspan="${colspan}" class="dt-empty">${escapeHtml(emptyMsg)}</td></tr>`;
        return;
    }
    tbody.innerHTML = rows.map(rowFn).join("");
}

// Synthesized from the same stats every other panel uses — the desktop
// app's exact alert-generation rule set lives in store_portal.js and
// wasn't ported field-for-field; this covers the same real conditions
// (out-of-stock count, items expiring soon, VIMS sync health) a pharmacy
// staff member actually needs surfaced.
function renderDashAlerts(data) {
    const list = document.getElementById("dash-alerts-list");
    if (!list) return;
    const alerts = [];

    if ((data.out_of_stock || 0) > 0) {
        alerts.push({ icon: "⚠️", pill: "red", title: "Out of Stock Alerts", desc: "Items need immediate attention", count: data.out_of_stock });
    }
    if ((data.expiring_soon || []).length > 0) {
        alerts.push({ icon: "⏳", pill: "orange", title: "Expiring Soon", desc: "Items expiring within 8 months", count: data.expiring_soon.length });
    }
    if (data.sync_online === false) {
        alerts.push({ icon: "🔄", pill: "yellow", title: "VIMS Sync Offline", desc: data.last_sync_label || "Never synced", count: null });
    }

    if (alerts.length === 0) {
        list.innerHTML = `<div class="dt-empty">No active alerts</div>`;
        return;
    }

    list.innerHTML = alerts.map((a) => `
        <div class="dt-alert-row">
            <div class="dt-alert-left">
                <span class="dt-alert-icon-pill ${a.pill}">${a.icon}</span>
                <div>
                    <div class="dt-alert-title">${escapeHtml(a.title)}</div>
                    <div class="dt-alert-desc">${escapeHtml(a.desc)}</div>
                </div>
            </div>
            ${a.count != null ? `<span class="dt-alert-count">${a.count}</span>` : ""}
        </div>
    `).join("");
}

function renderDashMiniStats(data) {
    setText("mini-total-products", data.total_items);
    setText("mini-total-categories", data.total_categories);
    setText("mini-total-suppliers", data.total_suppliers);
    setText("mini-stock-value", `RM ${Number(data.stock_value || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
    setText("mini-transactions", data.transactions_30d);
    const pctEl = document.getElementById("mini-transactions-pct");
    if (pctEl) {
        const pct = data.transactions_30d_pct_change;
        if (pct == null) {
            pctEl.textContent = "";
        } else {
            pctEl.textContent = `${pct >= 0 ? "↑" : "↓"} ${Math.abs(pct)}% vs last month`;
            pctEl.style.color = pct >= 0 ? "var(--dt-success)" : "var(--dt-danger)";
        }
    }
    if (data.last_ledger_update) {
        const daysAgo = data.last_ledger_days_ago;
        setText("mini-last-ledger", daysAgo === 0 ? "Today" : `${data.last_ledger_update} (${daysAgo}d ago)`);
    } else {
        setText("mini-last-ledger", "No data");
    }
    setText("mini-sync-status", data.sync_online ? "Online" : (data.last_sync_label || "Offline"));
}

// Mixed bar+line config — matches desktop's renderInventoryFlowChart()
// (store_portal.js) exactly: Net Flow as a line dataset drawn over Stock
// In / Stock Out bars, Net Flow computed client-side as in-minus-out per
// month (backend only sends the two raw series).
function renderMobChart(labels, dataIn, dataOut) {
    const ctx = document.getElementById("mob-chart-trends");
    if (!ctx) return;

    const netFlow = (dataIn || []).map((v, i) => (v || 0) - ((dataOut || [])[i] || 0));

    if (movementChart) movementChart.destroy();

    movementChart = new Chart(ctx, {
        data: {
            labels: labels.length ? labels : ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"],
            datasets: [
                { type: "line", label: "Net Flow", data: netFlow, borderColor: "#8b5cf6", borderWidth: 2.5, tension: 0.35, pointBackgroundColor: "#8b5cf6", pointRadius: 3, order: 1 },
                { type: "bar", label: "Stock In", data: dataIn, backgroundColor: "#10b981", borderRadius: 4, barPercentage: 0.5, categoryPercentage: 0.7, order: 2 },
                { type: "bar", label: "Stock Out", data: dataOut, backgroundColor: "#f97316", borderRadius: 4, barPercentage: 0.5, categoryPercentage: 0.7, order: 3 },
            ],
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: {
                legend: { display: false },
                tooltip: { backgroundColor: "#0f172a", padding: 10, cornerRadius: 8 },
            },
            scales: {
                x: { grid: { display: false }, ticks: { color: "#8b949e", font: { size: 9 } } },
                y: { beginAtZero: true, grid: { color: "#21262d" }, ticks: { color: "#8b949e", font: { size: 9 }, callback: (v) => Number(v).toLocaleString() } },
            },
        },
    });
}

// ── 10. Form Submit Handlers ──────────────────────────────────────────
// Receive cart (multi-item, one PO/reference shared across the whole
// receipt) — same pattern as the Transfer cart above. /receive already
// accepted a full `items` array in one call; this UI used to only ever
// send one line per submit.
let mobReceiveCart = []; // { sku, name, qty, batch, exp }

function addToMobReceiveCart() {
    const sku = document.getElementById("mob-rcv-sku").value;
    const qty = parseInt(document.getElementById("mob-rcv-qty").value, 10);
    const batch = document.getElementById("mob-rcv-batch").value.trim();
    const exp = document.getElementById("mob-rcv-exp").value;

    if (!sku || !qty || qty <= 0) return rAlert("Please select an item and enter a valid quantity.");
    if (!batch) return rAlert("Batch number is required.");
    if (mobReceiveCart.some((l) => l.sku === sku && l.batch === batch)) {
        return rAlert(`${sku} (batch ${batch}) is already in the cart — remove it first if you need to change it.`);
    }

    const product = masterlistData.find((p) => p.sku === sku);
    mobReceiveCart.push({ sku, name: (product && product.name) || sku, qty, batch, exp });

    document.getElementById("mob-rcv-sku").value = "";
    document.getElementById("mob-rcv-qty").value = "";
    document.getElementById("mob-rcv-batch").value = "";
    document.getElementById("mob-rcv-exp").value = "";
    renderMobReceiveCart();
}

function removeMobReceiveCartLine(idx) {
    mobReceiveCart.splice(idx, 1);
    renderMobReceiveCart();
}

function renderMobReceiveCart() {
    const wrap = document.getElementById("mob-rcv-cart-wrap");
    const listEl = document.getElementById("mob-rcv-cart-list");
    const submitBtn = document.getElementById("mob-rcv-submit-btn");

    submitBtn.disabled = mobReceiveCart.length === 0;
    submitBtn.innerHTML = `<i class="fa-solid fa-check"></i> Submit Stock Receive (${mobReceiveCart.length} item${mobReceiveCart.length === 1 ? "" : "s"})`;

    if (!mobReceiveCart.length) {
        wrap.style.display = "none";
        return;
    }
    wrap.style.display = "block";

    listEl.innerHTML = `<table class="mob-table"><tbody>${mobReceiveCart.map((l, idx) => `
        <tr>
            <td>${escapeHtml(l.sku)}<br><span style="font-size:10px; color:var(--text-muted);">${escapeHtml(l.name)} · Batch ${escapeHtml(l.batch)}${l.exp ? " · Exp " + escapeHtml(l.exp) : ""}</span></td>
            <td style="text-align:right; white-space:nowrap;">${l.qty} box</td>
            <td style="width:32px; text-align:center;"><i class="fa-solid fa-trash-can" style="color:var(--red-alert); cursor:pointer;" onclick="removeMobReceiveCartLine(${idx})"></i></td>
        </tr>
    `).join("")}</tbody></table>`;
}

async function submitMobReceiveCart() {
    if (!mobReceiveCart.length) return;
    const po = document.getElementById("mob-rcv-po").value.trim();
    const items = mobReceiveCart.map((l) => ({
        sku: l.sku, qty_received: l.qty, batch_no: l.batch, expiry_date: l.exp, po_ref: po,
    }));

    try {
        const { ok, data } = await apiFetch("/receive", {
            method: "POST",
            body: { branch_code: currentBranch, notes: "", items },
        });
        if (!ok || !data.success) throw new Error(data.message || "Failed to post receive.");

        const failed = (data.line_results || []).filter((r) => !r.success);
        if (failed.length) {
            rAlert(`⚠️ Receipt ${data.receipt_no} posted, but ${failed.length} line(s) failed:\n` +
                failed.map((f) => `${f.sku}: ${f.message}`).join("\n"));
        } else {
            rAlert(`✅ Stock receive posted (${data.receipt_no}) — ${data.total_items} item(s), ${data.total_qty} box(es) total.`);
        }
        mobReceiveCart = [];
        document.getElementById("mob-rcv-po").value = "";
        renderMobReceiveCart();
        await loadMobMasterlist();
        switchMobTab("masterlist");
    } catch (err) {
        rAlert("❌ Failed to submit receive: " + err.message);
    }
}

// ── Transfer cart (multi-item, one destination per cart) ─────────────
// Mirrors desktop's "Add Items to Transfer" cart: pick a destination once,
// add as many SKU+qty lines as needed, then queue them all in ONE
// /transfer call (the route always took a `lines` array — this UI used to
// just never send more than one at a time). Scoped to a single destination
// per cart rather than per-line like desktop, since /transfer's contract is
// { target_location_code, lines } — one destination for the whole request.
// Switching destination mid-cart clears it (confirmed first if non-empty)
// rather than silently reassigning already-added lines to the new branch.
let mobTransferCart = []; // { sku, name, qty }

async function onMobTransferDestChanged() {
    if (mobTransferCart.length && !await rConfirm("Changing the destination will clear your current transfer cart. Continue?")) {
        // Revert the select back to whatever destination the cart was built for.
        document.getElementById("mob-trf-dest").value = mobTransferCart._dest || document.getElementById("mob-trf-dest").value;
        return;
    }
    mobTransferCart = [];
    renderMobTransferCart();
}

function addToMobTransferCart() {
    const dest = document.getElementById("mob-trf-dest").value;
    const skuSel = document.getElementById("mob-trf-sku");
    const sku = skuSel.value;
    const qty = parseInt(document.getElementById("mob-trf-qty").value, 10);

    if (!sku || !qty || qty <= 0) return rAlert("Please select an item and enter a valid quantity.");
    if (mobTransferCart.some((l) => l.sku === sku)) return rAlert(`${sku} is already in the cart — remove it first if you need to change the qty.`);

    const product = masterlistData.find((p) => p.sku === sku);
    mobTransferCart.push({ sku, name: (product && product.name) || sku, qty });
    mobTransferCart._dest = dest;

    document.getElementById("mob-trf-sku").value = "";
    document.getElementById("mob-trf-qty").value = "";
    renderMobTransferCart();
}

function removeMobTransferCartLine(idx) {
    mobTransferCart.splice(idx, 1);
    renderMobTransferCart();
}

function renderMobTransferCart() {
    const wrap = document.getElementById("mob-trf-cart-wrap");
    const listEl = document.getElementById("mob-trf-cart-list");
    const submitBtn = document.getElementById("mob-trf-submit-btn");
    const destLabelEl = document.getElementById("mob-trf-cart-dest-label");

    submitBtn.disabled = mobTransferCart.length === 0;
    submitBtn.innerHTML = `<i class="fa-solid fa-paper-plane"></i> Queue Transfer (${mobTransferCart.length} item${mobTransferCart.length === 1 ? "" : "s"})`;

    if (!mobTransferCart.length) {
        wrap.style.display = "none";
        return;
    }
    wrap.style.display = "block";
    destLabelEl.textContent = mobTransferCart._dest || document.getElementById("mob-trf-dest").value;

    listEl.innerHTML = `<table class="mob-table"><tbody>${mobTransferCart.map((l, idx) => `
        <tr>
            <td>${escapeHtml(l.sku)}<br><span style="font-size:10px; color:var(--text-muted);">${escapeHtml(l.name)}</span></td>
            <td style="text-align:right; white-space:nowrap;">${l.qty} box</td>
            <td style="width:32px; text-align:center;"><i class="fa-solid fa-trash-can" style="color:var(--red-alert); cursor:pointer;" onclick="removeMobTransferCartLine(${idx})"></i></td>
        </tr>
    `).join("")}</tbody></table>`;
}

async function submitMobTransferCart() {
    if (!mobTransferCart.length) return;
    const dest = mobTransferCart._dest || document.getElementById("mob-trf-dest").value;
    const lines = mobTransferCart.map((l) => ({ sku: l.sku, qty: l.qty }));

    try {
        const { ok, data } = await apiFetch("/transfer", {
            method: "POST",
            body: { branch_code: currentBranch, target_location_code: dest, lines },
        });
        if (!ok || !data.success) throw new Error(data.message || "Failed to queue transfer.");

        // Queued, not moved — stock only actually moves once someone with
        // confirm authority reviews it in the Transfer Queue (header bell),
        // same as desktop. No point refreshing masterlist/bin card here,
        // since nothing on hand has changed yet.
        rAlert(`📥 ${lines.length} item(s) queued for transfer to ${dest} — review/confirm from the notification bell.`);
        mobTransferCart = [];
        renderMobTransferCart();
        await refreshNotifBadge();
        switchMobTab("dash");
    } catch (err) {
        rAlert("❌ Failed to submit transfer: " + err.message);
    }
}

// 22/12/2026 owner: no Verify button on any 2FA screen. The phone checks the code by itself
// as soon as the 6th digit is typed or pasted; a wrong code is cleared so the next one can be typed.
(function mobAuto6() {
    const PAIRS = [
        ["mob-totp-setup-form", "mob-totp-setup-code", "mob-totp-setup-submit", "mob-totp-setup-error"],
        ["mob-totp-verify-form", "mob-totp-verify-code", "mob-totp-verify-submit", "mob-totp-verify-error"],
    ];
    function wire() {
        PAIRS.forEach(([fId, cId, bId, eId]) => {
            const f = document.getElementById(fId), c = document.getElementById(cId), b = document.getElementById(bId);
            if (!f || !c || !b || c.dataset.auto6) return;
            c.dataset.auto6 = "1";
            b.style.display = "none";
            const hint = document.createElement("div");
            hint.className = "mob-auth-hint";
            hint.setAttribute("aria-live", "polite");
            hint.textContent = "The code is checked as soon as you type the 6th digit.";
            b.insertAdjacentElement("afterend", hint);
            c.addEventListener("input", () => {
                const v = c.value.replace(/\D/g, "").slice(0, 6);
                if (c.value !== v) c.value = v;
                if (v.length !== 6 || b.disabled) return;
                hint.textContent = "Verifying...";
                c.readOnly = true;
                if (f.requestSubmit) f.requestSubmit(); else f.dispatchEvent(new Event("submit", { cancelable: true }));
                const t = setInterval(() => {
                    if (b.disabled) return;
                    clearInterval(t);
                    c.readOnly = false;
                    hint.textContent = "The code is checked as soon as you type the 6th digit.";
                    const err = document.getElementById(eId);
                    if (err && err.style.display === "block") { c.value = ""; c.focus(); }
                }, 150);
            });
        });
    }
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", wire); else wire();
})();
