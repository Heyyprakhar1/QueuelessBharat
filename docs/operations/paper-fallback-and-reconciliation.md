# QueuelessBharat 2.0 — Paper-Based Fallback & Safe Reconciliation Procedure

> **Rule:** Never create duplicate digital sessions for visitors who already hold a digital token, never run unapproved bulk imports or automated replay, and minimize personal data on paper.

## 1. When to Activate Paper Fallback
Activate when:
- Citizens or operators see offline/unavailable banners for **more than 5 minutes**, OR
- The backend fails health checks (`/api/v1/health` returns `503` / unreachable), OR
- On-site internet/power prevents desk updates.

## 2. During Downtime (Manual Procedure)
1. **Serve existing digital tokens first** in ascending order of arrival/token number visible on the last valid screen/display snapshot (do **not** issue a paper token to someone who already holds an active digital token).
2. **For new walk-in arrivals**, issue pre-numbered paper slips using prefix **`P-`** (e.g., `P-001`, `P-002`) so paper slips can never be confused with digital tokens (`BN-001`).
3. Write **only**: paper slip number, arrival time, whether visitor already had a digital token (`Y/N`), outcome (`Served` / `Left` / `Unserved`), and optional non-PII note. **Do not** record phone numbers, emails, IDs, or personal reasons.

## 3. Safe Recovery & Reconciliation (When App Returns)
1. **Check `/partner/queue` and `/control/system-health` first** — confirm live connectivity is stable before resuming online intake.
2. Keep service intake **paused** during a short 5-minute reconciliation window.
3. For each visitor still waiting:
   - **Existing digital token (`BN-xxx`):** Resume directly inside the app in FIFO order. Do **not** recreate.
   - **Unserved paper slip (`P-xxx`):** Keep serving them in fair arrival order **manually from the desk** OR issue a single walk-in token if needed, marking `Reconciled` on the sheet. **Never** double-count a visitor already served during downtime.
   - **Already served on paper during downtime:** Leave as recorded on the paper sheet only. **Do not** retroactively enter fake timestamps into the digital queue or run bulk CSV imports (keeps operational reporting accurate and auditable).
4. Once paper backlog is cleared/ordered, set service availability back to `available`.
5. Store completed paper fallback sheets securely per the institution's approved retention policy, then shred/destroy when no longer required.

## 4. Sample Reconciliation Sheet *(Synthetic Illustrative Data Only)*

| Date | Slip / Token | Source | Arrival Time | Already Had Digital Token? | Outcome During Outage | Reconciled Action | Operator Initials |
|---|---|---|---|---|---|---|---|
| `2026-12-27` | `BN-014` | Digital | `10:42` | Yes | Still waiting | Resumed existing digital token `BN-014` | `OP1` |
| `2026-12-27` | `P-001` | Paper | `10:48` | No | Served at desk `10:55` | Recorded on paper only (no retroactive digital entry) | `OP1` |
| `2026-12-27` | `P-002` | Paper | `10:51` | No | Left before service | Marked left; no digital token created | `OP1` |
| `2026-12-27` | `P-003` | Paper | `10:56` | No | Still waiting at recovery | Served next in fair arrival order via 1 walk-in desk slot | `OP1` |

*All rows above are fictional examples for staff training only.*
