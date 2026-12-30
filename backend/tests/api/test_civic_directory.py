"""Comprehensive API & security tests for Sprint 1A Civic Directory & Data Provenance."""

import uuid

import httpx
import pytest
from pydantic import ValidationError
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import Settings, get_settings
from app.domain.enums import (
    DataProvenance,
    FacilityOwnership,
    LocationCategory,
    PartnershipStatus,
    PublicationStatus,
    UserRole,
    VerificationStatus,
)
from app.domain.models import Location, Service


class TestCivicDirectoryPublicAndAdmin:
    """Covers empty directory, city config, filtering, pagination, provenance, and RBAC."""

    async def test_empty_directory_returns_honest_empty_state(
        self, unauth_client: httpx.AsyncClient
    ):
        cities_resp = await unauth_client.get("/api/v1/directory/cities")
        assert cities_resp.status_code == 200
        assert cities_resp.json() == []

        fac_resp = await unauth_client.get("/api/v1/directory/facilities")
        assert fac_resp.status_code == 200
        payload = fac_resp.json()
        assert payload == {"items": [], "total": 0, "limit": 20, "offset": 0}

        detail_resp = await unauth_client.get("/api/v1/directory/facilities/nonexistent-slug")
        assert detail_resp.status_code == 404

    async def test_config_forbids_simulated_public_in_prod_and_staging(self):
        for env in ("production", "staging"):
            with pytest.raises(ValidationError, match="DIRECTORY_ALLOW_SIMULATED_PUBLIC"):
                Settings(
                    ENVIRONMENT=env,
                    DEBUG=False,
                    AUTH_SECRET_KEY="A" * 10 + "b1!c2@d3#e4$f5%g6^h7&i8*j9(k0)",
                    ALLOWED_ORIGINS=["https://app.example.org"],
                    RATE_LIMIT_BACKEND="valkey",
                    VALKEY_URL="valkey://valkey:6379/0",
                    DIRECTORY_ALLOW_SIMULATED_PUBLIC=True,
                )

    async def test_admin_only_directory_mutations_enforced(
        self, unauth_client: httpx.AsyncClient, citizen_auth, operator_auth, admin_auth
    ):
        payload = {
            "name": "Central Civic Clinic",
            "category": "hospital",
            "address": "10 Main Road",
            "city": "TestCity",
            "state": "TestState",
            "ownership_type": "government",
        }
        # Unauthenticated rejected
        assert (
            await unauth_client.post("/api/v1/admin/directory/facilities", json=payload)
        ).status_code == 401
        assert (await unauth_client.get("/api/v1/admin/directory/facilities")).status_code == 401

        # Citizen rejected
        _, _, cit_headers = citizen_auth
        assert (
            await unauth_client.post(
                "/api/v1/admin/directory/facilities", json=payload, headers=cit_headers
            )
        ).status_code == 403
        assert (
            await unauth_client.get("/api/v1/admin/directory/audit-logs", headers=cit_headers)
        ).status_code == 403

        # Operator rejected
        _, _, op_headers = operator_auth
        assert (
            await unauth_client.post(
                "/api/v1/admin/directory/facilities", json=payload, headers=op_headers
            )
        ).status_code == 403

        # Admin succeeds and defaults to safe unverified/unpartnered/draft state
        _, _, adm_headers = admin_auth
        resp = await unauth_client.post(
            "/api/v1/admin/directory/facilities", json=payload, headers=adm_headers
        )
        assert resp.status_code == 201
        body = resp.json()
        assert body["verification_status"] == VerificationStatus.UNVERIFIED
        assert body["partnership_status"] == PartnershipStatus.UNPARTNERED
        assert body["publication_status"] == PublicationStatus.DRAFT
        assert body["data_provenance"] == DataProvenance.UNVERIFIED
        assert body["ownership_type"] == FacilityOwnership.GOVERNMENT

    async def test_slug_uniqueness_validation_and_search_filtering(
        self, unauth_client: httpx.AsyncClient, admin_auth
    ):
        _, _, adm_headers = admin_auth

        # Invalid slug rejected
        bad_slug = await unauth_client.post(
            "/api/v1/admin/directory/facilities",
            json={
                "name": "Bad Slug Facility",
                "slug": "UPPER_invalid slug!",
                "category": "bank",
                "address": "1 Road",
                "city": "Alpha",
                "state": "StateOne",
            },
            headers=adm_headers,
        )
        assert bad_slug.status_code == 422

        # Duplicate explicit slug returns 409
        f1 = (
            await unauth_client.post(
                "/api/v1/admin/directory/facilities",
                json={
                    "name": "City Hospital",
                    "slug": "alpha-city-hospital",
                    "category": "hospital",
                    "address": "100 Health Ave",
                    "city": "Alpha",
                    "state": "StateOne",
                    "ownership_type": "government",
                    "data_provenance": "manually_maintained",
                },
                headers=adm_headers,
            )
        ).json()
        dup = await unauth_client.post(
            "/api/v1/admin/directory/facilities",
            json={
                "name": "City Hospital Duplicate",
                "slug": "alpha-city-hospital",
                "category": "hospital",
                "address": "101 Health Ave",
                "city": "Alpha",
                "state": "StateOne",
            },
            headers=adm_headers,
        )
        assert dup.status_code == 409

        # Auto-slug handles collision cleanly
        f2 = (
            await unauth_client.post(
                "/api/v1/admin/directory/facilities",
                json={
                    "name": "City Hospital",
                    "category": "diagnostic_centre",
                    "address": "200 Private Plaza",
                    "city": "Alpha",
                    "state": "StateOne",
                    "ownership_type": "private",
                    "data_provenance": "manually_maintained",
                },
                headers=adm_headers,
            )
        ).json()
        assert f2["slug"] != f1["slug"]
        assert f2["slug"].startswith("alpha-city-hospital-")

        f3 = (
            await unauth_client.post(
                "/api/v1/admin/directory/facilities",
                json={
                    "name": "Beta Civic Desk",
                    "category": "public_service_centre",
                    "address": "50 Center Way",
                    "city": "Beta",
                    "state": "StateTwo",
                    "ownership_type": "unknown",
                    "data_provenance": "verified_source",
                },
                headers=adm_headers,
            )
        ).json()

        # Draft facilities are NOT publicly visible
        assert (
            await unauth_client.get(f"/api/v1/directory/facilities/{f1['slug']}")
        ).status_code == 404

        # Publish all three
        for fac in (f1, f2, f3):
            pub = await unauth_client.post(
                f"/api/v1/admin/directory/facilities/{fac['id']}/publication",
                json={"publication_status": "published"},
                headers=adm_headers,
            )
            assert pub.status_code == 200

        # Add a published service and a draft service to f1
        s_pub = (
            await unauth_client.post(
                f"/api/v1/admin/directory/facilities/{f1['id']}/services",
                json={
                    "name": "Cardiology OPD",
                    "description": "Heart care desk",
                    "data_provenance": "manually_maintained",
                },
                headers=adm_headers,
            )
        ).json()
        await unauth_client.post(
            f"/api/v1/admin/directory/services/{s_pub['id']}/publication",
            json={"publication_status": "published"},
            headers=adm_headers,
        )
        # Draft service should stay hidden
        await unauth_client.post(
            f"/api/v1/admin/directory/facilities/{f1['id']}/services",
            json={"name": "Internal Draft Service", "data_provenance": "unverified"},
            headers=adm_headers,
        )

        # Public facility detail omits internal actor ID and counts only published services
        detail = (await unauth_client.get(f"/api/v1/directory/facilities/{f1['slug']}")).json()
        assert detail["services_count"] == 1
        assert "verified_by_user_id" not in detail
        assert detail["live_queue_enabled"] is False
        assert detail["is_verified_partner"] is False

        # Public services endpoint returns only published service
        svc_page = (
            await unauth_client.get(f"/api/v1/directory/facilities/{f1['slug']}/services")
        ).json()
        assert svc_page["total"] == 1
        assert svc_page["items"][0]["name"] == "Cardiology OPD"
        assert "verified_by_user_id" not in svc_page["items"][0]

        # Search by service name finds parent facility
        by_svc = (
            await unauth_client.get("/api/v1/directory/facilities", params={"q": "Cardiology"})
        ).json()
        assert by_svc["total"] == 1
        assert by_svc["items"][0]["id"] == f1["id"]

        # SQL LIKE wildcards are escaped (must not match everything)
        wildcard = (
            await unauth_client.get("/api/v1/directory/facilities", params={"q": "%%%"})
        ).json()
        assert wildcard["total"] == 0

        # Ownership & category filtering
        priv = (
            await unauth_client.get(
                "/api/v1/directory/facilities", params={"ownership_type": "private"}
            )
        ).json()
        assert priv["total"] == 1
        assert priv["items"][0]["id"] == f2["id"]

        # Pagination envelope & deterministic ordering
        p1 = (
            await unauth_client.get(
                "/api/v1/directory/facilities", params={"limit": 2, "offset": 0}
            )
        ).json()
        p2 = (
            await unauth_client.get(
                "/api/v1/directory/facilities", params={"limit": 2, "offset": 2}
            )
        ).json()
        assert p1["total"] == 3 and len(p1["items"]) == 2
        assert p2["total"] == 3 and len(p2["items"]) == 1
        assert p1["limit"] == 2 and p1["offset"] == 0
        assert p2["offset"] == 2
        assert {i["id"] for i in p1["items"]}.isdisjoint({i["id"] for i in p2["items"]})

        # Bounds rejected
        assert (
            await unauth_client.get("/api/v1/directory/facilities", params={"limit": 101})
        ).status_code == 422
        assert (
            await unauth_client.get("/api/v1/directory/facilities", params={"offset": -1})
        ).status_code == 422

    async def test_pilot_city_allowlist_restricts_public_discovery(
        self, unauth_client: httpx.AsyncClient, admin_auth, monkeypatch: pytest.MonkeyPatch
    ):
        _, _, adm_headers = admin_auth
        for city, name in (("PilotOne", "Office A"), ("OtherCity", "Office B")):
            fac = (
                await unauth_client.post(
                    "/api/v1/admin/directory/facilities",
                    json={
                        "name": name,
                        "category": "government_office",
                        "address": "1 Civic Way",
                        "city": city,
                        "state": "StateX",
                        "data_provenance": "manually_maintained",
                    },
                    headers=adm_headers,
                )
            ).json()
            await unauth_client.post(
                f"/api/v1/admin/directory/facilities/{fac['id']}/publication",
                json={"publication_status": "published"},
                headers=adm_headers,
            )

        settings = get_settings()
        monkeypatch.setattr(settings, "DIRECTORY_PUBLIC_CITIES", ["PilotOne"])

        cities = (await unauth_client.get("/api/v1/directory/cities")).json()
        assert [c["city"] for c in cities] == ["PilotOne"]

        facs = (await unauth_client.get("/api/v1/directory/facilities")).json()
        assert facs["total"] == 1
        assert facs["items"][0]["city"] == "PilotOne"

        # Disallowed city slug returns 404
        assert (
            await unauth_client.get("/api/v1/directory/facilities/othercity-office-b")
        ).status_code == 404

    async def test_verification_never_grants_partnership_and_audit_logged(
        self, unauth_client: httpx.AsyncClient, admin_auth
    ):
        admin_user, _, adm_headers = admin_auth
        fac = (
            await unauth_client.post(
                "/api/v1/admin/directory/facilities",
                json={
                    "name": "Verified Listing Only",
                    "category": "rto",
                    "address": "7 Transport Way",
                    "city": "Metro",
                    "state": "StateM",
                    "data_provenance": "verified_source",
                },
                headers=adm_headers,
            )
        ).json()

        # Cannot verify without source_title + source_url
        missing_src = await unauth_client.post(
            f"/api/v1/admin/directory/facilities/{fac['id']}/review",
            json={
                "verification_status": "verified",
                "expected_updated_at": fac["updated_at"],
            },
            headers=adm_headers,
        )
        assert missing_src.status_code == 400

        # Cannot shortcut partnership_status via PATCH
        patch_resp = await unauth_client.patch(
            f"/api/v1/admin/directory/facilities/{fac['id']}",
            json={"name": "Verified Listing Only Updated", "partnership_status": "active_partner"},
            headers=adm_headers,
        )
        assert patch_resp.status_code == 200
        assert patch_resp.json()["partnership_status"] == PartnershipStatus.UNPARTNERED

        # Valid verification review sets timestamp and actor internally, NEVER grants partnership
        rev = await unauth_client.post(
            f"/api/v1/admin/directory/facilities/{fac['id']}/review",
            json={
                "verification_status": "verified",
                "source_title": "Official Portal",
                "source_url": "https://example.org/official-listing",
                "note": "Checked official directory.",
                "expected_updated_at": patch_resp.json()["updated_at"],
            },
            headers=adm_headers,
        )
        assert rev.status_code == 200
        rev_data = rev.json()
        assert rev_data["verification_status"] == VerificationStatus.VERIFIED
        assert rev_data["partnership_status"] == PartnershipStatus.UNPARTNERED
        assert rev_data["last_verified_at"] is not None
        assert rev_data["verified_by_user_id"] == str(admin_user.id)

        # Archival is non-destructive and removes from public discovery
        await unauth_client.post(
            f"/api/v1/admin/directory/facilities/{fac['id']}/publication",
            json={"publication_status": "published"},
            headers=adm_headers,
        )
        assert (
            await unauth_client.get(f"/api/v1/directory/facilities/{fac['slug']}")
        ).status_code == 200

        arch = await unauth_client.post(
            f"/api/v1/admin/directory/facilities/{fac['id']}/publication",
            json={"publication_status": "archived", "note": "Closed permanently"},
            headers=adm_headers,
        )
        assert arch.status_code == 200
        assert arch.json()["is_archived"] is True
        assert arch.json()["publication_status"] == PublicationStatus.ARCHIVED
        assert arch.json()["status"] == "inactive"
        assert (
            await unauth_client.get(f"/api/v1/directory/facilities/{fac['slug']}")
        ).status_code == 404

        # Audit logs recorded every mutation
        audits = (
            await unauth_client.get(
                "/api/v1/admin/directory/audit-logs",
                params={"entity_type": "facility", "entity_id": fac["id"]},
                headers=adm_headers,
            )
        ).json()
        actions = {row["action"] for row in audits["items"]}
        assert {
            "facility.created",
            "facility.updated",
            "facility.reviewed",
            "facility.published",
            "facility.archived",
        }.issubset(actions)

    async def test_simulated_isolation_and_prod_gates(
        self,
        unauth_client: httpx.AsyncClient,
        admin_auth,
        citizen_auth,
        monkeypatch: pytest.MonkeyPatch,
    ):
        _, _, adm_headers = admin_auth
        _, _, cit_headers = citizen_auth

        sim_fac = (
            await unauth_client.post(
                "/api/v1/admin/directory/facilities",
                json={
                    "name": "Demo Simulated Hospital",
                    "category": "hospital",
                    "address": "1 Demo Way",
                    "city": "DemoCity",
                    "state": "DemoState",
                    "data_provenance": "simulated",
                },
                headers=adm_headers,
            )
        ).json()

        # Cannot verify a simulated facility
        assert (
            await unauth_client.post(
                f"/api/v1/admin/directory/facilities/{sim_fac['id']}/review",
                json={
                    "verification_status": "verified",
                    "source_title": "Fake Source",
                    "source_url": "https://example.org",
                    "expected_updated_at": sim_fac["updated_at"],
                },
                headers=adm_headers,
            )
        ).status_code == 400

        # Publish in test env: still excluded from public directory unless include_simulated=true
        await unauth_client.post(
            f"/api/v1/admin/directory/facilities/{sim_fac['id']}/publication",
            json={"publication_status": "published"},
            headers=adm_headers,
        )
        default_list = (await unauth_client.get("/api/v1/directory/facilities")).json()
        assert default_list["total"] == 0

        sim_list = (
            await unauth_client.get(
                "/api/v1/directory/facilities", params={"include_simulated": True}
            )
        ).json()
        assert sim_list["total"] == 1
        assert sim_list["items"][0]["is_simulated"] is True
        assert sim_list["items"][0]["live_queue_enabled"] is False

        # Create a real unpartnered facility + service -> check-in MUST be rejected (403)
        real_fac = (
            await unauth_client.post(
                "/api/v1/admin/directory/facilities",
                json={
                    "name": "Real Unpartnered Office",
                    "category": "government_office",
                    "address": "2 Real Ave",
                    "city": "RealCity",
                    "state": "RealState",
                    "data_provenance": "manually_maintained",
                },
                headers=adm_headers,
            )
        ).json()
        real_svc = (
            await unauth_client.post(
                f"/api/v1/admin/directory/facilities/{real_fac['id']}/services",
                json={"name": "Tax Desk", "data_provenance": "manually_maintained"},
                headers=adm_headers,
            )
        ).json()

        checkin_unpartnered = await unauth_client.post(
            "/api/v1/queue/check-in",
            json={"service_id": real_svc["id"], "idempotency_key": f"k-{uuid.uuid4()}"},
            headers=cit_headers,
        )
        assert checkin_unpartnered.status_code == 403

        # Simulate production environment:
        # 1. include_simulated=true rejected (403)
        # 2. legacy /api/v1/locations excludes simulated rows
        # 3. legacy POST /api/v1/locations forbids creating simulated rows
        # 4. simulated queue check-in blocked unconditionally in production
        sim_svc = (
            await unauth_client.post(
                f"/api/v1/admin/directory/facilities/{sim_fac['id']}/services",
                json={"name": "Demo OPD", "data_provenance": "simulated"},
                headers=adm_headers,
            )
        ).json()

        settings = get_settings()
        monkeypatch.setattr(settings, "ENVIRONMENT", "production")

        assert (
            await unauth_client.get(
                "/api/v1/directory/facilities", params={"include_simulated": True}
            )
        ).status_code == 403

        legacy_locs = (await unauth_client.get("/api/v1/locations")).json()
        assert legacy_locs == []

        legacy_create_sim = await unauth_client.post(
            "/api/v1/locations",
            json={
                "name": "Smuggled Sim",
                "category": "hospital",
                "address": "1 Way",
                "city": "CityX",
                "state": "StateX",
                "data_provenance": "simulated",
            },
            headers=adm_headers,
        )
        assert legacy_create_sim.status_code == 403

        checkin_sim_prod = await unauth_client.post(
            "/api/v1/queue/check-in",
            json={"service_id": sim_svc["id"], "idempotency_key": f"k-{uuid.uuid4()}"},
            headers=cit_headers,
        )
        # Hidden simulated resource returns 404 (no existence leak) or 403 in production
        assert checkin_sim_prod.status_code in (403, 404)

        # Direct-ID access across ALL public, legacy, and operational endpoints must be blocked
        assert (await unauth_client.get(f"/api/v1/locations/{sim_fac['id']}")).status_code == 404
        assert (await unauth_client.get(f"/api/v1/services/{sim_svc['id']}")).status_code == 404
        assert (
            await unauth_client.get(f"/api/v1/services/{sim_svc['id']}/queue-status")
        ).status_code == 404
        assert (
            await unauth_client.get(f"/api/v1/services/{sim_svc['id']}/visit-plan")
        ).status_code == 404
        assert (
            await unauth_client.post(
                f"/api/v1/services/{sim_svc['id']}/observations",
                json={"people_ahead": 1, "active_counters": 1, "source": "USER_REPORTED"},
            )
        ).status_code == 401
        assert (
            await unauth_client.post(
                f"/api/v1/services/{sim_svc['id']}/observations",
                json={"people_ahead": 1, "active_counters": 1, "source": "USER_REPORTED"},
                headers=cit_headers,
            )
        ).status_code == 404
        assert (
            await unauth_client.get("/api/v1/counters", params={"service_id": sim_svc["id"]})
        ).json() == []
        assert (
            await unauth_client.get(
                f"/api/v1/queue/services/{sim_svc['id']}/waiting", headers=adm_headers
            )
        ).status_code == 404
        assert (
            await unauth_client.get(
                f"/api/v1/queue/services/{sim_svc['id']}/desk", headers=adm_headers
            )
        ).status_code == 404

    async def test_legacy_unpartnered_location_cannot_bypass_checkin_gate(
        self, unauth_client: httpx.AsyncClient, admin_auth, citizen_auth, db_session: AsyncSession
    ):
        _, _, adm_headers = admin_auth
        _, _, cit_headers = citizen_auth

        # Created via legacy POST /api/v1/locations (defaults to unverified + unpartnered)
        loc = (
            await unauth_client.post(
                "/api/v1/locations",
                json={
                    "name": "Legacy Unpartnered Clinic",
                    "category": LocationCategory.HOSPITAL.value,
                    "address": "9 Legacy St",
                    "city": "LegacyCity",
                    "state": "LegacyState",
                },
                headers=adm_headers,
            )
        ).json()
        svc = (
            await unauth_client.post(
                "/api/v1/services",
                json={"location_id": loc["id"], "name": "Legacy OPD"},
                headers=adm_headers,
            )
        ).json()
        assert loc["data_provenance"] == DataProvenance.UNVERIFIED
        assert loc["partnership_status"] == PartnershipStatus.UNPARTNERED

        resp = await unauth_client.post(
            "/api/v1/queue/check-in",
            json={"service_id": svc["id"], "idempotency_key": f"legacy-{uuid.uuid4()}"},
            headers=cit_headers,
        )
        assert resp.status_code == 403

        # Confirm DB rows match safe defaults
        db_loc = (
            await db_session.execute(select(Location).where(Location.id == uuid.UUID(loc["id"])))
        ).scalar_one()
        assert db_loc.partnership_status == PartnershipStatus.UNPARTNERED
        assert db_loc.slug.startswith("legacycity-legacy-unpartnered-clinic")
        db_svc = (
            await db_session.execute(select(Service).where(Service.id == uuid.UUID(svc["id"])))
        ).scalar_one()
        assert db_svc.publication_status == PublicationStatus.DRAFT

    async def test_legacy_operator_and_citizen_roles_preserved(
        self, unauth_client: httpx.AsyncClient, operator_auth, admin_auth
    ):
        op_user, _, op_headers = operator_auth
        assert op_user.role == UserRole.OPERATOR
        # Unrelated admin directory list remains forbidden for operator
        assert (
            await unauth_client.get("/api/v1/admin/directory/facilities", headers=op_headers)
        ).status_code == 403
        # Public directory remains readable for operator
        assert (
            await unauth_client.get("/api/v1/directory/facilities", headers=op_headers)
        ).status_code == 200
        # Admin can read
        _, _, adm_headers = admin_auth
        assert (
            await unauth_client.get("/api/v1/admin/directory/facilities", headers=adm_headers)
        ).status_code == 200

    async def test_live_queue_enabled_matches_backend_eligibility_and_staging_isolation(
        self,
        unauth_client: httpx.AsyncClient,
        admin_auth,
        citizen_auth,
        db_session: AsyncSession,
        monkeypatch: pytest.MonkeyPatch,
    ):
        """Verifies live_queue_enabled flag matches QueueService.check_in across state combos."""
        _, _, adm_headers = admin_auth
        _, _, cit_headers = citizen_auth

        # Create published facility + published service (unpartnered)
        fac = (
            await unauth_client.post(
                "/api/v1/admin/directory/facilities",
                json={
                    "name": "Eligibility Test Centre",
                    "category": "public_service_centre",
                    "address": "10 Main St",
                    "city": "AllowedCity",
                    "state": "StateA",
                    "data_provenance": "manually_maintained",
                },
                headers=adm_headers,
            )
        ).json()
        await unauth_client.post(
            f"/api/v1/admin/directory/facilities/{fac['id']}/publication",
            json={"publication_status": "published"},
            headers=adm_headers,
        )
        svc = (
            await unauth_client.post(
                f"/api/v1/admin/directory/facilities/{fac['id']}/services",
                json={
                    "name": "Eligibility Desk",
                    "availability_status": "available",
                    "data_provenance": "manually_maintained",
                },
                headers=adm_headers,
            )
        ).json()
        await unauth_client.post(
            f"/api/v1/admin/directory/services/{svc['id']}/publication",
            json={"publication_status": "published"},
            headers=adm_headers,
        )

        # Promote facility directly in DB strictly to verify active_partner consistency rule
        db_loc = (
            await db_session.execute(select(Location).where(Location.id == uuid.UUID(fac["id"])))
        ).scalar_one()
        db_loc.partnership_status = PartnershipStatus.ACTIVE_PARTNER
        await db_session.commit()

        settings = get_settings()
        monkeypatch.setattr(settings, "ENVIRONMENT", "staging")
        monkeypatch.setattr(settings, "DIRECTORY_PUBLIC_CITIES", ["AllowedCity"])

        # 1. Active partner + published + available + allowed city => live_queue_enabled True
        detail = (await unauth_client.get(f"/api/v1/directory/facilities/{fac['slug']}")).json()
        assert detail["live_queue_enabled"] is True
        svcs_pub = (
            await unauth_client.get(f"/api/v1/directory/facilities/{fac['slug']}/services")
        ).json()
        assert svcs_pub["items"][0]["live_queue_enabled"] is True
        ok_checkin = await unauth_client.post(
            "/api/v1/queue/check-in",
            json={"service_id": svc["id"], "idempotency_key": f"ok-{uuid.uuid4()}"},
            headers=cit_headers,
        )
        assert ok_checkin.status_code == 201

        # 2. Child service temporarily_unavailable => live_queue_enabled False & check-in 403
        await unauth_client.patch(
            f"/api/v1/admin/directory/services/{svc['id']}",
            json={"availability_status": "temporarily_unavailable"},
            headers=adm_headers,
        )
        svcs_unavail = (
            await unauth_client.get(f"/api/v1/directory/facilities/{fac['slug']}/services")
        ).json()
        assert svcs_unavail["items"][0]["live_queue_enabled"] is False
        assert (
            await unauth_client.post(
                "/api/v1/queue/check-in",
                json={"service_id": svc["id"], "idempotency_key": f"unavail-{uuid.uuid4()}"},
                headers=cit_headers,
            )
        ).status_code == 403

        # 3. Restore availability, make parent inactive => False & check-in 400/403
        await unauth_client.patch(
            f"/api/v1/admin/directory/services/{svc['id']}",
            json={"availability_status": "available"},
            headers=adm_headers,
        )
        await unauth_client.patch(
            f"/api/v1/admin/directory/facilities/{fac['id']}",
            json={"status": "inactive"},
            headers=adm_headers,
        )
        detail_inactive = (
            await unauth_client.get(f"/api/v1/directory/facilities/{fac['slug']}")
        ).json()
        assert detail_inactive["live_queue_enabled"] is False
        svcs_inactive = (
            await unauth_client.get(f"/api/v1/directory/facilities/{fac['slug']}/services")
        ).json()
        assert svcs_inactive["items"][0]["live_queue_enabled"] is False
        assert (
            await unauth_client.post(
                "/api/v1/queue/check-in",
                json={"service_id": svc["id"], "idempotency_key": f"inact-{uuid.uuid4()}"},
                headers=cit_headers,
            )
        ).status_code in (400, 403)

        # 4. Pilot-city restriction blocks direct UUID access in staging
        await unauth_client.patch(
            f"/api/v1/admin/directory/facilities/{fac['id']}",
            json={"status": "active"},
            headers=adm_headers,
        )
        monkeypatch.setattr(settings, "DIRECTORY_PUBLIC_CITIES", ["DifferentPilotCity"])
        assert (
            await unauth_client.get(f"/api/v1/services/{svc['id']}/queue-status")
        ).status_code == 404
        assert (
            await unauth_client.get(f"/api/v1/services/{svc['id']}/visit-plan")
        ).status_code == 404
        assert (
            await unauth_client.post(
                "/api/v1/queue/check-in",
                json={"service_id": svc["id"], "idempotency_key": f"city-{uuid.uuid4()}"},
                headers=cit_headers,
            )
        ).status_code == 404


