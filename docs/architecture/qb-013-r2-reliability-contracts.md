# QB-013-R2 — Functional Correctness, Data Integrity & Reliability Contracts

## 1. Facility Selection Semantics (`facilityParam.ts`)
Both Partner Portal (`PartnerContext.tsx`) and Control Center (`ControlReviewsPage.tsx`, `ControlServicesPage.tsx`) reuse `parseExplicitFacilityParam(search)`:
- **Absent `?facility=`:** preserves valid default selection (`items[0]` in Review Queue, or pre-QB-012B admin precedence in Partner Portal).
- **Explicit empty / whitespace / invalid-encoded / conflicting duplicate `?facility=`:** marked `malformed = true`; forms and actions are blocked with zero mutation requests.
- **Explicit valid `?facility=<id>`:** resolved strictly to that ID (including deep-links beyond page 1 via `GET /admin/directory/facilities/{id}`). Unknown (`404`), archived, scope-mismatched (real vs simulated), or forbidden (`403`) targets never substitute another facility.

## 2. Verification Review Integrity & Optimistic Concurrency
- `ControlReviewsPage.tsx` uses an explicit state model (`idle | resolving | resolved | invalid | unavailable | forbidden | error`).
- Unsaved edits (`dirtyRef`) survive same-record refreshes and language switches; switching facilities always clears previous form state and errors.
- `AdminVerificationReviewRequest.expected_updated_at` (optional, backward compatible) is checked inside `SELECT ... FOR UPDATE` in `DirectoryService.admin_review_facility`; mismatches fail with HTTP `409 Conflict` without overwriting or inserting audit logs.
- Review submission enforces in-flight deduplication (`savingRef`) and explicit identity/scope invariants prior to dispatch.
- HTTP `409` preserves the reviewer's draft and offers an explicit reload action.

## 3. Bounded Verification Queue Pagination
- `ControlReviewsPage.tsx` queries `limit: 20` with `offset`, search (`q`), and verification status filter (`status`).
- Changing search, filter, or scope resets `offset` to `0`; removing records past the last page clamps offset safely.
- Deep links to records beyond the first 100 resolve via direct `GET /admin/directory/facilities/{id}`.

## 4. Authentication Fallback Consistency
- `AuthModal.tsx` renders an inline email sign-in form directly on the Citizen tab using the existing `onSubmitStaffLogin` handler (no duplicated auth state machine), whether Google sign-in is available or unavailable.
- Provider-neutral token-desk copy (`Sign in to continue` / `आगे बढ़ने के लिए साइन इन करें`) replaces Google-only entry copy.
- Citizen sign-in preserves permitted public routes and selected service without automatically issuing a token.

## 5. Estimate Freshness & Truthfulness (`estimatePresentation.ts`)
- Single authoritative constant: `ESTIMATE_FRESHNESS_MAX_SECONDS = 1800` (backend `estimation_service.py` imported by `planner_service.py`; frontend `estimatePresentation.ts`).
- `IndiaDemoExplorer.tsx` classifies estimates as `fresh`, `stale_historical`, `simulated`, `simulated_stale`, `unverified_freshness`, or `unavailable`.
- Historical/stale, unverified, and simulated estimates never display the green live `"Estimate Available"` badge; an open page transitions automatically to `Historical estimate` once `freshness_seconds + elapsedSeconds > 1800`.
- Missing freshness timestamps suppress arrival window recommendations honestly in `SmartVisitPlanner.tsx`.

## 6. Localization Ownership
- Application-owned labels, errors, status badges, auth fallback messages, conflict recovery notices, and estimate classifications are localized in English and everyday Hindi.
- Official institution names, addresses, and external source URLs are preserved verbatim.

## 7. Issue-to-Test Traceability
| Issue | Test File |
|---|---|
| P0 wrong facility selection & zero mutations | `frontend/e2e/qb-013-r2-review-safety.spec.ts` (Test 1) |
| P0 review form isolation, EN/HI draft preservation & 409 recovery | `frontend/e2e/qb-013-r2-review-safety.spec.ts` (Test 2) |
| P0 backend optimistic concurrency (`409 Conflict`) | `backend/tests/test_qb013_r2_review_concurrency.py` |
| P1 bounded pagination (1,000 synthetic records, deep link #101) | `frontend/e2e/qb-013-r2-review-safety.spec.ts` (Test 3) |
| P1 citizen email fallback & route preservation | `frontend/e2e/qb-013-r2-auth-and-estimates.spec.ts` (Test 1) |
| P1 estimate freshness boundaries, null freshness & live expiry | `frontend/e2e/qb-013-r2-auth-and-estimates.spec.ts` (Test 2) |

## 8. Out-of-Scope Production Readiness Items
Deferred outside QB-013-R2: detailed operational monitoring/alerting, backup restoration drills, dedicated Stage B demo provisioning, QB-003 demo reset isolation, load/performance testing, full data retention enforcement, and institutional pilot validation.

## 9. Operational Safety Boundaries
All write-dependent verification runs exclusively against disposable CI/test databases or mocked API contracts; protected UAT (`qb-2d-uat-pg` / `queueless_uat` / `5435`), live backend (`8001`), and live frontend (`5173`) remain untouched.
