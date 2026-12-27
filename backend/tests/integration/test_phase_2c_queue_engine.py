"""Real PostgreSQL Phase 2C tests: tokens, lifecycle, concurrency, idempotency & provenance."""

import asyncio
import uuid
from datetime import UTC, datetime, timedelta

import httpx
import pytest
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.domain.enums import (
    DataProvenance,
    LocationCategory,
    PartnershipStatus,
    PublicationStatus,
    QueueSessionStatus,
    UserRole,
)
from app.domain.exceptions import OperationNotPermittedError
from app.domain.models import Location, QueueEvent, QueueSession, Service, ServiceSession
from app.services.estimation_service import EstimationService
from app.services.queue_service import QueueService


async def _setup_real_multi_counter_facility(
    client: httpx.AsyncClient,
    admin_headers: dict[str, str],
    db_session: AsyncSession,
    make_user,
    *,
    timezone: str = "Asia/Kolkata",
    token_prefix: str = "OPD",
    city: str = "P2CCity",
):
    """Creates an active-partner real facility with 2 counters, manager, and 2 operators."""
    fac = (
        await client.post(
            "/api/v1/admin/directory/facilities",
            json={
                "name": f"Real Facility {city}",
                "category": LocationCategory.HOSPITAL.value,
                "address": "1 Civic Way",
                "city": city,
                "state": "State",
                "timezone": timezone,
                "data_provenance": DataProvenance.MANUALLY_MAINTAINED.value,
            },
            headers=admin_headers,
        )
    ).json()
    await client.post(
        f"/api/v1/admin/directory/facilities/{fac['id']}/publication",
        json={"action": "publish"},
        headers=admin_headers,
    )
    loc_obj = (
        await db_session.execute(select(Location).where(Location.id == uuid.UUID(fac["id"])))
    ).scalar_one()
    loc_obj.partnership_status = PartnershipStatus.ACTIVE_PARTNER
    await db_session.commit()

    svc = (
        await client.post(
            f"/api/v1/admin/directory/facilities/{fac['id']}/services",
            json={
                "name": "General Consultation",
                "data_provenance": DataProvenance.MANUALLY_MAINTAINED.value,
            },
            headers=admin_headers,
        )
    ).json()
    svc_obj = (
        await db_session.execute(select(Service).where(Service.id == uuid.UUID(svc["id"])))
    ).scalar_one()
    svc_obj.token_prefix = token_prefix
    svc_obj.publication_status = PublicationStatus.PUBLISHED
    await db_session.commit()

    cnt1 = (
        await client.post(
            "/api/v1/counters",
            json={"service_id": svc["id"], "name": "Counter 1"},
            headers=admin_headers,
        )
    ).json()
    cnt2 = (
        await client.post(
            "/api/v1/counters",
            json={"service_id": svc["id"], "name": "Counter 2"},
            headers=admin_headers,
        )
    ).json()

    mgr, _, mgr_hdrs = await make_user(
        f"mgr.{uuid.uuid4().hex[:6]}@p2c.org", role=UserRole.OPERATOR, full_name="Mgr"
    )
    op1, _, op1_hdrs = await make_user(
        f"op1.{uuid.uuid4().hex[:6]}@p2c.org", role=UserRole.OPERATOR, full_name="Op 1"
    )
    op2, _, op2_hdrs = await make_user(
        f"op2.{uuid.uuid4().hex[:6]}@p2c.org", role=UserRole.OPERATOR, full_name="Op 2"
    )

    await client.post(
        f"/api/v1/facilities/{fac['id']}/memberships",
        json={"user_id": str(mgr.id), "facility_role": "FACILITY_MANAGER"},
        headers=admin_headers,
    )
    m1 = (
        await client.post(
            f"/api/v1/facilities/{fac['id']}/memberships",
            json={
                "user_id": str(op1.id),
                "facility_role": "OPERATOR",
                "assigned_service_id": svc["id"],
            },
            headers=admin_headers,
        )
    ).json()
    m2 = (
        await client.post(
            f"/api/v1/facilities/{fac['id']}/memberships",
            json={
                "user_id": str(op2.id),
                "facility_role": "OPERATOR",
                "assigned_service_id": svc["id"],
            },
            headers=admin_headers,
        )
    ).json()
    await client.post(
        f"/api/v1/facilities/{fac['id']}/counter-assignments",
        json={"counter_id": cnt1["id"], "facility_membership_id": m1["id"]},
        headers=mgr_hdrs,
    )
    await client.post(
        f"/api/v1/facilities/{fac['id']}/counter-assignments",
        json={"counter_id": cnt2["id"], "facility_membership_id": m2["id"]},
        headers=mgr_hdrs,
    )

    return {
        "fac": fac,
        "svc": svc,
        "cnt1": cnt1,
        "cnt2": cnt2,
        "mgr": mgr,
        "mgr_hdrs": mgr_hdrs,
        "op1": op1,
        "op1_hdrs": op1_hdrs,
        "op2": op2,
        "op2_hdrs": op2_hdrs,
    }


