# QueuelessBharat 2.0 — Institutional Operational Runbook

**Scope:** Controlled pilot operation (e.g., 1 facility, 1 service, 1–2 counters).
Every section distinguishes **App Feature** (supported in QueuelessBharat today) from **Manual Procedure** (staff responsibility).

## 1. Daily Opening Workflow
- **App Feature:** Manager signs into `/partner`, confirms facility status (`active_partner`), checks `/partner/services` intake availability (`available`), and verifies counters in `/partner/counters`.
- **App Feature:** Manager issues/opens authorized waiting-room display link (`/display`) on lobby screen from `/partner/displays` (reopening link is required if the browser reloads).
- **Manual Procedure:** Post printed service QR poster (`Partner Services → QR Poster`) at lobby entrance; keep blank paper fallback sheet and numbered paper slips at the desk; confirm support contact is reachable.

## 2. Staff & Counter Assignments
- **App Feature:** Manager assigns active `OPERATOR` staff to counters via `/partner/staff` and `/partner/counters` (system enforces 1 active counter per operator).
- **Manual Procedure:** Confirm each operator can access `/partner/queue` with their own account only. Never share logins or display credentials across staff.

## 3. Walk-In Registration (No Smartphone)
- **App Feature:** Operator uses `/partner/walk-in` to issue a digital token (`user_uuid=None`) into the exact same FIFO queue as online citizens.
- **Manual Procedure:** Enter only a brief non-sensitive desk label (e.g., `"Walk-in Desk"` or first name/initial if needed for verbal call). Do **not** record phone numbers, Aadhaar, emails, or medical notes in walk-in labels.

## 4. Queue Operations
- **App Feature:** Use **Call next** (enforces FIFO `FOR UPDATE SKIP LOCKED`), **Start service**, and **Complete service** on `/partner/queue`.
- **Manual Procedure:** Announce token code aloud if audio is needed; verify visitor matches the called token before starting service.

## 5. Missed-Turn Handling
- **App Feature:** No automated no-show timer exists. Operator uses **Recall** (returns `CALLED → WAITING`) or explicitly confirms **No-show** after waiting the facility's advisory grace window (`advisory_no_show_minutes`).
- **Manual Procedure:** Call the token at least twice over the agreed grace period before confirming **No-show**. Record no-show reason if helpful.

## 6. Counter Interruption & Service Handoff
- **App Feature:** Manager uses **Handoff** (`POST /api/v1/queue/{session_id}/handoff`) to transfer a `CALLED` or `IN_SERVICE` token safely to another active counter in the same facility.
- **Manual Procedure:** Inform the visitor verbally to move to the new counter number and pause the interrupted counter (`paused` / `maintenance`) so no new calls land on it.

## 7. Service Suspension / Pause
- **App Feature:** Manager sets service availability to `paused` or `temporarily_unavailable` in `/partner/services`. New check-ins are blocked immediately while existing `WAITING`/`CALLED`/`IN_SERVICE` tokens can still be drained safely.
- **Manual Procedure:** Announce pause verbally and post signage at the counter desk explaining whether existing tokens will still be served.

## 8. Daily Closing Workflow
- **App Feature:** Set service intake to `paused` ~15–30 minutes before closing; finish/resolve remaining `CALLED`/`IN_SERVICE`/`WAITING` sessions; review daily summary & optional aggregate CSV export in `/partner/reports`; sign out on shared desk computers.
- **Manual Procedure:** If any visitor remains unserved at closing, inform them clearly when to return and keep zero unresolved paper slips.

## 9. Incident Reporting & Escalation
- **Trigger:** Outage >5 minutes, suspected unauthorized access, exposed display link, duplicate/stuck token, or privacy complaint.
- **Immediate App Actions:** For exposed display link, manager **immediately revokes** it in `/partner/displays`. For outage affecting digital queue, follow [`paper-fallback-and-reconciliation.md`](./paper-fallback-and-reconciliation.md).
- **Support Contacts & Responsibilities:**
  - **Facility Liaison (on-site):** **[OWNER TO FILL NAME / PHONE / HOURS]** — switches to paper fallback, communicates with visitors, notifies platform contact.
  - **Platform On-Call (technical):** **[OWNER TO FILL EMAIL / PHONE / HOURS]** — checks `/control/system-health`, server logs, revokes compromised accounts/sessions, coordinates recovery.
  - **Privacy / Security Escalation:** **[OWNER TO FILL VERIFIED CONTACT]** — handles suspected personal data exposure and legal/DPDP notification assessment.