class TestAdminDirectorySummaryAndServices:
    """Tests for Sprint 1C.2 admin summary KPIs and facility service listings."""

    async def test_new_admin_endpoints_enforce_admin_rbac(
        self, unauth_client: httpx.AsyncClient, citizen_auth, operator_auth, admin_auth
    ):
        _, _, cit_headers = citizen_auth
        _, _, op_headers = operator_auth
        _, _, adm_headers = admin_auth
        sample_id = uuid.uuid4()

        for path in (
            "/api/v1/admin/directory/summary",
            f"/api/v1/admin/directory/facilities/{sample_id}/services",
        ):
            assert (await unauth_client.get(path)).status_code == 401
            assert (await unauth_client.get(path, headers=cit_headers)).status_code == 403
            assert (await unauth_client.get(path, headers=op_headers)).status_code == 403

        # Admin gets 200 on summary and 404 on nonexistent facility services
        sum_resp = await unauth_client.get("/api/v1/admin/directory/summary", headers=adm_headers)
        assert sum_resp.status_code == 200
        assert (
            await unauth_client.get(
                f"/api/v1/admin/directory/facilities/{sample_id}/services",
                headers=adm_headers,
            )
        ).status_code == 404
        assert (
            await unauth_client.get(
                "/api/v1/admin/directory/facilities/not-a-uuid/services",
                headers=adm_headers,
            )
        ).status_code == 422

    async def test_summary_exact_counts_empty_and_isolation(
        self,
        unauth_client: httpx.AsyncClient,
        db_session: AsyncSession,
        admin_auth,
        monkeypatch: pytest.MonkeyPatch,
    ):
        _, _, adm_headers = admin_auth
        settings = get_settings()
        monkeypatch.setattr(settings, "DIRECTORY_PUBLIC_CITIES", ["AllowedCity"])

        # Empty baseline
        empty = (
            await unauth_client.get("/api/v1/admin/directory/summary", headers=adm_headers)
        ).json()
        assert empty["total_facilities"] == 0
        assert empty["published_facilities"] == 0
        assert empty["publicly_visible_facilities"] == 0
        assert empty["draft_facilities"] == 0
        assert empty["archived_facilities"] == 0
        assert empty["unverified_facilities"] == 0
        assert empty["in_review_facilities"] == 0
        assert empty["verification_workload"] == 0
        assert empty["active_partners"] == 0
        assert empty["live_queue_eligible_facilities"] == 0
        assert empty["simulated_facilities"] == 0
        assert empty["public_city_allowlist_active"] is True

        # 1. Published & allowed city, active partner WITH eligible published service
        f_live = (
            await unauth_client.post(
                "/api/v1/admin/directory/facilities",
                json={
                    "name": "Live Partner Facility",
                    "category": "hospital",
                    "address": "1 Main St",
                    "city": "AllowedCity",
                    "state": "StateA",
                    "ownership_type": "government",
                    "data_provenance": "verified_source",
                    "source_title": "Official Dir",
                    "source_url": "https://example.org/dir",
                },
                headers=adm_headers,
            )
        ).json()
        assert (
            await unauth_client.post(
                f"/api/v1/admin/directory/facilities/{f_live['id']}/review",
                json={
                    "verification_status": "verified",
                    "expected_updated_at": f_live["updated_at"],
                },
                headers=adm_headers,
            )
        ).status_code == 200
        await unauth_client.post(
            f"/api/v1/admin/directory/facilities/{f_live['id']}/publication",
            json={"publication_status": "published"},
            headers=adm_headers,
        )
        loc_live = (
            await db_session.execute(select(Location).where(Location.id == uuid.UUID(f_live["id"])))
        ).scalar_one()
        loc_live.partnership_status = PartnershipStatus.ACTIVE_PARTNER
        await db_session.commit()

        s_live = (
            await unauth_client.post(
                f"/api/v1/admin/directory/facilities/{f_live['id']}/services",
                json={"name": "Eligible OPD", "data_provenance": "verified_source"},
                headers=adm_headers,
            )
        ).json()
        await unauth_client.post(
            f"/api/v1/admin/directory/services/{s_live['id']}/publication",
            json={"publication_status": "published"},
            headers=adm_headers,
        )

        # 2. Published in NON-allowed city, active partner WITHOUT eligible service
        f_other = (
            await unauth_client.post(
                "/api/v1/admin/directory/facilities",
                json={
                    "name": "Hidden City Partner",
                    "category": "rto",
                    "address": "2 Side St",
                    "city": "OtherCity",
                    "state": "StateA",
                    "ownership_type": "government",
                },
                headers=adm_headers,
            )
        ).json()
        assert (
            await unauth_client.post(
                f"/api/v1/admin/directory/facilities/{f_other['id']}/review",
                json={
                    "verification_status": "in_review",
                    "expected_updated_at": f_other["updated_at"],
                },
                headers=adm_headers,
            )
        ).status_code == 200
        await unauth_client.post(
            f"/api/v1/admin/directory/facilities/{f_other['id']}/publication",
            json={"publication_status": "published"},
            headers=adm_headers,
        )
        loc_other = (
            await db_session.execute(
                select(Location).where(Location.id == uuid.UUID(f_other["id"]))
            )
        ).scalar_one()
        loc_other.partnership_status = PartnershipStatus.ACTIVE_PARTNER
        await db_session.commit()

        # 3. Draft + needs_reverification
        f_draft = (
            await unauth_client.post(
                "/api/v1/admin/directory/facilities",
                json={
                    "name": "Draft Clinic",
                    "category": "diagnostic_centre",
                    "address": "3 Lane",
                    "city": "AllowedCity",
                    "state": "StateA",
                },
                headers=adm_headers,
            )
        ).json()
        assert (
            await unauth_client.post(
                f"/api/v1/admin/directory/facilities/{f_draft['id']}/review",
                json={
                    "verification_status": "needs_reverification",
                    "expected_updated_at": f_draft["updated_at"],
                },
                headers=adm_headers,
            )
        ).status_code == 200

        # 4. Archived + unverified
        f_arch = (
            await unauth_client.post(
                "/api/v1/admin/directory/facilities",
                json={
                    "name": "Archived Office",
                    "category": "bank",
                    "address": "4 Old Rd",
                    "city": "AllowedCity",
                    "state": "StateA",
                },
                headers=adm_headers,
            )
        ).json()
        await unauth_client.post(
            f"/api/v1/admin/directory/facilities/{f_arch['id']}/publication",
            json={"publication_status": "archived"},
            headers=adm_headers,
        )

        # 5. Simulated fixture (must NEVER pollute real KPIs)
        await unauth_client.post(
            "/api/v1/admin/directory/facilities",
            json={
                "name": "Simulated Fixture",
                "category": "university",
                "address": "5 Test Rd",
                "city": "AllowedCity",
                "state": "StateA",
                "data_provenance": "simulated",
            },
            headers=adm_headers,
        )

        summary = (
            await unauth_client.get("/api/v1/admin/directory/summary", headers=adm_headers)
        ).json()
        assert summary["total_facilities"] == 4
        assert summary["published_facilities"] == 2
        assert summary["publicly_visible_facilities"] == 1
        assert summary["draft_facilities"] == 1
        assert summary["archived_facilities"] == 1
        assert summary["unverified_facilities"] == 0
        assert summary["in_review_facilities"] == 1
        assert summary["needs_reverification_facilities"] == 1
        assert summary["verification_workload"] == 2
        assert summary["active_partners"] == 2
        assert summary["live_queue_eligible_facilities"] == 1
        assert summary["simulated_facilities"] == 1

    async def test_admin_list_facility_services_states_pagination_and_isolation(
        self, unauth_client: httpx.AsyncClient, admin_auth
    ):
        _, _, adm_headers = admin_auth
        fac_a = (
            await unauth_client.post(
                "/api/v1/admin/directory/facilities",
                json={
                    "name": "Facility A",
                    "category": "hospital",
                    "address": "10 A Rd",
                    "city": "CityA",
                    "state": "StateA",
                },
                headers=adm_headers,
            )
        ).json()
        await unauth_client.post(
            f"/api/v1/admin/directory/facilities/{fac_a['id']}/publication",
            json={"publication_status": "published"},
            headers=adm_headers,
        )
        fac_b = (
            await unauth_client.post(
                "/api/v1/admin/directory/facilities",
                json={
                    "name": "Facility B",
                    "category": "rto",
                    "address": "20 B Rd",
                    "city": "CityA",
                    "state": "StateA",
                },
                headers=adm_headers,
            )
        ).json()

        svc_pub = (
            await unauth_client.post(
                f"/api/v1/admin/directory/facilities/{fac_a['id']}/services",
                json={"name": "Published Service"},
                headers=adm_headers,
            )
        ).json()
        await unauth_client.post(
            f"/api/v1/admin/directory/services/{svc_pub['id']}/publication",
            json={"publication_status": "published"},
            headers=adm_headers,
        )
        await unauth_client.post(
            f"/api/v1/admin/directory/facilities/{fac_a['id']}/services",
            json={"name": "Draft Service"},
            headers=adm_headers,
        )
        svc_arch = (
            await unauth_client.post(
                f"/api/v1/admin/directory/facilities/{fac_a['id']}/services",
                json={"name": "Archived Service"},
                headers=adm_headers,
            )
        ).json()
        await unauth_client.post(
            f"/api/v1/admin/directory/services/{svc_arch['id']}/publication",
            json={"publication_status": "archived"},
            headers=adm_headers,
        )
        await unauth_client.post(
            f"/api/v1/admin/directory/facilities/{fac_a['id']}/services",
            json={"name": "Simulated Service", "data_provenance": "simulated"},
            headers=adm_headers,
        )
        # Child under Facility B must never leak into Facility A
        await unauth_client.post(
            f"/api/v1/admin/directory/facilities/{fac_b['id']}/services",
            json={"name": "Facility B Service"},
            headers=adm_headers,
        )

        all_a = (
            await unauth_client.get(
                f"/api/v1/admin/directory/facilities/{fac_a['id']}/services",
                headers=adm_headers,
            )
        ).json()
        assert all_a["total"] == 4
        names = {s["name"] for s in all_a["items"]}
        assert names == {
            "Published Service",
            "Draft Service",
            "Archived Service",
            "Simulated Service",
        }
        # Archived item sorted last deterministically
        assert all_a["items"][-1]["is_archived"] is True

        # Filtering archived & simulated
        no_arch = (
            await unauth_client.get(
                f"/api/v1/admin/directory/facilities/{fac_a['id']}/services?include_archived=false",
                headers=adm_headers,
            )
        ).json()
        assert no_arch["total"] == 3
        no_sim = (
            await unauth_client.get(
                f"/api/v1/admin/directory/facilities/{fac_a['id']}/services?include_simulated=false",
                headers=adm_headers,
            )
        ).json()
        assert no_sim["total"] == 3

        # Pagination
        page_1 = (
            await unauth_client.get(
                f"/api/v1/admin/directory/facilities/{fac_a['id']}/services?limit=2&offset=0",
                headers=adm_headers,
            )
        ).json()
        page_2 = (
            await unauth_client.get(
                f"/api/v1/admin/directory/facilities/{fac_a['id']}/services?limit=2&offset=2",
                headers=adm_headers,
            )
        ).json()
        assert len(page_1["items"]) == 2
        assert len(page_2["items"]) == 2
        assert {s["id"] for s in page_1["items"]}.isdisjoint({s["id"] for s in page_2["items"]})

        # Public endpoint STILL hides draft, archived, and simulated services
        pub_a = (
            await unauth_client.get(f"/api/v1/directory/facilities/{fac_a['slug']}/services")
        ).json()
        assert pub_a["total"] == 1
        assert pub_a["items"][0]["name"] == "Published Service"

    async def test_admin_facilities_include_simulated_filter_and_audit_provenance(
        self, unauth_client: httpx.AsyncClient, admin_auth
    ):
        """Verifies real-vs-simulated filtering and read-only audit provenance enrichment."""
        _, _, adm_headers = admin_auth

        real_fac = (
            await unauth_client.post(
                "/api/v1/admin/directory/facilities",
                json={
                    "name": "Real District Center",
                    "category": "government_office",
                    "address": "10 Real St",
                    "city": "CityR",
                    "state": "StateR",
                    "data_provenance": "manually_maintained",
                },
                headers=adm_headers,
            )
        ).json()

        sim_fac = (
            await unauth_client.post(
                "/api/v1/admin/directory/facilities",
                json={
                    "name": "Sim District Fixture",
                    "category": "hospital",
                    "address": "20 Sim Rd",
                    "city": "CityS",
                    "state": "StateS",
                    "data_provenance": "simulated",
                },
                headers=adm_headers,
            )
        ).json()
        # Mutate simulated facility with an action whose changes JSON omits data_provenance.
        assert (
            await unauth_client.post(
                f"/api/v1/admin/directory/facilities/{sim_fac['id']}/review",
                json={
                    "verification_status": "in_review",
                    "note": "Dev inspection",
                    "expected_updated_at": sim_fac["updated_at"],
                },
                headers=adm_headers,
            )
        ).status_code == 200
        # Create a service under simulated facility.
        sim_svc = (
            await unauth_client.post(
                f"/api/v1/admin/directory/facilities/{sim_fac['id']}/services",
                json={"name": "Sim OPD Track", "data_provenance": "simulated"},
                headers=adm_headers,
            )
        ).json()

        # Default (include_simulated=true) retains backwards compatibility
        all_facs = (
            await unauth_client.get("/api/v1/admin/directory/facilities", headers=adm_headers)
        ).json()
        assert {f["id"] for f in all_facs["items"]} == {real_fac["id"], sim_fac["id"]}

        # include_simulated=false strictly excludes simulated records
        real_only = (
            await unauth_client.get(
                "/api/v1/admin/directory/facilities",
                params={"include_simulated": False},
                headers=adm_headers,
            )
        ).json()
        assert real_only["total"] == 1
        assert real_only["items"][0]["id"] == real_fac["id"]

        # Contradictory filter (data_provenance=simulated + include_simulated=false) fails closed
        contradiction = (
            await unauth_client.get(
                "/api/v1/admin/directory/facilities",
                params={"include_simulated": False, "data_provenance": "simulated"},
                headers=adm_headers,
            )
        ).json()
        assert contradiction["total"] == 0

        # Audit logs distinguish simulated vs real events without altering stored rows
        audits = (
            await unauth_client.get(
                "/api/v1/admin/directory/audit-logs",
                params={"limit": 50},
                headers=adm_headers,
            )
        ).json()["items"]

        real_logs = [a for a in audits if a["entity_id"] == real_fac["id"]]
        sim_fac_logs = [a for a in audits if a["entity_id"] == sim_fac["id"]]
        sim_svc_logs = [a for a in audits if a["entity_id"] == sim_svc["id"]]

        assert len(real_logs) >= 1
        assert all(a["is_simulated"] is False for a in real_logs)
        assert all(a["data_provenance"] == "manually_maintained" for a in real_logs)
        real_created = next(a for a in real_logs if a["action"] == "facility.created")
        assert real_created["provenance_source"] == "event"

        sim_created = next(a for a in sim_fac_logs if a["action"] == "facility.created")
        sim_reviewed = next(a for a in sim_fac_logs if a["action"] == "facility.reviewed")
        assert sim_created["provenance_source"] == "event"
        assert sim_reviewed["provenance_source"] == "current_record"
        assert all(a["is_simulated"] is True for a in sim_fac_logs)
        assert all(a["data_provenance"] == "simulated" for a in sim_fac_logs)

        assert len(sim_svc_logs) >= 1
        assert all(a["is_simulated"] is True for a in sim_svc_logs)
        assert sim_svc_logs[0]["provenance_source"] == "event"

        # Public directory still excludes simulated facility even if queried by default
        pub_list = (await unauth_client.get("/api/v1/directory/facilities")).json()
        assert pub_list["total"] == 0


def test_directory_service_annotations_eagerly_resolve_for_python_312() -> None:
    """Ensure no SQLAlchemy ORM model leaks into generic Pydantic response annotations."""
    import inspect
    import typing

    from app.schemas.directory import DirectoryAuditLogResponse, PaginatedResponse
    from app.services.directory_service import DirectoryService

    for _, member in inspect.getmembers(DirectoryService, predicate=inspect.isfunction):
        typing.get_type_hints(member)

    hints = typing.get_type_hints(DirectoryService.admin_list_audit_logs)
    assert hints["return"] is PaginatedResponse[DirectoryAuditLogResponse]
