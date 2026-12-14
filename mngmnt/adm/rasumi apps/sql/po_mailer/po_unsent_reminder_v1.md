# po_unsent_reminder_v1 (applied 14/12/2026 via Supabase migrations: po_unsent_reminder_v1, po_unsent_reminder_v1_scope)
- table po_unsent_dismiss (PO marked "Not needed")
- _po_unsent(days): PO extracted in PO Mailer (logs action=extract) with no sent e-mail (po_mail_history / send log), not dismissed
- po_unsent_list() / po_unsent_dismiss_set(po, reason): Admin Console -> PO Auto Email -> Overview card (Super Admin)
- _po_unsent_remind(): cron po-unsent-remind '17 1-9 * * 1-6' (09:17-17:17 MYT): app notification kind po_unsent to the
  purchaser who extracted it (once per PO per day, last 21 days, age >= 2 h), + one admin_notifications item
  "PO not e-mailed (N)" (p2, purchasing) for the 08:00 Super Admin report; auto-resolved when nothing is pending.
- Super Admin copy of po_unsent hides after 24 h (app_notif_sa_expire).
Also 14/12/2026: FVKL PO signature changed from ADLISYAH KAMAL (left) to SYARIFAH FATIN ATHIRAH (po_signature_assets);
po_pic_sign pic_id 2 removed; Adli's image files moved to %LOCALAPPDATA%\RasumiApps\po_signatures_removed\FVKL.