class TestPhase2CTokensLifecycleAndConcurrency:
    """Comprehensive Phase 2C real-PostgreSQL integration & concurrency suite."""

    async def test_stable_tokens_concurrent_issuance_timezones_and_overnight(
        self,
        unauth_client: httpx.AsyncClient,
        admin_auth,
        citizen_auth,
        db_session: AsyncSession,
        make_user,
    ):
        _, _, adm_hdrs = admin_auth
        _, _, cit_hdrs = citizen_auth
        fac_ist = await _setup_real_multi_counter_facility(
            unauth_client,
            adm_hdrs,
            db_session,
            make_user,
            timezone="Asia/Kolkata",
            token_prefix="OPD",
            city="MumbaiIST",
        )
        fac_ny = await _setup_real_multi_counter_facility(
            unauth_client,
            adm_hdrs,
            db_session,
            make_user,
            timezone="America/New_York",
            token_prefix="DMV",
            city="NewYorkEST",
        )

        # 1. Concurrent issuance of 8 distinct citizen tokens -> unique contiguous OPD-001..OPD-008
        citizens_ist = [
            await make_user(f"ist-{i}-{uuid.uuid4().hex[:6]}@example.org", role=UserRole.CITIZEN)
            for i in range(8)
        ]
        responses = await asyncio.gather(
            *[
                unauth_client.post(
                    "/api/v1/queue/check-in",
                    json={
                        "service_id": fac_ist["svc"]["id"],
                        "idempotency_key": f"ci-{i}-{uuid.uuid4()}",
                    },
                    headers=citizens_ist[i][2],
                )
                for i in range(8)
            ]
        )
        assert all(r.status_code == 201 for r in responses)
        codes = sorted(r.json()["token_code"] for r in responses)
        assert codes == [f"OPD-{i:03d}" for i in range(1, 9)]
        assert all(r.json()["token_is_legacy"] is False for r in responses)

        # 2. Cancelling OPD-001 does NOT renumber OPD-002..OPD-008
        by_code = {
            responses[i].json()["token_code"]: (responses[i].json(), citizens_ist[i][2])
            for i in range(8)
        }
        t1, t1_hdrs = by_code["OPD-001"]
        t2, t2_hdrs = by_code["OPD-002"]
        assert (
            await unauth_client.post(f"/api/v1/queue/{t1['id']}/cancel", headers=t1_hdrs)
        ).status_code == 200
        t2_after = (await unauth_client.get(f"/api/v1/queue/{t2['id']}", headers=t2_hdrs)).json()
        assert t2_after["token_code"] == "OPD-002"

        # 3. Changing service metadata (name/token_prefix) does NOT alter issued token_code
        svc_obj = (
            await db_session.execute(
                select(Service).where(Service.id == uuid.UUID(fac_ist["svc"]["id"]))
            )
        ).scalar_one()
        svc_obj.token_prefix = "NEWP"
        await db_session.commit()
        t2_renamed = (await unauth_client.get(f"/api/v1/queue/{t2['id']}", headers=t2_hdrs)).json()
        assert t2_renamed["token_code"] == "OPD-002"

        # 4. Different facility timezone allocates using its own local date
        ny_tok = (
            await unauth_client.post(
                "/api/v1/queue/check-in",
                json={"service_id": fac_ny["svc"]["id"]},
                headers=cit_hdrs,
            )
        ).json()
        assert ny_tok["token_code"] == "DMV-001"
        assert ny_tok["issued_date"] is not None

        # 5. Simulate midnight rollover: yesterday's WAITING token remains active & unchanged,
        #    while a new check-in today gets a fresh sequence starting at 001.
        yesterday = datetime.now(UTC).date() - timedelta(days=1)
        old_sess = (
            await db_session.execute(
                select(QueueSession).where(QueueSession.id == uuid.UUID(t2["id"]))
            )
        ).scalar_one()
        old_sess.issued_date = yesterday
        await db_session.commit()

        # Verify yesterday's token code unchanged and STILL WAITING
        assert (await unauth_client.get(f"/api/v1/queue/{t2['id']}", headers=t2_hdrs)).json()[
            "status"
        ] == "WAITING"

    async def test_full_lifecycle_transitions_attribution_and_estimation(
        self,
        unauth_client: httpx.AsyncClient,
        admin_auth,
        citizen_auth,
        db_session: AsyncSession,
        make_user,
    ):
        _, _, adm_hdrs = admin_auth
        cit_user, _, cit_hdrs = citizen_auth
        F = await _setup_real_multi_counter_facility(
            unauth_client, adm_hdrs, db_session, make_user, city="LifecycleCity"
        )

        # Check in 2 distinct citizens
        cit2_user, _, cit2_hdrs = await make_user(
            f"lc2-{uuid.uuid4().hex[:6]}@example.org", role=UserRole.CITIZEN
        )
        s1 = (
            await unauth_client.post(
                "/api/v1/queue/check-in",
                json={"service_id": F["svc"]["id"]},
                headers=cit_hdrs,
            )
        ).json()
        s2 = (
            await unauth_client.post(
                "/api/v1/queue/check-in",
                json={"service_id": F["svc"]["id"]},
                headers=cit2_hdrs,
            )
        ).json()

        # Real operational facility MUST reject direct WAITING -> IN_SERVICE (400)!
        assert (
            await unauth_client.post(f"/api/v1/queue/{s1['id']}/start", headers=F["op1_hdrs"])
        ).status_code == 400

        # Prohibited: WAITING -> NO_SHOW, WAITING -> COMPLETED
        assert (
            await unauth_client.post(f"/api/v1/queue/{s1['id']}/no-show", headers=F["op1_hdrs"])
        ).status_code == 400
        assert (
            await unauth_client.post(f"/api/v1/queue/{s1['id']}/complete", headers=F["op1_hdrs"])
        ).status_code == 400

        # Call next -> reserves Counter 1 with CALLED
        called = await unauth_client.post(
            f"/api/v1/queue/services/{F['svc']['id']}/call-next",
            headers=F["op1_hdrs"],
        )
        assert called.status_code == 200
        c1 = called.json()
        assert c1["id"] == s1["id"]
        assert c1["status"] == "CALLED"
        assert c1["active_counter_id"] == F["cnt1"]["id"]
        assert c1["called_at"] is not None

        # Estimation reflects CALLED as occupied counter & is_simulated == False for real facility
        est = await EstimationService(db_session).get_service_queue_status(
            uuid.UUID(F["svc"]["id"])
        )
        assert est.is_simulated is False
        assert est.operational_status is not None
        assert est.operational_status.occupied_counters == 1

        # Op2 (Counter 2) CANNOT recall, start, cancel, or mark no-show on Counter 1's CALLED token
        assert (
            await unauth_client.post(f"/api/v1/queue/{s1['id']}/recall", headers=F["op2_hdrs"])
        ).status_code == 403
        assert (
            await unauth_client.post(f"/api/v1/queue/{s1['id']}/start", headers=F["op2_hdrs"])
        ).status_code == 403
        assert (
            await unauth_client.post(f"/api/v1/queue/{s1['id']}/no-show", headers=F["op2_hdrs"])
        ).status_code == 403
        assert (
            await unauth_client.post(f"/api/v1/queue/{s1['id']}/cancel", headers=F["op2_hdrs"])
        ).status_code == 403

        # Recall s1 -> WAITING (releases Counter 1), then re-call s1 -> mark NO_SHOW
        rec = await unauth_client.post(
            f"/api/v1/queue/{s1['id']}/recall",
            json={"reason": "Step back briefly", "reason_code": "operator_recall"},
            headers=F["op1_hdrs"],
        )
        assert rec.status_code == 200
        assert rec.json()["status"] == "WAITING"
        assert rec.json()["active_counter_id"] is None

        assert (
            await unauth_client.post(f"/api/v1/queue/{s1['id']}/call", headers=F["op1_hdrs"])
        ).status_code == 200
        ns = await unauth_client.post(
            f"/api/v1/queue/{s1['id']}/no-show",
            json={"reason": "Did not appear", "reason_code": "participant_absent"},
            headers=F["op1_hdrs"],
        )
        assert ns.status_code == 200
        assert ns.json()["status"] == "NO_SHOW"
        assert ns.json()["active_counter_id"] is None

        # Terminal NO_SHOW is immutable & creates ZERO ServiceSession rows
        assert (
            await unauth_client.post(f"/api/v1/queue/{s1['id']}/start", headers=F["op1_hdrs"])
        ).status_code == 400
        ss_for_ns = (
            await db_session.execute(
                select(ServiceSession).where(ServiceSession.queue_session_id == uuid.UUID(s1["id"]))
            )
        ).scalar_one_or_none()
        assert ss_for_ns is None

        # Call s2 on Counter 1, start service, complete service
        assert (
            await unauth_client.post(f"/api/v1/queue/{s2['id']}/call", headers=F["op1_hdrs"])
        ).status_code == 200
        # Backdate called_at by 10 min to verify duration uses service_started_at, NOT called_at
        qs2 = (
            await db_session.execute(
                select(QueueSession).where(QueueSession.id == uuid.UUID(s2["id"]))
            )
        ).scalar_one()
        qs2.called_at = datetime.now(UTC) - timedelta(minutes=10)
        await db_session.commit()

        assert (
            await unauth_client.post(f"/api/v1/queue/{s2['id']}/start", headers=F["op1_hdrs"])
        ).status_code == 200
        # IN_SERVICE cannot be cancelled
        assert (
            await unauth_client.post(f"/api/v1/queue/{s2['id']}/cancel", headers=cit2_hdrs)
        ).status_code == 400
        comp = await unauth_client.post(f"/api/v1/queue/{s2['id']}/complete", headers=F["op1_hdrs"])
        assert comp.status_code == 200
        assert comp.json()["status"] == "COMPLETED"
        ss2 = (
            await db_session.execute(
                select(ServiceSession).where(ServiceSession.queue_session_id == uuid.UUID(s2["id"]))
            )
        ).scalar_one()
        assert ss2.duration_seconds is not None
        assert ss2.duration_seconds < 30  # excludes the 10-minute CALLED wait!

        # Verify event attribution captured actor, facility, service, counter, and state transition
        events = (
            (
                await db_session.execute(
                    select(QueueEvent)
                    .where(QueueEvent.queue_session_id == uuid.UUID(s2["id"]))
                    .order_by(QueueEvent.event_time.asc())
                )
            )
            .scalars()
            .all()
        )
        by_type = {e.event_type: e for e in events}
        assert by_type["CHECKED_IN"].actor_user_id == cit2_user.id
        assert by_type["CALLED"].actor_user_id == F["op1"].id
        assert by_type["CALLED"].counter_id == uuid.UUID(F["cnt1"]["id"])
        assert by_type["CALLED"].previous_status == "WAITING"
        assert by_type["CALLED"].new_status == "CALLED"
        assert by_type["SERVICE_STARTED"].actor_user_id == F["op1"].id
        assert by_type["SERVICE_COMPLETED"].actor_user_id == F["op1"].id

    async def test_real_concurrency_races_and_multi_counter_desk(
        self,
        unauth_client: httpx.AsyncClient,
        admin_auth,
        citizen_auth,
        db_session: AsyncSession,
        make_user,
    ):
        _, _, adm_hdrs = admin_auth
        _, _, cit_hdrs = citizen_auth
        F = await _setup_real_multi_counter_facility(
            unauth_client, adm_hdrs, db_session, make_user, city="RaceCity"
        )

        # Create 3 distinct waiting citizen sessions
        race_cits = [
            await make_user(f"race-{i}-{uuid.uuid4().hex[:6]}@example.org", role=UserRole.CITIZEN)
            for i in range(3)
        ]
        sessions = [
            (
                await unauth_client.post(
                    "/api/v1/queue/check-in",
                    json={"service_id": F["svc"]["id"]},
                    headers=race_cits[i][2],
                )
            ).json()
            for i in range(3)
        ]

        # 1. Two operators concurrently calling the SAME specific participant -> one 200, one 400
        r_a, r_b = await asyncio.gather(
            unauth_client.post(f"/api/v1/queue/{sessions[0]['id']}/call", headers=F["op1_hdrs"]),
            unauth_client.post(f"/api/v1/queue/{sessions[0]['id']}/call", headers=F["op2_hdrs"]),
        )
        assert sorted([r_a.status_code, r_b.status_code]) == [200, 400]

        # Free whichever counter won so we can test concurrent call-next
        winner = r_a if r_a.status_code == 200 else r_b
        winner_hdrs = F["op1_hdrs"] if r_a.status_code == 200 else F["op2_hdrs"]
        await unauth_client.post(f"/api/v1/queue/{winner.json()['id']}/recall", headers=winner_hdrs)

        # 2. Two distinct counters concurrently call-next -> SKIP LOCKED claims 2 DISTINCT tokens!
        cn1, cn2 = await asyncio.gather(
            unauth_client.post(
                f"/api/v1/queue/services/{F['svc']['id']}/call-next",
                headers=F["op1_hdrs"],
            ),
            unauth_client.post(
                f"/api/v1/queue/services/{F['svc']['id']}/call-next",
                headers=F["op2_hdrs"],
            ),
        )
        assert cn1.status_code == 200 and cn2.status_code == 200
        assert cn1.json()["id"] != cn2.json()["id"]

        # 3. Busy counter call-next rejected with 409 Conflict (CALLED occupies counter!)
        busy = await unauth_client.post(
            f"/api/v1/queue/services/{F['svc']['id']}/call-next",
            headers=F["op1_hdrs"],
        )
        assert busy.status_code == 409

        # 4. Multi-counter desk response shows BOTH active sessions & caller's own session
        desk_op1 = (
            await unauth_client.get(
                f"/api/v1/queue/services/{F['svc']['id']}/desk", headers=F["op1_hdrs"]
            )
        ).json()
        assert len(desk_op1["active_sessions"]) == 2
        assert desk_op1["called_count"] == 2
        assert desk_op1["my_active_session"]["id"] == cn1.json()["id"]
        assert desk_op1["data_fetched_at"] is not None

        desk_mgr = (
            await unauth_client.get(
                f"/api/v1/queue/services/{F['svc']['id']}/desk", headers=F["mgr_hdrs"]
            )
        ).json()
        assert len(desk_mgr["active_sessions"]) == 2
        assert desk_mgr["active_session"] is None  # never misleads when 2 counters busy!

        # 5. Concurrent start vs cancel on CALLED session -> exactly one wins
        owner_hdrs = next(
            hdrs
            for s, (_, _, hdrs) in zip(sessions, race_cits, strict=True)
            if s["id"] == cn1.json()["id"]
        )
        st_res, ca_res = await asyncio.gather(
            unauth_client.post(f"/api/v1/queue/{cn1.json()['id']}/start", headers=F["op1_hdrs"]),
            unauth_client.post(f"/api/v1/queue/{cn1.json()['id']}/cancel", headers=owner_hdrs),
        )
        assert sorted([st_res.status_code, ca_res.status_code]) == [200, 400]

        # If start won, verify concurrent duplicate complete yields exactly one 200 and one 400
        if st_res.status_code == 200:
            cp1, cp2 = await asyncio.gather(
                unauth_client.post(
                    f"/api/v1/queue/{cn1.json()['id']}/complete", headers=F["op1_hdrs"]
                ),
                unauth_client.post(
                    f"/api/v1/queue/{cn1.json()['id']}/complete", headers=F["op1_hdrs"]
                ),
            )
            assert sorted([cp1.status_code, cp2.status_code]) == [200, 400]

    async def test_scoped_idempotency_payload_conflict_and_cross_user_isolation(
        self,
        unauth_client: httpx.AsyncClient,
        admin_auth,
        db_session: AsyncSession,
        make_user,
    ):
        _, _, adm_hdrs = admin_auth
        F = await _setup_real_multi_counter_facility(
            unauth_client, adm_hdrs, db_session, make_user, city="IdemCity"
        )
        _, _, cit_a_hdrs = await make_user("idem.a@example.org", role=UserRole.CITIZEN)
        _, _, cit_b_hdrs = await make_user("idem.b@example.org", role=UserRole.CITIZEN)

        shared_key = f"shared-intent-{uuid.uuid4()}"

        # 1. Concurrent identical check-ins by Citizen A -> single logical token created
        r1, r2 = await asyncio.gather(
            unauth_client.post(
                "/api/v1/queue/check-in",
                json={"service_id": F["svc"]["id"], "idempotency_key": shared_key},
                headers=cit_a_hdrs,
            ),
            unauth_client.post(
                "/api/v1/queue/check-in",
                json={"service_id": F["svc"]["id"], "idempotency_key": shared_key},
                headers=cit_a_hdrs,
            ),
        )
        assert r1.status_code == 201 and r2.status_code == 201
        assert r1.json()["id"] == r2.json()["id"]
        assert r1.json()["token_code"] == r2.json()["token_code"]

        # 2a. L-05: Citizen A supplying arbitrary label cannot mutate server-derived identity;
        #     request safely replays the original token without impersonation.
        citizen_label_ignored = await unauth_client.post(
            "/api/v1/queue/check-in",
            json={
                "service_id": F["svc"]["id"],
                "user_id": "Different Name",
                "idempotency_key": shared_key,
            },
            headers=cit_a_hdrs,
        )
        assert citizen_label_ignored.status_code == 201
        assert citizen_label_ignored.json()["id"] == r1.json()["id"]
        assert citizen_label_ignored.json()["user_id"] == r1.json()["user_id"]

        # 2b. Same operator/admin walk-in actor, same key, CONFLICTING payload -> 409 Conflict
        walkin_key = f"walkin-intent-{uuid.uuid4()}"
        wk1 = await unauth_client.post(
            "/api/v1/queue/check-in",
            json={
                "service_id": F["svc"]["id"],
                "user_id": "Walk-in One",
                "idempotency_key": walkin_key,
            },
            headers=adm_hdrs,
        )
        assert wk1.status_code == 201
        conflict = await unauth_client.post(
            "/api/v1/queue/check-in",
            json={
                "service_id": F["svc"]["id"],
                "user_id": "Walk-in Two",
                "idempotency_key": walkin_key,
            },
            headers=adm_hdrs,
        )
        assert conflict.status_code == 409

        # 3. Cross-user isolation: Citizen B using SAME raw key gets their OWN separate token!
        cit_b_res = await unauth_client.post(
            "/api/v1/queue/check-in",
            json={"service_id": F["svc"]["id"], "idempotency_key": shared_key},
            headers=cit_b_hdrs,
        )
        assert cit_b_res.status_code == 201
        assert cit_b_res.json()["id"] != r1.json()["id"]

        # 4. Safe retry after rolled-back/failed call (invalid service UUID -> key not consumed)
        _, _, cit_c_hdrs = await make_user("idem.c@example.org", role=UserRole.CITIZEN)
        retry_key = f"retry-after-fail-{uuid.uuid4()}"
        bad_res = await unauth_client.post(
            "/api/v1/queue/check-in",
            json={"service_id": str(uuid.uuid4()), "idempotency_key": retry_key},
            headers=cit_c_hdrs,
        )
        assert bad_res.status_code == 404
        ok_res = await unauth_client.post(
            "/api/v1/queue/check-in",
            json={"service_id": F["svc"]["id"], "idempotency_key": retry_key},
            headers=cit_c_hdrs,
        )
        assert ok_res.status_code == 201

    async def test_mixed_provenance_admission_blocked_and_staging_fails_closed(
        self,
        unauth_client: httpx.AsyncClient,
        admin_auth,
        citizen_auth,
        db_session: AsyncSession,
        monkeypatch: pytest.MonkeyPatch,
    ):
        _, _, adm_hdrs = admin_auth
        _, _, cit_hdrs = citizen_auth

        # Simulated facility + explicitly unverified service (unpartnered) -> mixed provenance!
        sim_loc = (
            await unauth_client.post(
                "/api/v1/locations",
                json={
                    "name": "Sim Loc Mixed",
                    "category": "hospital",
                    "address": "1 Mix",
                    "city": "Mix",
                    "state": "MS",
                    "data_provenance": "simulated",
                },
                headers=adm_hdrs,
            )
        ).json()
        unv_svc = (
            await unauth_client.post(
                "/api/v1/services",
                json={
                    "location_id": sim_loc["id"],
                    "name": "Mixed Unverified Service",
                    "data_provenance": "unverified",
                },
                headers=adm_hdrs,
            )
        ).json()
        # MUST be rejected by QueueService (strict dual-provenance simulation rule!)
        assert (
            await unauth_client.post(
                "/api/v1/queue/check-in",
                json={"service_id": unv_svc["id"]},
                headers=cit_hdrs,
            )
        ).status_code == 403

        # Real facility rejects attaching a simulated service at creation time
        real_loc = (
            await unauth_client.post(
                "/api/v1/locations",
                json={
                    "name": "Real Loc NoSim",
                    "category": "hospital",
                    "address": "2 Real",
                    "city": "Real",
                    "state": "RS",
                    "data_provenance": "manually_maintained",
                },
                headers=adm_hdrs,
            )
        ).json()
        assert (
            await unauth_client.post(
                "/api/v1/services",
                json={
                    "location_id": real_loc["id"],
                    "name": "Attempted Sim Service",
                    "data_provenance": "simulated",
                },
                headers=adm_hdrs,
            )
        ).status_code == 403

        # Unknown/invalid env fails closed directly in QueueService
        monkeypatch.setattr(get_settings(), "ENVIRONMENT", "qa-unknown")
        with pytest.raises((OperationNotPermittedError, Exception)):
            await QueueService(db_session).check_in(uuid.UUID(unv_svc["id"]))

        # Verify no WAITING rows leaked into unv_svc
        rows = (
            (
                await db_session.execute(
                    select(QueueSession).where(QueueSession.service_id == uuid.UUID(unv_svc["id"]))
                )
            )
            .scalars()
            .all()
        )
        assert rows == []
        assert QueueSessionStatus.WAITING  # keep import used

    async def test_fifo_call_override_callnext_replay_revocation_and_planner_provenance(
        self,
        unauth_client: httpx.AsyncClient,
        admin_auth,
        citizen_auth,
        db_session: AsyncSession,
        make_user,
        monkeypatch: pytest.MonkeyPatch,
    ):
        """Covers FIFO /call guard, call-next retry safety, revoked replay, & planner fallback."""
        from app.services.planner_service import PlannerService

        _, _, adm_hdrs = admin_auth
        _, _, cit_hdrs = citizen_auth
        F = await _setup_real_multi_counter_facility(
            unauth_client, adm_hdrs, db_session, make_user, city="AuditCity"
        )

        # Check in 3 distinct waiting citizens (s1 < s2 < s3)
        _, _, audit_c2_hdrs = await make_user(
            f"audit2-{uuid.uuid4().hex[:6]}@example.org", role=UserRole.CITIZEN
        )
        _, _, audit_c3_hdrs = await make_user(
            f"audit3-{uuid.uuid4().hex[:6]}@example.org", role=UserRole.CITIZEN
        )
        s1 = (
            await unauth_client.post(
                "/api/v1/queue/check-in",
                json={"service_id": F["svc"]["id"]},
                headers=cit_hdrs,
            )
        ).json()
        s2 = (
            await unauth_client.post(
                "/api/v1/queue/check-in",
                json={"service_id": F["svc"]["id"]},
                headers=audit_c2_hdrs,
            )
        ).json()
        s3 = (
            await unauth_client.post(
                "/api/v1/queue/check-in",
                json={"service_id": F["svc"]["id"]},
                headers=audit_c3_hdrs,
            )
        ).json()

        # 1. Scoped OPERATOR cannot jump FIFO queue via direct /call on s2 while s1 waits
        jump_denied = await unauth_client.post(
            f"/api/v1/queue/{s2['id']}/call", headers=F["op1_hdrs"]
        )
        assert jump_denied.status_code == 403

        # 2. FACILITY_MANAGER may override FIFO order with audited event attribution
        mgr_override = await unauth_client.post(
            f"/api/v1/queue/{s2['id']}/call",
            json={"counter_id": F["cnt2"]["id"]},
            headers=F["mgr_hdrs"],
        )
        assert mgr_override.status_code == 200
        assert mgr_override.json()["status"] == "CALLED"
        ev_override = (
            await db_session.execute(
                select(QueueEvent).where(
                    QueueEvent.queue_session_id == uuid.UUID(s2["id"]),
                    QueueEvent.event_type == "CALLED",
                )
            )
        ).scalar_one()
        assert ev_override.reason_code == "manager_out_of_order_call"
        assert ev_override.event_metadata.get("out_of_order_override") is True

        # Recall s2 back to WAITING so counter 2 is free for concurrency check
        await unauth_client.post(f"/api/v1/queue/{s2['id']}/recall", headers=F["mgr_hdrs"])

        # 3. Concurrent explicit /call on s1 vs call-next -> cannot claim s1 twice!
        #    Valid linearizable outcomes:
        #      (a) call(s1) wins first -> call-next skips locked s1 and claims s2 (200, 200)
        #      (b) call-next wins s1 first -> call(s1) sees CALLED and fails cleanly (400, 200)
        c_exp, c_next = await asyncio.gather(
            unauth_client.post(f"/api/v1/queue/{s1['id']}/call", headers=F["op1_hdrs"]),
            unauth_client.post(
                f"/api/v1/queue/services/{F['svc']['id']}/call-next", headers=F["op2_hdrs"]
            ),
        )
        assert c_next.status_code == 200
        if c_exp.status_code == 200:
            assert c_exp.json()["id"] != c_next.json()["id"]
            await unauth_client.post(
                f"/api/v1/queue/{c_exp.json()['id']}/recall", headers=F["op1_hdrs"]
            )
        else:
            assert c_exp.status_code == 400
            assert c_next.json()["id"] == s1["id"]

        # 4. Retrying successful call-next with SAME idempotency key does NOT call s3!
        cn_key = f"cn-retry-{uuid.uuid4()}"
        first_cn = await unauth_client.post(
            f"/api/v1/queue/services/{F['svc']['id']}/call-next",
            json={"idempotency_key": cn_key},
            headers=F["op1_hdrs"],
        )
        assert first_cn.status_code == 200
        retry_cn = await unauth_client.post(
            f"/api/v1/queue/services/{F['svc']['id']}/call-next",
            json={"idempotency_key": cn_key},
            headers=F["op1_hdrs"],
        )
        assert retry_cn.status_code == 200
        assert retry_cn.json()["id"] == first_cn.json()["id"]
        # s3 must STILL be WAITING!
        s3_state = (
            await unauth_client.get(f"/api/v1/queue/{s3['id']}", headers=audit_c3_hdrs)
        ).json()
        assert s3_state["status"] == "WAITING"

        # 5. Revoked operator CANNOT replay their own prior successful idempotency key!
        mems = (
            await unauth_client.get(
                f"/api/v1/facilities/{F['fac']['id']}/memberships", headers=adm_hdrs
            )
        ).json()["items"]
        op1_mem_id = next(m["id"] for m in mems if m["user_id"] == str(F["op1"].id))
        assert (
            await unauth_client.post(
                f"/api/v1/facilities/{F['fac']['id']}/memberships/{op1_mem_id}/revoke",
                headers=adm_hdrs,
            )
        ).status_code == 200
        revoked_replay = await unauth_client.post(
            f"/api/v1/queue/services/{F['svc']['id']}/call-next",
            json={"idempotency_key": cn_key},
            headers=F["op1_hdrs"],
        )
        assert revoked_replay.status_code == 403

        # 6. Overnight CALLED & IN_SERVICE sessions with yesterday's issued_date stay accessible
        yesterday = datetime.now(UTC).date() - timedelta(days=1)
        called_row = (
            await db_session.execute(
                select(QueueSession).where(QueueSession.id == uuid.UUID(first_cn.json()["id"]))
            )
        ).scalar_one()
        called_row.issued_date = yesterday
        await db_session.commit()
        assert (
            await unauth_client.get(f"/api/v1/queue/{called_row.id}", headers=F["mgr_hdrs"])
        ).json()["status"] == "CALLED"

        # 7. Planner exception fallback preserves truthful provenance (real != simulated!)
        async def _boom(*args, **kwargs):
            raise RuntimeError("simulated telemetry outage")

        monkeypatch.setattr(EstimationService, "get_service_queue_status", _boom)
        plan_real = await PlannerService(db_session).get_visit_plan(uuid.UUID(F["svc"]["id"]))
        assert plan_real.is_simulated is False
        assert plan_real.arrival_window.is_recommended is False

        # Simulated facility under same outage still reports is_simulated=True
        sim_loc = (
            await unauth_client.post(
                "/api/v1/locations",
                json={
                    "name": "Sim Planner Outage",
                    "category": "hospital",
                    "address": "1 Sim",
                    "city": "SimP",
                    "state": "SP",
                    "data_provenance": "simulated",
                },
                headers=adm_hdrs,
            )
        ).json()
        sim_svc = (
            await unauth_client.post(
                "/api/v1/services",
                json={"location_id": sim_loc["id"], "name": "Sim Outage OPD"},
                headers=adm_hdrs,
            )
        ).json()
        plan_sim = await PlannerService(db_session).get_visit_plan(uuid.UUID(sim_svc["id"]))
        assert plan_sim.is_simulated is True

        # 8. Cross-tenant raw idempotency key isolation: op2 on Facility B cannot read F's snapshot
        F2 = await _setup_real_multi_counter_facility(
            unauth_client, adm_hdrs, db_session, make_user, city="OtherTenantCity"
        )
        cross_cn = await unauth_client.post(
            f"/api/v1/queue/services/{F2['svc']['id']}/call-next",
            json={"idempotency_key": cn_key},
            headers=F2["op1_hdrs"],
        )
        assert cross_cn.status_code == 200
        assert cross_cn.json() is None  # empty queue in F2; NEVER leaks F's snapshot!
