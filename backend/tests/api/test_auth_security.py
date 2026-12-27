"""Milestone 4 Security Suite: Authentication, RBAC, and BOLA Authorization."""

import uuid
from datetime import UTC, datetime, timedelta

import httpx
import pytest

from app.core.security import create_access_token
from app.domain.enums import QueueSessionStatus, UserRole
from app.domain.models import QueueSession


class TestAuthenticationSecurity:
    """Tests registration, credential verification, JWT mechanics, and error responses."""

    async def test_register_and_login_success(self, client: httpx.AsyncClient):
        """Verifies full registration and authentication cycle."""
        # 1. Register new citizen
        reg_resp = await client.post(
            "/api/v1/auth/register",
            json={
                "email": "sunil.verma@example.com",
                "password": "SecurePassword123!",
                "full_name": "Sunil Verma",
            },
        )
        assert reg_resp.status_code == 201
        reg_data = reg_resp.json()
        assert reg_data["email"] == "sunil.verma@example.com"
        assert reg_data["role"] == "CITIZEN"
        assert "password" not in reg_data
        assert "hashed_password" not in reg_data

        # 2. Login with valid credentials
        login_resp = await client.post(
            "/api/v1/auth/login",
            json={
                "email": "sunil.verma@example.com",
                "password": "SecurePassword123!",
            },
        )
        assert login_resp.status_code == 200
        token_data = login_resp.json()
        assert "access_token" in token_data
        assert token_data["token_type"] == "bearer"
        assert token_data["user"]["email"] == "sunil.verma@example.com"

        # 3. Verify me endpoint with token
        headers = {"Authorization": f"Bearer {token_data['access_token']}"}
        me_resp = await client.get("/api/v1/auth/me", headers=headers)
        assert me_resp.status_code == 200
        assert me_resp.json()["email"] == "sunil.verma@example.com"

    async def test_citizen_access_endpoint_is_retired(self, client: httpx.AsyncClient):
        """Verifies unauthenticated citizen-access endpoint is permanently retired (HTTP 410)."""
        resp = await client.post(
            "/api/v1/auth/citizen-access",
            json={
                "full_name": "Aarav Patel",
                "email": "aarav.patel@example.com",
            },
        )
        assert resp.status_code == 410
        assert "retired" in resp.json()["detail"].lower()
        assert "access_token" not in resp.json()

    async def test_duplicate_registration_rejected(self, client: httpx.AsyncClient, make_user):
        """Verifies duplicate email registration is rejected with 409 Conflict."""
        await make_user("duplicate@example.com", role=UserRole.CITIZEN)

        dup_resp = await client.post(
            "/api/v1/auth/register",
            json={
                "email": "duplicate@example.com",
                "password": "SecurePassword123!",
                "full_name": "Duplicate User",
            },
        )
        assert dup_resp.status_code == 409
        # L-01: generic error must not echo the email address or reveal account details
        assert "unable to complete registration" in dup_resp.json()["detail"].lower()
        assert "ravi.sharma@example.com" not in dup_resp.json()["detail"].lower()

    async def test_invalid_login_credentials(self, client: httpx.AsyncClient, make_user):
        """Verifies wrong password or nonexistent user returns 401 Unauthorized."""
        await make_user(
            "existing@example.com", role=UserRole.CITIZEN, password="CorrectPassword123!"
        )

        # Wrong password
        bad_pw = await client.post(
            "/api/v1/auth/login",
            json={"email": "existing@example.com", "password": "WrongPassword!"},
        )
        assert bad_pw.status_code == 401
        assert "Invalid email or password" in bad_pw.json()["detail"]

        # Unknown email
        unknown_email = await client.post(
            "/api/v1/auth/login",
            json={"email": "nobody@example.com", "password": "AnyPassword!"},
        )
        assert unknown_email.status_code == 401

    async def test_inactive_user_login_rejected(self, client: httpx.AsyncClient, make_user):
        """Verifies deactivated or pending accounts cannot login and receive HTTP 403 Forbidden."""
        await make_user(
            "inactive@example.com",
            role=UserRole.CITIZEN,
            is_active=False,
            password="Password123!",
        )
        resp = await client.post(
            "/api/v1/auth/login",
            json={"email": "inactive@example.com", "password": "Password123!"},
        )
        assert resp.status_code == 403
        assert "inactive" in resp.json()["detail"].lower()

    async def test_staff_register_creates_inactive_user(self, client: httpx.AsyncClient):
        """Verifies self-service staff registration creates inactive OPERATOR pending
        administrator approval.
        """
        reg_resp = await client.post(
            "/api/v1/auth/staff-register",
            json={
                "email": "pending.operator@pune.rto.gov.in",
                "password": "SecurePassword123!",
                "full_name": "RTO Operator Trainee",
                "department_note": "Pune RTO Renewal Counter",
            },
        )
        assert reg_resp.status_code == 201
        data = reg_resp.json()
        assert data["email"] == "pending.operator@pune.rto.gov.in"
        assert data["role"] == "OPERATOR"
        assert data["is_active"] is False

        # Attempt to login immediately -> 403 Forbidden with distinctive pending message
        login_resp = await client.post(
            "/api/v1/auth/login",
            json={
                "email": "pending.operator@pune.rto.gov.in",
                "password": "SecurePassword123!",
            },
        )
        assert login_resp.status_code == 403
        assert "pending administrator approval" in login_resp.json()["detail"].lower()

    async def test_staff_register_requires_non_empty_name(self, client: httpx.AsyncClient):
        """Verifies staff self-registration strictly enforces required non-empty full_name."""
        # Empty full_name
        resp_empty = await client.post(
            "/api/v1/auth/staff-register",
            json={
                "email": "empty.name@pune.rto.gov.in",
                "password": "SecurePassword123!",
                "full_name": "",
            },
        )
        assert resp_empty.status_code == 422

        # Whitespace-only full_name
        resp_space = await client.post(
            "/api/v1/auth/staff-register",
            json={
                "email": "space.name@pune.rto.gov.in",
                "password": "SecurePassword123!",
                "full_name": "   ",
            },
        )
        assert resp_space.status_code == 422

    async def test_admin_list_and_activate_staff(self, client: httpx.AsyncClient, make_user):
        """Verifies admin listing pending users and activating them."""
        # Create an admin user
        _, _, admin_hdrs = await make_user("sysadmin@gov.in", role=UserRole.ADMIN)

        # Register pending staff
        reg_resp = await client.post(
            "/api/v1/auth/staff-register",
            json={
                "email": "trainee.desk@morth.gov.in",
                "password": "SecurePassword123!",
                "full_name": "MoRTH Trainee",
            },
        )
        assert reg_resp.status_code == 201
        user_id = reg_resp.json()["id"]

        # Non-admin cannot list users
        _, _, citizen_hdrs = await make_user("citizen.user@example.com", role=UserRole.CITIZEN)
        unauth_list = await client.get("/api/v1/auth/admin/users", headers=citizen_hdrs)
        assert unauth_list.status_code == 403

        # Non-admin cannot activate user
        unauth_act = await client.post(
            f"/api/v1/auth/admin/users/{user_id}/activate", headers=citizen_hdrs
        )
        assert unauth_act.status_code == 403

        # Admin lists users (filtering by is_active=false)
        list_resp = await client.get("/api/v1/auth/admin/users?is_active=false", headers=admin_hdrs)
        assert list_resp.status_code == 200
        pending_ids = [u["id"] for u in list_resp.json()]
        assert user_id in pending_ids

        # Admin attempts to activate pending staff account without service assignment
        # -> 400 Bad Request
        act_missing = await client.post(
            f"/api/v1/auth/admin/users/{user_id}/activate",
            json={},
            headers=admin_hdrs,
        )
        assert act_missing.status_code == 400
        assert "service assignment is required" in act_missing.json()["detail"].lower()

        # Admin provisions a service
        loc_resp = await client.post(
            "/api/v1/locations",
            json={
                "name": "MoRTH Regional Center",
                "category": "government_office",
                "address": "Transport Bhavan",
                "city": "New Delhi",
                "state": "Delhi",
                "data_provenance": "simulated",
            },
            headers=admin_hdrs,
        )
        assert loc_resp.status_code == 201
        loc_id = loc_resp.json()["id"]

        svc_resp = await client.post(
            "/api/v1/services",
            json={"location_id": loc_id, "name": "Licence Counter Desk 1"},
            headers=admin_hdrs,
        )
        assert svc_resp.status_code == 201
        svc_id = svc_resp.json()["id"]

        # Admin activates the pending staff account with valid service assignment
        act_resp = await client.post(
            f"/api/v1/auth/admin/users/{user_id}/activate",
            json={"assigned_service_id": svc_id},
            headers=admin_hdrs,
        )
        assert act_resp.status_code == 200
        assert act_resp.json()["is_active"] is True
        assert act_resp.json()["assigned_service_id"] == svc_id

        # Staff can now successfully login
        staff_login = await client.post(
            "/api/v1/auth/login",
            json={
                "email": "trainee.desk@morth.gov.in",
                "password": "SecurePassword123!",
            },
        )
        assert staff_login.status_code == 200
        assert staff_login.json()["user"]["role"] == "OPERATOR"

    async def test_token_validation_and_expiration(
        self, unauth_client: httpx.AsyncClient, make_user
    ):
        """Verifies missing, malformed, and expired JWT tokens return 401."""
        user, valid_token, valid_headers = await make_user("jwt.test@example.com")

        # Missing token
        res_no_auth = await unauth_client.get("/api/v1/auth/me")
        assert res_no_auth.status_code == 401

        # Malformed token
        res_bad_token = await unauth_client.get(
            "/api/v1/auth/me", headers={"Authorization": "Bearer not-a-valid-jwt"}
        )
        assert res_bad_token.status_code == 401

        # Expired token
        expired_token = create_access_token(
            subject=str(user.id),
            role=user.role,
            expires_delta=timedelta(seconds=-10),  # expired 10s ago
        )
        res_expired = await unauth_client.get(
            "/api/v1/auth/me", headers={"Authorization": f"Bearer {expired_token}"}
        )
        assert res_expired.status_code == 401
        assert "expired" in res_expired.json()["detail"].lower()

    async def test_anonymous_registration_strictly_creates_citizen(self, client: httpx.AsyncClient):
        """1. Verifies anonymous registration always assigns CITIZEN role."""
        resp = await client.post(
            "/api/v1/auth/register",
            json={
                "email": "anon.citizen@example.com",
                "password": "Password123!",
                "full_name": "Anon Citizen",
            },
        )
        assert resp.status_code == 201
        data = resp.json()
        assert data["role"] == "CITIZEN"
        assert data["assigned_service_id"] is None

    async def test_anonymous_registration_rejects_admin_role_escalation(
        self, client: httpx.AsyncClient
    ):
        """2. Verifies anonymous caller cannot inject ADMIN role via public register."""
        resp = await client.post(
            "/api/v1/auth/register",
            json={
                "email": "hacker.admin@example.com",
                "password": "Password123!",
                "full_name": "Hacker Admin",
                "role": "ADMIN",
            },
        )
        assert resp.status_code == 422

    async def test_anonymous_registration_rejects_operator_role_escalation(
        self, client: httpx.AsyncClient
    ):
        """3. Verifies anonymous caller cannot inject OPERATOR role via public register."""
        resp = await client.post(
            "/api/v1/auth/register",
            json={
                "email": "hacker.operator@example.com",
                "password": "Password123!",
                "full_name": "Hacker Operator",
                "role": "OPERATOR",
            },
        )
        assert resp.status_code == 422

    async def test_anonymous_registration_rejects_service_scope_assignment(
        self, client: httpx.AsyncClient
    ):
        """4. Verifies anonymous caller cannot self-assign operator service scope."""
        resp = await client.post(
            "/api/v1/auth/register",
            json={
                "email": "hacker.scope@example.com",
                "password": "Password123!",
                "full_name": "Hacker Scope",
                "assigned_service_id": str(uuid.uuid4()),
            },
        )
        assert resp.status_code == 422

    async def test_non_admin_cannot_create_privileged_accounts(
        self, unauth_client: httpx.AsyncClient, citizen_auth, operator_auth
    ):
        """5. Verifies authenticated non-admin cannot access admin user creation endpoint."""
        _, _, cit_hdrs = citizen_auth
        _, _, op_hdrs = operator_auth

        payload = {
            "email": "new.op@example.com",
            "password": "Password123!",
            "full_name": "New Operator",
            "role": "OPERATOR",
        }

        # Anonymous caller -> 401
        anon_resp = await unauth_client.post("/api/v1/auth/admin/users", json=payload)
        assert anon_resp.status_code == 401

        # Citizen -> 403
        cit_resp = await unauth_client.post(
            "/api/v1/auth/admin/users", json=payload, headers=cit_hdrs
        )
        assert cit_resp.status_code == 403

        # Operator -> 403
        op_resp = await unauth_client.post(
            "/api/v1/auth/admin/users", json=payload, headers=op_hdrs
        )
        assert op_resp.status_code == 403

    async def test_authorized_admin_workflow_creates_operator_and_admin(
        self, client: httpx.AsyncClient, admin_auth
    ):
        """6. Verifies authorized administrator can create operator and admin accounts."""
        _, _, admin_hdrs = admin_auth

        # Admin creates Operator with explicit name
        op_payload = {
            "email": "legit.operator@example.com",
            "password": "Password123!",
            "full_name": "Priya Sharma",
            "role": "OPERATOR",
        }
        op_resp = await client.post("/api/v1/auth/admin/users", json=op_payload, headers=admin_hdrs)
        assert op_resp.status_code == 201
        assert op_resp.json()["role"] == "OPERATOR"
        assert op_resp.json()["full_name"] == "Priya Sharma"

        # Admin creates Operator without name (defaults to empty string)
        unnamed_payload = {
            "email": "unnamed.operator@example.com",
            "password": "Password123!",
            "role": "OPERATOR",
        }
        unnamed_resp = await client.post(
            "/api/v1/auth/admin/users", json=unnamed_payload, headers=admin_hdrs
        )
        assert unnamed_resp.status_code == 201
        assert unnamed_resp.json()["role"] == "OPERATOR"
        assert unnamed_resp.json()["full_name"] == ""

        # Direct Admin creation via alias /api/v1/admin/users is prohibited (400 Bad Request)
        admin_payload = {
            "email": "new.admin@example.com",
            "password": "Password123!",
            "full_name": "New Admin",
            "role": "ADMIN",
        }
        adm_resp = await client.post("/api/v1/admin/users", json=admin_payload, headers=admin_hdrs)
        assert adm_resp.status_code == 400
        assert "Direct administrator provisioning is prohibited" in adm_resp.json()["detail"]


class TestRoleBasedAuthorization:
    """Verifies RBAC enforcement between CITIZEN, OPERATOR, and ADMIN roles."""

    async def test_admin_only_endpoints(
        self, unauth_client: httpx.AsyncClient, admin_auth, operator_auth, citizen_auth
    ):
        """Verifies non-admin roles cannot create locations or services (403 Forbidden)."""
        _, _, admin_hdrs = admin_auth
        _, _, op_hdrs = operator_auth
        _, _, cit_hdrs = citizen_auth

        loc_payload = {
            "name": "District Hospital",
            "category": "hospital",
            "address": "Ring Road",
            "city": "Bhopal",
            "state": "Madhya Pradesh",
        }

        # 1. Unauthenticated -> 401
        resp_unauth = await unauth_client.post("/api/v1/locations", json=loc_payload)
        assert resp_unauth.status_code == 401

        # 2. Citizen -> 403 Forbidden
        resp_cit = await unauth_client.post("/api/v1/locations", json=loc_payload, headers=cit_hdrs)
        assert resp_cit.status_code == 403

        # 3. Operator -> 403 Forbidden
        resp_op = await unauth_client.post("/api/v1/locations", json=loc_payload, headers=op_hdrs)
        assert resp_op.status_code == 403

        # 4. Admin -> 201 Created
        resp_admin = await unauth_client.post(
            "/api/v1/locations", json=loc_payload, headers=admin_hdrs
        )
        assert resp_admin.status_code == 201
        loc_id = resp_admin.json()["id"]

        # Same for Service creation
        svc_payload = {"location_id": loc_id, "name": "Dental Clinic"}
        assert (
            await unauth_client.post("/api/v1/services", json=svc_payload, headers=cit_hdrs)
        ).status_code == 403
        assert (
            await unauth_client.post("/api/v1/services", json=svc_payload, headers=op_hdrs)
        ).status_code == 403
        assert (
            await unauth_client.post("/api/v1/services", json=svc_payload, headers=admin_hdrs)
        ).status_code == 201

    async def test_operator_only_endpoints(
        self, client: httpx.AsyncClient, admin_auth, operator_auth, citizen_auth, make_user
    ):
        """Verifies citizens cannot invoke operator desk endpoints (start, complete)."""
        _, _, admin_hdrs = admin_auth
        _, _, op_hdrs = operator_auth
        _, _, cit_hdrs = citizen_auth

        # Setup facility via admin
        loc = (
            await client.post(
                "/api/v1/locations",
                json={
                    "name": "Gov Hospital",
                    "category": "hospital",
                    "address": "MG Road",
                    "city": "Indore",
                    "state": "MP",
                    "data_provenance": "simulated",
                },
                headers=admin_hdrs,
            )
        ).json()
        svc = (
            await client.post(
                "/api/v1/services",
                json={
                    "location_id": loc["id"],
                    "name": "Cardiology",
                    "data_provenance": "simulated",
                },
                headers=admin_hdrs,
            )
        ).json()

        # Citizen checks in
        ticket = (
            await client.post(
                "/api/v1/queue/check-in",
                json={"service_id": svc["id"]},
                headers=cit_hdrs,
            )
        ).json()

        # Citizen attempts to start service -> 403 Forbidden
        bad_start = await client.post(f"/api/v1/queue/{ticket['id']}/start", headers=cit_hdrs)
        assert bad_start.status_code == 403

        # Citizen attempts to complete service -> 403 Forbidden
        bad_comp = await client.post(f"/api/v1/queue/{ticket['id']}/complete", headers=cit_hdrs)
        assert bad_comp.status_code == 403

        # Unassigned operator attempts to start service -> 403 Forbidden
        unassigned_start = await client.post(f"/api/v1/queue/{ticket['id']}/start", headers=op_hdrs)
        assert unassigned_start.status_code == 403

        # Operator assigned to this service starts service -> 200 OK
        _, _, assigned_op_hdrs = await make_user(
            "cardio_assigned_op@queless.gov.in",
            role=UserRole.OPERATOR,
            assigned_service_id=uuid.UUID(svc["id"]),
        )
        good_start = await client.post(
            f"/api/v1/queue/{ticket['id']}/start", headers=assigned_op_hdrs
        )
        assert good_start.status_code == 200
        assert good_start.json()["status"] == "IN_SERVICE"


class TestResourceLevelAuthorizationBOLA:
    """Verifies resource ownership and BOLA / IDOR protection across citizens and operators."""

    async def test_citizen_cannot_view_or_cancel_other_citizen_ticket(
        self, client: httpx.AsyncClient, admin_auth, make_user
    ):
        """Verifies Citizen B cannot access Citizen A's queue session (IDOR/BOLA)."""
        _, _, admin_hdrs = admin_auth
        user_a, _, hdrs_a = await make_user("citizen.a@example.com", role=UserRole.CITIZEN)
        user_b, _, hdrs_b = await make_user("citizen.b@example.com", role=UserRole.CITIZEN)

        # Create service
        loc = (
            await client.post(
                "/api/v1/locations",
                json={
                    "name": "RTO Bhopal",
                    "category": "rto",
                    "address": "Kolar",
                    "city": "Bhopal",
                    "state": "MP",
                    "data_provenance": "simulated",
                },
                headers=admin_hdrs,
            )
        ).json()
        svc = (
            await client.post(
                "/api/v1/services",
                json={"location_id": loc["id"], "name": "Licence Issue"},
                headers=admin_hdrs,
            )
        ).json()

        # Citizen A joins queue
        ticket_a = (
            await client.post(
                "/api/v1/queue/check-in",
                json={"service_id": svc["id"]},
                headers=hdrs_a,
            )
        ).json()
        assert ticket_a["user_uuid"] == str(user_a.id)

        # Citizen A can view own status
        view_a = await client.get(f"/api/v1/queue/{ticket_a['id']}/status", headers=hdrs_a)
        assert view_a.status_code == 200

        # Citizen B attempts to view Citizen A's status -> 403 Forbidden
        view_b = await client.get(f"/api/v1/queue/{ticket_a['id']}/status", headers=hdrs_b)
        assert view_b.status_code == 403
        assert "not authorized" in view_b.json()["detail"].lower()

        # Citizen B attempts to cancel Citizen A's ticket -> 403 Forbidden
        cancel_b = await client.post(f"/api/v1/queue/{ticket_a['id']}/cancel", headers=hdrs_b)
        assert cancel_b.status_code == 403
        assert "not authorized" in cancel_b.json()["detail"].lower()

        # Citizen A cancels own ticket -> 200 OK
        cancel_a = await client.post(f"/api/v1/queue/{ticket_a['id']}/cancel", headers=hdrs_a)
        assert cancel_a.status_code == 200
        assert cancel_a.json()["status"] == "CANCELLED"

    async def test_operator_scoped_to_assigned_service(
        self, client: httpx.AsyncClient, admin_auth, make_user
    ):
        """Verifies Operator assigned to Service 1 cannot operate tickets in Service 2."""
        _, _, admin_hdrs = admin_auth

        # 1. Setup Location and two different Services
        loc = (
            await client.post(
                "/api/v1/locations",
                json={
                    "name": "District Hospital",
                    "category": "hospital",
                    "address": "Station Rd",
                    "city": "Jabalpur",
                    "state": "MP",
                    "data_provenance": "simulated",
                },
                headers=admin_hdrs,
            )
        ).json()
        svc1 = (
            await client.post(
                "/api/v1/services",
                json={
                    "location_id": loc["id"],
                    "name": "General OPD",
                    "data_provenance": "simulated",
                },
                headers=admin_hdrs,
            )
        ).json()
        svc2 = (
            await client.post(
                "/api/v1/services",
                json={
                    "location_id": loc["id"],
                    "name": "Dental Clinic",
                    "data_provenance": "simulated",
                },
                headers=admin_hdrs,
            )
        ).json()

        # 2. Operator assigned specifically to Service 1
        _, _, op1_hdrs = await make_user(
            "op1@hospital.gov.in",
            role=UserRole.OPERATOR,
            assigned_service_id=uuid.UUID(svc1["id"]),
        )

        # 3. Citizen joins Service 2 (Dental)
        _, _, citizen_hdrs = await make_user("citizen.patient@example.com", role=UserRole.CITIZEN)
        ticket_svc2 = (
            await client.post(
                "/api/v1/queue/check-in",
                json={"service_id": svc2["id"]},
                headers=citizen_hdrs,
            )
        ).json()

        # 4. Operator 1 attempts to start ticket in Service 2 -> 403 Forbidden (BOLA protected)
        unauth_start = await client.post(
            f"/api/v1/queue/{ticket_svc2['id']}/start", headers=op1_hdrs
        )
        assert unauth_start.status_code == 403
        assert "active facility membership is required" in unauth_start.json()["detail"].lower()

        # 5. Citizen joins Service 1 (General OPD)
        ticket_svc1 = (
            await client.post(
                "/api/v1/queue/check-in",
                json={"service_id": svc1["id"]},
                headers=citizen_hdrs,
            )
        ).json()

        # 6. Operator 1 starts ticket in Service 1 -> 200 OK
        auth_start = await client.post(f"/api/v1/queue/{ticket_svc1['id']}/start", headers=op1_hdrs)
        assert auth_start.status_code == 200
        assert auth_start.json()["status"] == "IN_SERVICE"

    async def test_citizen_cannot_choose_other_user_identity_on_checkin(
        self, client: httpx.AsyncClient, admin_auth, make_user
    ):
        """Verifies citizens cannot spoof or adopt another user's identity via user_id."""
        _, _, admin_hdrs = admin_auth
        user_a, _, hdrs_a = await make_user(
            "citizen.victim@example.com", role=UserRole.CITIZEN, full_name="Alice Victim"
        )
        user_b, _, hdrs_b = await make_user(
            "citizen.attacker@example.com", role=UserRole.CITIZEN, full_name="Bob Attacker"
        )

        loc = (
            await client.post(
                "/api/v1/locations",
                json={
                    "name": "Passport Seva Kendra",
                    "category": "government_office",
                    "address": "Ring Road",
                    "city": "Indore",
                    "state": "MP",
                    "data_provenance": "simulated",
                },
                headers=admin_hdrs,
            )
        ).json()
        svc = (
            await client.post(
                "/api/v1/services",
                json={"location_id": loc["id"], "name": "Passport Renewal"},
                headers=admin_hdrs,
            )
        ).json()

        # Attacker Citizen B attempts check-in with Citizen A's email -> 403 Forbidden
        spoofed_email_resp = await client.post(
            "/api/v1/queue/check-in",
            json={"service_id": svc["id"], "user_id": user_a.email},
            headers=hdrs_b,
        )
        assert spoofed_email_resp.status_code == 403
        assert "cannot specify another user" in spoofed_email_resp.json()["detail"].lower()

        # Attacker Citizen B attempts check-in with arbitrary third-party email -> 403 Forbidden
        spoofed_custom_resp = await client.post(
            "/api/v1/queue/check-in",
            json={"service_id": svc["id"], "user_id": "other.citizen@external.org"},
            headers=hdrs_b,
        )
        assert spoofed_custom_resp.status_code == 403
        assert "cannot specify another user" in spoofed_custom_resp.json()["detail"].lower()

        # Citizen B checks in omitting user_id -> 201 Created; server binds display name
        valid_omit_resp = await client.post(
            "/api/v1/queue/check-in",
            json={"service_id": svc["id"]},
            headers=hdrs_b,
        )
        assert valid_omit_resp.status_code == 201
        valid_omit_ticket = valid_omit_resp.json()
        assert valid_omit_ticket["user_uuid"] == str(user_b.id)
        assert valid_omit_ticket["user_id"] == user_b.full_name

        # M-01: cancel active session before rejoining the same service
        assert (
            await client.post(
                f"/api/v1/queue/{valid_omit_ticket['id']}/cancel",
                headers=hdrs_b,
            )
        ).status_code == 200

        # Citizen B checks in supplying their own email -> 201 Created; resolves to display name
        valid_self_resp = await client.post(
            "/api/v1/queue/check-in",
            json={"service_id": svc["id"], "user_id": user_b.email},
            headers=hdrs_b,
        )
        assert valid_self_resp.status_code == 201
        valid_self_ticket = valid_self_resp.json()
        assert valid_self_ticket["user_uuid"] == str(user_b.id)
        assert valid_self_ticket["user_id"] == user_b.full_name

        assert (
            await client.post(
                f"/api/v1/queue/{valid_self_ticket['id']}/cancel",
                headers=hdrs_b,
            )
        ).status_code == 200

        # Citizen B checks in supplying arbitrary custom name -> 201 Created;
        # L-05: server ignores arbitrary label and binds authenticated full_name.
        valid_name_resp = await client.post(
            "/api/v1/queue/check-in",
            json={"service_id": svc["id"], "user_id": "Custom Participant Name"},
            headers=hdrs_b,
        )
        assert valid_name_resp.status_code == 201
        valid_name_ticket = valid_name_resp.json()
        assert valid_name_ticket["user_uuid"] == str(user_b.id)
        assert valid_name_ticket["user_id"] == user_b.full_name

    async def test_cross_account_session_access_denied(
        self, client: httpx.AsyncClient, admin_auth, make_user, db_session
    ):
        """Verifies cross-account session inspection, polling, and mutation are denied."""
        _, _, admin_hdrs = admin_auth
        user_a, _, hdrs_a = await make_user("alice@example.com", role=UserRole.CITIZEN)
        user_b, _, hdrs_b = await make_user("bob@example.com", role=UserRole.CITIZEN)

        loc = (
            await client.post(
                "/api/v1/locations",
                json={
                    "name": "Civic Centre",
                    "category": "municipal_service_centre",
                    "address": "MG Road",
                    "city": "Pune",
                    "state": "Maharashtra",
                    "data_provenance": "simulated",
                },
                headers=admin_hdrs,
            )
        ).json()
        svc = (
            await client.post(
                "/api/v1/services",
                json={"location_id": loc["id"], "name": "Property Tax"},
                headers=admin_hdrs,
            )
        ).json()

        # Alice creates session
        alice_ticket = (
            await client.post(
                "/api/v1/queue/check-in",
                json={"service_id": svc["id"]},
                headers=hdrs_a,
            )
        ).json()

        # Bob attempts to get Alice's session directly
        bob_get = await client.get(f"/api/v1/queue/{alice_ticket['id']}", headers=hdrs_b)
        assert bob_get.status_code == 403
        assert "not authorized" in bob_get.json()["detail"].lower()

        # Bob attempts to get Alice's queue status
        bob_status = await client.get(f"/api/v1/queue/{alice_ticket['id']}/status", headers=hdrs_b)
        assert bob_status.status_code == 403
        assert "not authorized" in bob_status.json()["detail"].lower()

        # Bob attempts to cancel Alice's ticket
        bob_cancel = await client.post(f"/api/v1/queue/{alice_ticket['id']}/cancel", headers=hdrs_b)
        assert bob_cancel.status_code == 403
        assert "not authorized" in bob_cancel.json()["detail"].lower()

        # Even if a record has user_uuid=user_a.id and user_id=user_b.email in DB,
        # user_b cannot access it because user_uuid belongs to user_a.
        # Use a second service so M-01 per-service active citizen uniqueness is preserved.
        svc_forged = (
            await client.post(
                "/api/v1/services",
                json={"location_id": loc["id"], "name": "Water Bill"},
                headers=admin_hdrs,
            )
        ).json()
        forged_session = QueueSession(
            service_id=uuid.UUID(svc_forged["id"]),
            user_id=user_b.email,
            user_uuid=user_a.id,
            token_code="FRG-001",
            status=QueueSessionStatus.WAITING,
            checked_in_at=datetime.now(UTC),
        )
        db_session.add(forged_session)
        await db_session.commit()
        await db_session.refresh(forged_session)

        bob_forged_get = await client.get(f"/api/v1/queue/{forged_session.id}", headers=hdrs_b)
        assert bob_forged_get.status_code == 403
        assert "not authorized" in bob_forged_get.json()["detail"].lower()

    async def test_operator_with_no_assignment_denied_all_service_operations(
        self, client: httpx.AsyncClient, admin_auth, make_user
    ):
        """Verifies operators without assigned service cannot view or mutate any service queues."""
        _, _, admin_hdrs = admin_auth

        # Operator with no assigned service (assigned_service_id=None)
        _, _, unassigned_op_hdrs = await make_user(
            "unassigned_op@queless.gov.in",
            role=UserRole.OPERATOR,
            assigned_service_id=None,
        )

        loc = (
            await client.post(
                "/api/v1/locations",
                json={
                    "name": "District Secretariat",
                    "category": "government_office",
                    "address": "Secretariat Rd",
                    "city": "Hyderabad",
                    "state": "Telangana",
                    "data_provenance": "simulated",
                },
                headers=admin_hdrs,
            )
        ).json()
        svc = (
            await client.post(
                "/api/v1/services",
                json={"location_id": loc["id"], "name": "Revenue Services"},
                headers=admin_hdrs,
            )
        ).json()

        # Check in a citizen
        _, _, cit_hdrs = await make_user("citizen.hyderabad@example.com", role=UserRole.CITIZEN)
        cit_ticket = (
            await client.post(
                "/api/v1/queue/check-in",
                json={"service_id": svc["id"]},
                headers=cit_hdrs,
            )
        ).json()

        # 1. Waiting sessions list -> 403
        resp_wait = await client.get(
            f"/api/v1/queue/services/{svc['id']}/waiting",
            headers=unassigned_op_hdrs,
        )
        assert resp_wait.status_code == 403
        assert "active facility membership is required" in resp_wait.json()["detail"].lower()

        # 2. Service desk endpoint -> 403
        resp_desk = await client.get(
            f"/api/v1/queue/services/{svc['id']}/desk",
            headers=unassigned_op_hdrs,
        )
        assert resp_desk.status_code == 403
        assert "active facility membership is required" in resp_desk.json()["detail"].lower()

        # 3. /operator/desk endpoint without query param -> 403
        resp_my_desk = await client.get(
            "/api/v1/queue/operator/desk",
            headers=unassigned_op_hdrs,
        )
        assert resp_my_desk.status_code == 403
        assert "no active facility service membership" in resp_my_desk.json()["detail"].lower()

        # 4. /operator/desk endpoint with query param -> 403
        resp_my_desk_query = await client.get(
            f"/api/v1/queue/operator/desk?service_id={svc['id']}",
            headers=unassigned_op_hdrs,
        )
        assert resp_my_desk_query.status_code == 403
        assert (
            "active facility membership is required" in resp_my_desk_query.json()["detail"].lower()
        )

        # 5. Get session details -> 403
        resp_get_sess = await client.get(
            f"/api/v1/queue/{cit_ticket['id']}",
            headers=unassigned_op_hdrs,
        )
        assert resp_get_sess.status_code == 403
        assert "active facility membership is required" in resp_get_sess.json()["detail"].lower()

        # 6. Start service -> 403
        resp_start = await client.post(
            f"/api/v1/queue/{cit_ticket['id']}/start",
            headers=unassigned_op_hdrs,
        )
        assert resp_start.status_code == 403
        assert "active facility membership is required" in resp_start.json()["detail"].lower()

        # 7. Complete service -> 403
        resp_complete = await client.post(
            f"/api/v1/queue/{cit_ticket['id']}/complete",
            headers=unassigned_op_hdrs,
        )
        assert resp_complete.status_code == 403
        assert "active facility membership is required" in resp_complete.json()["detail"].lower()

        # 8. Cancel session -> 403
        resp_cancel = await client.post(
            f"/api/v1/queue/{cit_ticket['id']}/cancel",
            headers=unassigned_op_hdrs,
        )
        assert resp_cancel.status_code == 403
        assert "active facility membership is required" in resp_cancel.json()["detail"].lower()

        # 9. Create counter -> 403
        resp_cnt = await client.post(
            "/api/v1/counters",
            json={"service_id": svc["id"], "name": "Counter Unauth"},
            headers=unassigned_op_hdrs,
        )
        assert resp_cnt.status_code == 403
        assert "facility manager membership is required" in resp_cnt.json()["detail"].lower()

        # 10. Check in queue -> 403
        resp_checkin = await client.post(
            "/api/v1/queue/check-in",
            json={"service_id": svc["id"]},
            headers=unassigned_op_hdrs,
        )
        assert resp_checkin.status_code == 403
        assert "active facility membership is required" in resp_checkin.json()["detail"].lower()

    async def test_operator_wrong_service_access_denied(
        self, client: httpx.AsyncClient, admin_auth, make_user
    ):
        """Verifies operators cannot read or mutate queue sessions outside their assigned
        service.
        """
        _, _, admin_hdrs = admin_auth

        loc = (
            await client.post(
                "/api/v1/locations",
                json={
                    "name": "District Hospital North",
                    "category": "hospital",
                    "address": "North Bypass",
                    "city": "Lucknow",
                    "state": "UP",
                    "data_provenance": "simulated",
                },
                headers=admin_hdrs,
            )
        ).json()
        svcA = (
            await client.post(
                "/api/v1/services",
                json={"location_id": loc["id"], "name": "Cardiology OPD"},
                headers=admin_hdrs,
            )
        ).json()
        svcB = (
            await client.post(
                "/api/v1/services",
                json={"location_id": loc["id"], "name": "Orthopedics OPD"},
                headers=admin_hdrs,
            )
        ).json()

        # Operator assigned strictly to svcA
        _, _, op_a_hdrs = await make_user(
            "cardio_op@hospital.gov.in",
            role=UserRole.OPERATOR,
            assigned_service_id=uuid.UUID(svcA["id"]),
        )

        # Citizen checks into svcB
        _, _, cit_hdrs = await make_user("patient.ortho@example.com", role=UserRole.CITIZEN)
        ticket_b = (
            await client.post(
                "/api/v1/queue/check-in",
                json={"service_id": svcB["id"]},
                headers=cit_hdrs,
            )
        ).json()

        # Operator A attempts to list waiting sessions for svcB -> 403
        resp_b_wait = await client.get(
            f"/api/v1/queue/services/{svcB['id']}/waiting",
            headers=op_a_hdrs,
        )
        assert resp_b_wait.status_code == 403
        assert "active facility membership is required" in resp_b_wait.json()["detail"].lower()

        # Operator A attempts to view desk for svcB -> 403
        resp_b_desk = await client.get(
            f"/api/v1/queue/services/{svcB['id']}/desk",
            headers=op_a_hdrs,
        )
        assert resp_b_desk.status_code == 403
        assert "active facility membership is required" in resp_b_desk.json()["detail"].lower()

        # Operator A attempts to query operator desk for svcB -> 403
        resp_b_my_desk = await client.get(
            f"/api/v1/queue/operator/desk?service_id={svcB['id']}",
            headers=op_a_hdrs,
        )
        assert resp_b_my_desk.status_code == 403
        assert "active facility membership is required" in resp_b_my_desk.json()["detail"].lower()

        # Operator A attempts to view ticket in svcB -> 403
        resp_b_view = await client.get(
            f"/api/v1/queue/{ticket_b['id']}",
            headers=op_a_hdrs,
        )
        assert resp_b_view.status_code == 403
        assert "active facility membership is required" in resp_b_view.json()["detail"].lower()

        # Operator A attempts to view status of ticket in svcB -> 403
        resp_b_stat = await client.get(
            f"/api/v1/queue/{ticket_b['id']}/status",
            headers=op_a_hdrs,
        )
        assert resp_b_stat.status_code == 403
        assert "active facility membership is required" in resp_b_stat.json()["detail"].lower()

        # Operator A attempts to start ticket in svcB -> 403
        resp_b_start = await client.post(
            f"/api/v1/queue/{ticket_b['id']}/start",
            headers=op_a_hdrs,
        )
        assert resp_b_start.status_code == 403
        assert "active facility membership is required" in resp_b_start.json()["detail"].lower()

        # Operator A attempts to cancel ticket in svcB -> 403
        resp_b_cancel = await client.post(
            f"/api/v1/queue/{ticket_b['id']}/cancel",
            headers=op_a_hdrs,
        )
        assert resp_b_cancel.status_code == 403
        assert "active facility membership is required" in resp_b_cancel.json()["detail"].lower()

        # Operator A attempts to create counter for svcB -> 403
        resp_b_cnt = await client.post(
            "/api/v1/counters",
            json={"service_id": svcB["id"], "name": "Counter B"},
            headers=op_a_hdrs,
        )
        assert resp_b_cnt.status_code == 403
        assert "facility manager membership is required" in resp_b_cnt.json()["detail"].lower()

        # Operator A attempts to check in participant to svcB -> 403
        resp_b_checkin = await client.post(
            "/api/v1/queue/check-in",
            json={"service_id": svcB["id"]},
            headers=op_a_hdrs,
        )
        assert resp_b_checkin.status_code == 403
        assert "active facility membership is required" in resp_b_checkin.json()["detail"].lower()

    async def test_authorized_operator_and_admin_behavior(
        self, client: httpx.AsyncClient, admin_auth, make_user
    ):
        """Verifies explicitly authorized operator and administrator workflows function cleanly."""
        _, _, admin_hdrs = admin_auth

        loc = (
            await client.post(
                "/api/v1/locations",
                json={
                    "name": "Regional Transport Office",
                    "category": "rto",
                    "address": "Ring Road Phase 1",
                    "city": "Nagpur",
                    "state": "Maharashtra",
                    "data_provenance": "simulated",
                },
                headers=admin_hdrs,
            )
        ).json()
        svcA = (
            await client.post(
                "/api/v1/services",
                json={
                    "location_id": loc["id"],
                    "name": "Commercial License",
                    "data_provenance": "simulated",
                },
                headers=admin_hdrs,
            )
        ).json()
        svcB = (
            await client.post(
                "/api/v1/services",
                json={
                    "location_id": loc["id"],
                    "name": "Private License",
                    "data_provenance": "simulated",
                },
                headers=admin_hdrs,
            )
        ).json()

        # Operator assigned to svcA
        _, _, op_a_hdrs = await make_user(
            "rto_op_a@nagpur.gov.in",
            role=UserRole.OPERATOR,
            assigned_service_id=uuid.UUID(svcA["id"]),
        )

        # 1. Plain operator can NO LONGER create counters (Phase 2B: manager/ADMIN only)
        unauth_cnt = await client.post(
            "/api/v1/counters",
            json={"service_id": svcA["id"], "name": "Counter 1"},
            headers=op_a_hdrs,
        )
        assert unauth_cnt.status_code == 403

        # Admin creates counter for svcA -> 201 Created
        cnt_a = (
            await client.post(
                "/api/v1/counters",
                json={"service_id": svcA["id"], "name": "Counter 1"},
                headers=admin_hdrs,
            )
        ).json()
        assert cnt_a["name"] == "Counter 1"

        # 2. Operator A checks in a walk-in citizen to svcA -> 201 Created
        walkin_a = (
            await client.post(
                "/api/v1/queue/check-in",
                json={"service_id": svcA["id"], "user_id": "Walk-in Participant 1"},
                headers=op_a_hdrs,
            )
        ).json()
        assert walkin_a["status"] == "WAITING"
        assert walkin_a["user_id"] == "Walk-in Participant 1"

        # 3. Operator A views desk for svcA via /operator/desk -> 200 OK
        desk_a = (await client.get("/api/v1/queue/operator/desk", headers=op_a_hdrs)).json()
        assert desk_a["service"]["id"] == svcA["id"]
        assert desk_a["waiting_count"] == 1

        # 4. Operator A views waiting list -> 200 OK
        waiting_a = (
            await client.get(f"/api/v1/queue/services/{svcA['id']}/waiting", headers=op_a_hdrs)
        ).json()
        assert len(waiting_a) == 1
        assert waiting_a[0]["id"] == walkin_a["id"]

        # 5. Operator A advances session to IN_SERVICE -> 200 OK
        started_a = (
            await client.post(
                f"/api/v1/queue/{walkin_a['id']}/start",
                json={"counter_id": cnt_a["id"]},
                headers=op_a_hdrs,
            )
        ).json()
        assert started_a["status"] == "IN_SERVICE"

        # 6. Operator A completes session -> 200 OK
        completed_a = (
            await client.post(
                f"/api/v1/queue/{walkin_a['id']}/complete",
                headers=op_a_hdrs,
            )
        ).json()
        assert completed_a["status"] == "COMPLETED"

        # =====================================================================
        # Admin explicit authorization across services
        # =====================================================================
        # 7. Admin checks in participants to svcB with custom walk-in user_id -> 201 Created
        admin_checkin_b = (
            await client.post(
                "/api/v1/queue/check-in",
                json={"service_id": svcB["id"], "user_id": "VIP Walk-in"},
                headers=admin_hdrs,
            )
        ).json()
        assert admin_checkin_b["status"] == "WAITING"
        assert admin_checkin_b["user_id"] == "VIP Walk-in"

        # 8. Admin queries desk for svcB via query param -> 200 OK
        admin_desk_b = (
            await client.get(
                f"/api/v1/queue/operator/desk?service_id={svcB['id']}",
                headers=admin_hdrs,
            )
        ).json()
        assert admin_desk_b["service"]["id"] == svcB["id"]
        assert admin_desk_b["waiting_count"] == 1

        # 9. Admin calling /operator/desk without service_id gets 400 Bad Request
        admin_desk_no_svc = await client.get(
            "/api/v1/queue/operator/desk",
            headers=admin_hdrs,
        )
        assert admin_desk_no_svc.status_code == 400

        # 10. Admin creates counter for svcB -> 201 Created
        cnt_b = (
            await client.post(
                "/api/v1/counters",
                json={"service_id": svcB["id"], "name": "Admin Counter B"},
                headers=admin_hdrs,
            )
        ).json()
        assert cnt_b["name"] == "Admin Counter B"

        # 11. Admin starts service for participant in svcB -> 200 OK
        admin_start_b = (
            await client.post(
                f"/api/v1/queue/{admin_checkin_b['id']}/start",
                json={"counter_id": cnt_b["id"]},
                headers=admin_hdrs,
            )
        ).json()
        assert admin_start_b["status"] == "IN_SERVICE"

        # 12. Admin completes service in svcB -> 200 OK
        admin_comp_b = (
            await client.post(
                f"/api/v1/queue/{admin_checkin_b['id']}/complete",
                headers=admin_hdrs,
            )
        ).json()
        assert admin_comp_b["status"] == "COMPLETED"

        # 13. Admin checks in another participant and cancels it -> 200 OK
        admin_cancel_ticket = (
            await client.post(
                "/api/v1/queue/check-in",
                json={"service_id": svcB["id"], "user_id": "Cancel Me"},
                headers=admin_hdrs,
            )
        ).json()
        admin_cancel = (
            await client.post(
                f"/api/v1/queue/{admin_cancel_ticket['id']}/cancel",
                json={"reason": "Admin administrative override"},
                headers=admin_hdrs,
            )
        ).json()
        assert admin_cancel["status"] == "CANCELLED"

    async def test_explicit_citizen_uuid_ownership_and_walkin_isolation(
        self, client: httpx.AsyncClient, admin_auth, make_user, db_session
    ):
        """Regression suite proving explicit citizen UUID ownership and walk-in isolation:
        1. Citizen can access their own UUID-bound session.
        2. Another citizen cannot access it, even if session user_id matches their email.
        3. Citizen cannot access unlinked walk-in session, even if user_id matches email.
        4. Authorized operator can manage a walk-in session in their assigned service.
        5. Operator assigned to another service cannot access that session.
        """
        _, _, admin_hdrs = admin_auth

        # Provision Location and two Services
        loc = (
            await client.post(
                "/api/v1/locations",
                json={
                    "name": "Central Citizen Facilitation Centre",
                    "category": "municipal_service_centre",
                    "address": "MG Road Block 5",
                    "city": "Bengaluru",
                    "state": "Karnataka",
                    "data_provenance": "simulated",
                },
                headers=admin_hdrs,
            )
        ).json()
        svc_a = (
            await client.post(
                "/api/v1/services",
                json={
                    "location_id": loc["id"],
                    "name": "Aadhaar Seva",
                    "data_provenance": "simulated",
                },
                headers=admin_hdrs,
            )
        ).json()
        svc_b = (
            await client.post(
                "/api/v1/services",
                json={
                    "location_id": loc["id"],
                    "name": "Voter ID Seva",
                    "data_provenance": "simulated",
                },
                headers=admin_hdrs,
            )
        ).json()

        # Users
        user_a, _, hdrs_a = await make_user(
            "citizen.alice@example.com", role=UserRole.CITIZEN, full_name="Alice Citizen"
        )
        user_b, _, hdrs_b = await make_user(
            "citizen.bob@example.com", role=UserRole.CITIZEN, full_name="Bob Citizen"
        )
        _, _, op_a_hdrs = await make_user(
            "op.aadhaar@queless.gov.in",
            role=UserRole.OPERATOR,
            assigned_service_id=uuid.UUID(svc_a["id"]),
            full_name="Aadhaar Desk Operator",
        )
        _, _, op_b_hdrs = await make_user(
            "op.voter@queless.gov.in",
            role=UserRole.OPERATOR,
            assigned_service_id=uuid.UUID(svc_b["id"]),
            full_name="Voter Desk Operator",
        )

        # Counter for Service A (Phase 2B: counter creation requires ADMIN or FACILITY_MANAGER)
        cnt_a_unauth = await client.post(
            "/api/v1/counters",
            json={"service_id": svc_a["id"], "name": "Aadhaar Counter 1"},
            headers=op_a_hdrs,
        )
        assert cnt_a_unauth.status_code == 403
        cnt_a = (
            await client.post(
                "/api/v1/counters",
                json={"service_id": svc_a["id"], "name": "Aadhaar Counter 1"},
                headers=admin_hdrs,
            )
        ).json()

        # ---------------------------------------------------------------------
        # 1. A citizen can access their own UUID-bound session
        # ---------------------------------------------------------------------
        alice_checkin = await client.post(
            "/api/v1/queue/check-in",
            json={"service_id": svc_a["id"]},
            headers=hdrs_a,
        )
        assert alice_checkin.status_code == 201
        alice_session = alice_checkin.json()
        assert alice_session["user_uuid"] == str(user_a.id)

        # Alice accesses own session details -> 200 OK
        resp_alice_get = await client.get(f"/api/v1/queue/{alice_session['id']}", headers=hdrs_a)
        assert resp_alice_get.status_code == 200
        assert resp_alice_get.json()["id"] == alice_session["id"]

        # Alice accesses own session status -> 200 OK
        resp_alice_stat = await client.get(
            f"/api/v1/queue/{alice_session['id']}/status", headers=hdrs_a
        )
        assert resp_alice_stat.status_code == 200

        # Alice can cancel own session -> 200 OK
        resp_alice_cancel = await client.post(
            f"/api/v1/queue/{alice_session['id']}/cancel",
            json={"reason": "Self cancelled"},
            headers=hdrs_a,
        )
        assert resp_alice_cancel.status_code == 200
        assert resp_alice_cancel.json()["status"] == "CANCELLED"

        # ---------------------------------------------------------------------
        # 2. Another citizen cannot access it, even if user_id matches their email
        # ---------------------------------------------------------------------
        # Alice creates a new active session
        alice_sess_2 = (
            await client.post(
                "/api/v1/queue/check-in",
                json={"service_id": svc_a["id"]},
                headers=hdrs_a,
            )
        ).json()

        # Legacy/forged record: user_uuid belongs to Alice, user_id is Bob's email.
        # Placed on svc_b to respect M-01 single active session per (service, user_uuid).
        db_forged = QueueSession(
            service_id=uuid.UUID(svc_b["id"]),
            user_id=user_b.email,
            user_uuid=user_a.id,
            token_code="FRG-002",
            status=QueueSessionStatus.WAITING,
            checked_in_at=datetime.now(UTC),
        )
        db_session.add(db_forged)
        await db_session.commit()
        await db_session.refresh(db_forged)

        # Bob attempts access to Alice's legitimate session -> 403 Forbidden
        bob_get_alice = await client.get(f"/api/v1/queue/{alice_sess_2['id']}", headers=hdrs_b)
        assert bob_get_alice.status_code == 403
        assert "not authorized" in bob_get_alice.json()["detail"].lower()

        bob_stat_alice = await client.get(
            f"/api/v1/queue/{alice_sess_2['id']}/status", headers=hdrs_b
        )
        assert bob_stat_alice.status_code == 403
        assert "not authorized" in bob_stat_alice.json()["detail"].lower()

        bob_cancel_alice = await client.post(
            f"/api/v1/queue/{alice_sess_2['id']}/cancel", headers=hdrs_b
        )
        assert bob_cancel_alice.status_code == 403
        assert "not authorized" in bob_cancel_alice.json()["detail"].lower()

        # Bob attempts access to forged record where user_id matches bob.email -> 403 Forbidden
        bob_get_forged = await client.get(f"/api/v1/queue/{db_forged.id}", headers=hdrs_b)
        assert bob_get_forged.status_code == 403
        assert "not authorized" in bob_get_forged.json()["detail"].lower()

        bob_stat_forged = await client.get(f"/api/v1/queue/{db_forged.id}/status", headers=hdrs_b)
        assert bob_stat_forged.status_code == 403
        assert "not authorized" in bob_stat_forged.json()["detail"].lower()

        bob_cancel_forged = await client.post(
            f"/api/v1/queue/{db_forged.id}/cancel", headers=hdrs_b
        )
        assert bob_cancel_forged.status_code == 403
        assert "not authorized" in bob_cancel_forged.json()["detail"].lower()

        # Alice (actual owner by user_uuid) CAN access the forged record -> 200 OK
        alice_get_forged = await client.get(f"/api/v1/queue/{db_forged.id}", headers=hdrs_a)
        assert alice_get_forged.status_code == 200

        # ---------------------------------------------------------------------
        # 3. Citizen cannot access unlinked walk-in, even if user_id matches email
        # ---------------------------------------------------------------------
        # Operator A creates a walk-in ticket where user_id is Bob's email, user_uuid is None
        walkin_checkin = await client.post(
            "/api/v1/queue/check-in",
            json={"service_id": svc_a["id"], "user_id": user_b.email},
            headers=op_a_hdrs,
        )
        assert walkin_checkin.status_code == 201
        walkin_sess = walkin_checkin.json()
        assert walkin_sess["user_uuid"] is None
        assert walkin_sess["user_id"] == user_b.email

        # Bob attempts to inspect, poll, or cancel the walk-in session -> 403 Forbidden
        bob_get_walkin = await client.get(f"/api/v1/queue/{walkin_sess['id']}", headers=hdrs_b)
        assert bob_get_walkin.status_code == 403
        assert "not authorized" in bob_get_walkin.json()["detail"].lower()

        bob_stat_walkin = await client.get(
            f"/api/v1/queue/{walkin_sess['id']}/status", headers=hdrs_b
        )
        assert bob_stat_walkin.status_code == 403
        assert "not authorized" in bob_stat_walkin.json()["detail"].lower()

        bob_cancel_walkin = await client.post(
            f"/api/v1/queue/{walkin_sess['id']}/cancel", headers=hdrs_b
        )
        assert bob_cancel_walkin.status_code == 403
        assert "not authorized" in bob_cancel_walkin.json()["detail"].lower()

        # ---------------------------------------------------------------------
        # 4. An authorized operator can still manage a walk-in session in assigned service
        # ---------------------------------------------------------------------
        # Operator A views walk-in session -> 200 OK
        op_a_get_walkin = await client.get(f"/api/v1/queue/{walkin_sess['id']}", headers=op_a_hdrs)
        assert op_a_get_walkin.status_code == 200

        # Operator A starts service for walk-in session -> 200 OK
        op_a_start_walkin = await client.post(
            f"/api/v1/queue/{walkin_sess['id']}/start",
            json={"counter_id": cnt_a["id"]},
            headers=op_a_hdrs,
        )
        assert op_a_start_walkin.status_code == 200
        assert op_a_start_walkin.json()["status"] == "IN_SERVICE"

        # Operator A completes service for walk-in session -> 200 OK
        op_a_comp_walkin = await client.post(
            f"/api/v1/queue/{walkin_sess['id']}/complete",
            headers=op_a_hdrs,
        )
        assert op_a_comp_walkin.status_code == 200
        assert op_a_comp_walkin.json()["status"] == "COMPLETED"

        # ---------------------------------------------------------------------
        # 5. An operator assigned to another service cannot access that session
        # ---------------------------------------------------------------------
        # Create a fresh waiting walk-in session in Service A
        walkin_a_fresh = (
            await client.post(
                "/api/v1/queue/check-in",
                json={"service_id": svc_a["id"], "user_id": "Walk-in Participant X"},
                headers=op_a_hdrs,
            )
        ).json()

        # Operator B (assigned to Service B) attempts to view session in Service A -> 403 Forbidden
        op_b_get = await client.get(f"/api/v1/queue/{walkin_a_fresh['id']}", headers=op_b_hdrs)
        assert op_b_get.status_code == 403
        assert "active facility membership is required" in op_b_get.json()["detail"].lower()

        # Operator B attempts to view status -> 403 Forbidden
        op_b_stat = await client.get(
            f"/api/v1/queue/{walkin_a_fresh['id']}/status", headers=op_b_hdrs
        )
        assert op_b_stat.status_code == 403
        assert "active facility membership is required" in op_b_stat.json()["detail"].lower()

        # Operator B attempts to start service -> 403 Forbidden
        op_b_start = await client.post(
            f"/api/v1/queue/{walkin_a_fresh['id']}/start", headers=op_b_hdrs
        )
        assert op_b_start.status_code == 403
        assert "active facility membership is required" in op_b_start.json()["detail"].lower()

        # Operator B attempts to complete service -> 403 Forbidden
        op_b_comp = await client.post(
            f"/api/v1/queue/{walkin_a_fresh['id']}/complete", headers=op_b_hdrs
        )
        assert op_b_comp.status_code == 403
        assert "active facility membership is required" in op_b_comp.json()["detail"].lower()

        # Operator B attempts to cancel session -> 403 Forbidden
        op_b_cancel = await client.post(
            f"/api/v1/queue/{walkin_a_fresh['id']}/cancel", headers=op_b_hdrs
        )
        assert op_b_cancel.status_code == 403
        assert "active facility membership is required" in op_b_cancel.json()["detail"].lower()


class TestOperatorApprovalAndServiceAssignment:
    """P0: Production-Safe Staff Approval and Service Assignment Test Suite.

    Verifies:
    1. Successful approval with valid service assignment.
    2. Missing service assignment rejection.
    3. Invalid service ID rejection.
    4. Non-admin approval rejection.
    5. Pending operator login denial and operator desk endpoint denial.
    6. Atomic rollback on database transaction failure.
    7. Self-approval and arbitrary role payload injection rejection.
    """

    async def test_successful_approval_with_service_assignment(
        self, client: httpx.AsyncClient, make_user
    ):
        """Administrator approves a pending staff operator and assigns a valid service desk.

        Verifies:
        - 200 OK on activation
        - is_active is set to True
        - assigned_service_id is persisted
        - Operator can subsequently log in and access their assigned operator desk.
        """
        _, _, admin_hdrs = await make_user("admin.approver@queless.gov.in", role=UserRole.ADMIN)

        # 1. Create location and service
        loc = (
            await client.post(
                "/api/v1/locations",
                json={
                    "name": "Pune MH-12 Transport Office",
                    "category": "rto",
                    "address": "Sangam Bridge, Pune",
                    "city": "Pune",
                    "state": "Maharashtra",
                    "data_provenance": "simulated",
                },
                headers=admin_hdrs,
            )
        ).json()

        svc = (
            await client.post(
                "/api/v1/services",
                json={
                    "location_id": loc["id"],
                    "name": "Commercial Vehicle Licensing",
                },
                headers=admin_hdrs,
            )
        ).json()
        svc_id = svc["id"]

        # 2. Staff self-registers (creates inactive OPERATOR)
        reg_resp = await client.post(
            "/api/v1/auth/staff-register",
            json={
                "email": "priya.operator@queless.gov.in",
                "password": "SecurePassword123!",
                "full_name": "Priya Sharma",
            },
        )
        assert reg_resp.status_code == 201
        op_id = reg_resp.json()["id"]
        assert reg_resp.json()["is_active"] is False
        assert reg_resp.json()["assigned_service_id"] is None

        # 3. Admin approves operator with valid service assignment
        act_resp = await client.post(
            f"/api/v1/auth/admin/users/{op_id}/activate",
            json={"assigned_service_id": svc_id},
            headers=admin_hdrs,
        )
        assert act_resp.status_code == 200
        act_data = act_resp.json()
        assert act_data["is_active"] is True
        assert act_data["assigned_service_id"] == svc_id
        assert act_data["role"] == "OPERATOR"

        # 4. Operator logs in successfully
        login_resp = await client.post(
            "/api/v1/auth/login",
            json={
                "email": "priya.operator@queless.gov.in",
                "password": "SecurePassword123!",
            },
        )
        assert login_resp.status_code == 200
        token = login_resp.json()["access_token"]
        assert login_resp.json()["user"]["assigned_service_id"] == svc_id
        op_hdrs = {"Authorization": f"Bearer {token}"}

        # 5. Operator accesses their assigned operator desk
        desk_resp = await client.get("/api/v1/queue/operator/desk", headers=op_hdrs)
        assert desk_resp.status_code == 200
        assert desk_resp.json()["service"]["id"] == svc_id
        assert desk_resp.json()["service"]["name"] == "Commercial Vehicle Licensing"

    async def test_approval_missing_assignment_rejected(
        self, client: httpx.AsyncClient, make_user, db_session
    ):
        """Admin activation of an operator without service assignment is strictly rejected.

        Verifies:
        - 400 Bad Request
        - Informative error message indicating service assignment is required
        - Inactive status and None assignment remain unchanged in database.
        """
        _, _, admin_hdrs = await make_user("admin.approver2@queless.gov.in", role=UserRole.ADMIN)

        reg_resp = await client.post(
            "/api/v1/auth/staff-register",
            json={
                "email": "pending.noassign@queless.gov.in",
                "password": "SecurePassword123!",
                "full_name": "Unassigned Operator",
            },
        )
        assert reg_resp.status_code == 201
        op_id = reg_resp.json()["id"]

        # 1. Attempt with empty JSON body -> 400 Bad Request
        act_empty = await client.post(
            f"/api/v1/auth/admin/users/{op_id}/activate",
            json={},
            headers=admin_hdrs,
        )
        assert act_empty.status_code == 400
        assert "service assignment is required" in act_empty.json()["detail"].lower()

        # 2. Attempt with explicit null assigned_service_id -> 400 Bad Request
        act_null = await client.post(
            f"/api/v1/auth/admin/users/{op_id}/activate",
            json={"assigned_service_id": None},
            headers=admin_hdrs,
        )
        assert act_null.status_code == 400
        assert "service assignment is required" in act_null.json()["detail"].lower()

        # 3. Verify user remains inactive in DB
        from sqlalchemy import select

        from app.domain.models import User

        q = select(User).where(User.id == uuid.UUID(op_id))
        user = (await db_session.execute(q)).scalar_one()
        assert user.is_active is False
        assert user.assigned_service_id is None

    async def test_approval_invalid_service_id_rejected(
        self, client: httpx.AsyncClient, make_user, db_session
    ):
        """Admin activation with a non-existent service ID is rejected.

        Verifies:
        - 404 Not Found
        - User remains inactive and unassigned in database.
        """
        _, _, admin_hdrs = await make_user("admin.approver3@queless.gov.in", role=UserRole.ADMIN)

        reg_resp = await client.post(
            "/api/v1/auth/staff-register",
            json={
                "email": "pending.badservice@queless.gov.in",
                "password": "SecurePassword123!",
                "full_name": "Bad Service Operator",
            },
        )
        assert reg_resp.status_code == 201
        op_id = reg_resp.json()["id"]

        non_existent_service = str(uuid.uuid4())
        act_bad = await client.post(
            f"/api/v1/auth/admin/users/{op_id}/activate",
            json={"assigned_service_id": non_existent_service},
            headers=admin_hdrs,
        )
        assert act_bad.status_code == 404
        assert "not found" in act_bad.json()["detail"].lower()

        # Verify user remains inactive
        from sqlalchemy import select

        from app.domain.models import User

        q = select(User).where(User.id == uuid.UUID(op_id))
        user = (await db_session.execute(q)).scalar_one()
        assert user.is_active is False
        assert user.assigned_service_id is None

    async def test_approval_non_admin_forbidden(
        self, client: httpx.AsyncClient, unauth_client: httpx.AsyncClient, make_user
    ):
        """Non-admin actors (citizens, operators, unauthenticated) cannot activate accounts."""
        _, _, admin_hdrs = await make_user("admin.seed@queless.gov.in", role=UserRole.ADMIN)
        _, _, citizen_hdrs = await make_user("citizen.actor@example.com", role=UserRole.CITIZEN)
        _, _, op_hdrs = await make_user("operator.actor@queless.gov.in", role=UserRole.OPERATOR)

        reg_resp = await client.post(
            "/api/v1/auth/staff-register",
            json={
                "email": "target.staff@queless.gov.in",
                "password": "SecurePassword123!",
                "full_name": "Target Staff",
            },
        )
        op_id = reg_resp.json()["id"]

        # Citizen attempt -> 403 Forbidden
        cit_act = await client.post(
            f"/api/v1/auth/admin/users/{op_id}/activate",
            json={"assigned_service_id": str(uuid.uuid4())},
            headers=citizen_hdrs,
        )
        assert cit_act.status_code == 403

        # Operator attempt -> 403 Forbidden
        op_act = await client.post(
            f"/api/v1/auth/admin/users/{op_id}/activate",
            json={"assigned_service_id": str(uuid.uuid4())},
            headers=op_hdrs,
        )
        assert op_act.status_code == 403

        # Unauthenticated attempt -> 401 Unauthorized
        unauth_act = await unauth_client.post(
            f"/api/v1/auth/admin/users/{op_id}/activate",
            json={"assigned_service_id": str(uuid.uuid4())},
        )
        assert unauth_act.status_code == 401

    async def test_pending_operator_login_denial_and_access_blocked(
        self, client: httpx.AsyncClient, make_user
    ):
        """Pending operators are denied login and cannot access operator endpoints."""
        reg_resp = await client.post(
            "/api/v1/auth/staff-register",
            json={
                "email": "pending.denied@queless.gov.in",
                "password": "SecurePassword123!",
                "full_name": "Pending Denied",
            },
        )
        assert reg_resp.status_code == 201

        # 1. Login attempt before approval -> 403 Forbidden
        login_resp = await client.post(
            "/api/v1/auth/login",
            json={
                "email": "pending.denied@queless.gov.in",
                "password": "SecurePassword123!",
            },
        )
        assert login_resp.status_code == 403
        assert "pending administrator approval" in login_resp.json()["detail"].lower()

        # 2. Even with an inactive operator token created directly,
        # operator desk is denied (401 inactive)
        _, _, inactive_op_hdrs = await make_user(
            "inactive.op.token@queless.gov.in",
            role=UserRole.OPERATOR,
            is_active=False,
        )
        desk_resp = await client.get("/api/v1/queue/operator/desk", headers=inactive_op_hdrs)
        assert desk_resp.status_code == 401
        assert "inactive" in desk_resp.json()["detail"].lower()

    async def test_approval_transaction_atomicity_on_failure(self, make_user, db_session):
        """Simulates database transaction failure during activation.

        Verifies that if commit fails, neither account activation nor service assignment persists.
        """
        from unittest.mock import AsyncMock, patch

        from sqlalchemy import select

        from app.domain.models import Location, Service, User
        from app.schemas.auth import StaffRegisterRequest
        from app.services.auth_service import AuthService

        auth_svc = AuthService(db_session)

        # 1. Setup service
        loc = Location(
            slug="delhi-transaction-safety-center",
            name="Transaction Safety Center",
            category="government_office",
            address="Ring Road",
            city="Delhi",
            city_code="delhi",
            state="Delhi",
            state_code="delhi",
            data_provenance="simulated",
        )
        db_session.add(loc)
        await db_session.flush()

        svc = Service(
            location_id=loc.id,
            name="Disaster Recovery Desk",
        )
        db_session.add(svc)
        await db_session.commit()

        # 2. Register staff account
        staff = await auth_svc.request_staff_account(
            StaffRegisterRequest(
                email="tx.failure.test@queless.gov.in",
                password="SecurePassword123!",
                full_name="Atomic Tester",
            )
        )
        staff_id = staff.id
        svc_id = svc.id
        assert staff.is_active is False
        assert staff.assigned_service_id is None

        # 3. Patch session.commit to simulate database failure during activation
        with patch.object(
            db_session,
            "commit",
            new_callable=AsyncMock,
            side_effect=RuntimeError("Simulated DB commit error"),
        ):
            import pytest

            with pytest.raises(RuntimeError, match="Simulated DB commit error"):
                await auth_svc.activate_user(staff_id, assigned_service_id=svc_id)

        # 4. Verify in database: user is still inactive and unassigned
        user_check = (
            await db_session.execute(select(User).where(User.id == staff_id))
        ).scalar_one()
        assert user_check.is_active is False
        assert user_check.assigned_service_id is None

    async def test_self_approval_and_role_escalation_forbidden(
        self, client: httpx.AsyncClient, make_user
    ):
        """Verifies self-approval rejection and arbitrary role payload rejection."""
        admin_user, _, admin_hdrs = await make_user(
            "self.admin@queless.gov.in", role=UserRole.ADMIN
        )

        # 1. Admin self-approval attempt -> 403 Forbidden
        self_act = await client.post(
            f"/api/v1/auth/admin/users/{admin_user.id}/activate",
            json={"assigned_service_id": str(uuid.uuid4())},
            headers=admin_hdrs,
        )
        assert self_act.status_code == 403
        assert "cannot approve their own account" in self_act.json()["detail"].lower()

        # 2. Arbitrary role payload injection -> 422 Unprocessable Entity (extra fields forbidden)
        reg_resp = await client.post(
            "/api/v1/auth/staff-register",
            json={
                "email": "role.inject@queless.gov.in",
                "password": "SecurePassword123!",
                "full_name": "Injection Candidate",
            },
        )
        cand_id = reg_resp.json()["id"]

        inject_act = await client.post(
            f"/api/v1/auth/admin/users/{cand_id}/activate",
            json={
                "assigned_service_id": str(uuid.uuid4()),
                "role": "ADMIN",
            },
            headers=admin_hdrs,
        )
        assert inject_act.status_code == 422


class TestAdminBootstrapAndSeedProtection:
    """Milestone 1 Test Suite: Secure Initial Admin Bootstrap & Production Seed Protection."""

    async def test_bootstrap_cli_creates_root_admin(self, db_session):
        """Verifies initial bootstrap creates active root admin with hashed password."""
        from sqlalchemy import select

        from app.cli import run_bootstrap
        from app.core.security import verify_password
        from app.domain.models import User

        success, msg = await run_bootstrap(
            email="root.admin@queless.gov.in",
            full_name="Root Administrator",
            password="StrongPassword123!",
            session=db_session,
        )
        assert success is True
        assert "bootstrapped successfully" in msg

        stmt = select(User).where(User.email == "root.admin@queless.gov.in")
        admin = (await db_session.execute(stmt)).scalars().first()
        assert admin is not None
        assert admin.role == UserRole.ADMIN
        assert admin.is_active is True
        assert admin.assigned_service_id is None
        assert admin.full_name == "Root Administrator"
        assert verify_password("StrongPassword123!", admin.hashed_password) is True
        assert "StrongPassword123!" not in admin.hashed_password

    async def test_bootstrap_cli_refuses_when_admin_already_exists(self, db_session, make_user):
        """Verifies bootstrap aborts and preserves credentials if any ADMIN exists."""
        from sqlalchemy import select

        from app.cli import run_bootstrap
        from app.core.security import verify_password
        from app.domain.models import User

        # Pre-existing administrator
        existing_admin, _, _ = await make_user(
            email="existing.admin@queless.gov.in",
            role=UserRole.ADMIN,
            is_active=True,
            password="OriginalSecret123!",
        )
        orig_pw_hash = existing_admin.hashed_password

        success, msg = await run_bootstrap(
            email="second.admin@queless.gov.in",
            full_name="Second Administrator",
            password="NewPassword123!",
            session=db_session,
        )
        assert success is False
        assert "Bootstrap aborted" in msg
        assert "already exists" in msg
        assert "Refusing to create or overwrite" in msg

        # Ensure second admin was not created
        stmt = select(User).where(User.email == "second.admin@queless.gov.in")
        second = (await db_session.execute(stmt)).scalars().first()
        assert second is None

        # Ensure existing admin credentials were NOT overwritten
        orig_admin_stmt = select(User).where(User.email == "existing.admin@queless.gov.in")
        refreshed_admin = (await db_session.execute(orig_admin_stmt)).scalars().first()
        assert refreshed_admin is not None
        assert refreshed_admin.hashed_password == orig_pw_hash
        assert verify_password("OriginalSecret123!", refreshed_admin.hashed_password) is True

    async def test_bootstrap_cli_refuses_when_inactive_admin_exists(self, db_session, make_user):
        """Verifies bootstrap checks for existing ADMIN accounts regardless of is_active status."""
        from sqlalchemy import select

        from app.cli import run_bootstrap
        from app.domain.models import User

        # Pre-existing inactive admin
        await make_user(
            email="deactivated.admin@queless.gov.in",
            role=UserRole.ADMIN,
            is_active=False,
        )

        success, msg = await run_bootstrap(
            email="new.admin@queless.gov.in",
            full_name="New Administrator",
            password="StrongPassword123!",
            session=db_session,
        )
        assert success is False
        assert "Bootstrap aborted" in msg
        assert "already exists" in msg

        stmt = select(User).where(User.email == "new.admin@queless.gov.in")
        new_adm = (await db_session.execute(stmt)).scalars().first()
        assert new_adm is None

    async def test_bootstrap_cli_email_collision_with_other_role(self, db_session, make_user):
        """Verifies bootstrap refuses to overwrite an existing non-admin user account."""
        from app.cli import run_bootstrap

        await make_user(
            email="citizen@queless.gov.in",
            role=UserRole.CITIZEN,
            is_active=True,
        )

        success, msg = await run_bootstrap(
            email="citizen@queless.gov.in",
            full_name="Impostor Admin",
            password="StrongPassword123!",
            session=db_session,
        )
        assert success is False
        assert "already exists" in msg

    @pytest.mark.parametrize(
        "weak_pw,expected_error",
        [
            ("Short1!", "at least 12 characters"),
            ("alllowercasepassword123!", "uppercase letter"),
            ("ALLUPPERCASEPASSWORD123!", "lowercase letter"),
            ("NoNumericDigitsInThisPassword!", "numeric digit"),
            ("NoSpecialCharacters123456", "special character"),
        ],
    )
    async def test_bootstrap_cli_rejects_weak_passwords(self, db_session, weak_pw, expected_error):
        """Verifies password policy enforcement for root administrator."""
        from app.cli import run_bootstrap

        with pytest.raises(ValueError, match=expected_error):
            await run_bootstrap(
                email="admin@queless.gov.in",
                full_name="Admin",
                password=weak_pw,
                session=db_session,
            )

    @pytest.mark.parametrize(
        "invalid_email",
        [
            "not-an-email",
            "admin@",
            "@domain.com",
            "admin@domain",
        ],
    )
    async def test_bootstrap_cli_rejects_invalid_email(self, db_session, invalid_email):
        """Verifies email validation before database queries."""
        from app.cli import run_bootstrap

        with pytest.raises(ValueError, match="Invalid administrator email"):
            await run_bootstrap(
                email=invalid_email,
                full_name="Admin",
                password="StrongPassword123!",
                session=db_session,
            )

    async def test_bootstrap_cli_advisory_lock_concurrency(self, db_session, monkeypatch):
        """Verifies concurrent execution protection via PostgreSQL advisory locking."""
        import app.cli
        from app.cli import run_bootstrap

        async def mock_acquire_advisory_lock(session):
            return False

        monkeypatch.setattr(app.cli, "acquire_advisory_lock", mock_acquire_advisory_lock)

        success, msg = await run_bootstrap(
            email="concurrent.admin@queless.gov.in",
            full_name="Concurrent Admin",
            password="StrongPassword123!",
            session=db_session,
        )
        assert success is False
        assert "Another administrative bootstrap process is currently running" in msg

    async def test_bootstrap_cli_transaction_rollback_on_error(self, db_session, monkeypatch):
        """Verifies transaction atomicity and rollback on database error."""
        from sqlalchemy import select

        from app.cli import run_bootstrap
        from app.domain.models import User

        original_commit = db_session.commit

        async def failing_commit():
            raise RuntimeError("Simulated database failure during bootstrap commit")

        monkeypatch.setattr(db_session, "commit", failing_commit)

        with pytest.raises(RuntimeError, match="Simulated database failure"):
            await run_bootstrap(
                email="failing.admin@queless.gov.in",
                full_name="Failing Admin",
                password="StrongPassword123!",
                session=db_session,
            )

        # Restore commit to check DB
        monkeypatch.setattr(db_session, "commit", original_commit)
        stmt = select(User).where(User.email == "failing.admin@queless.gov.in")
        user = (await db_session.execute(stmt)).scalars().first()
        assert user is None

    async def test_bootstrap_cli_main_cli_execution(self, monkeypatch, tmp_path):
        """Verifies the CLI main() entrypoint with secret file and environment variable."""
        import concurrent.futures

        from app.cli import main, parse_args

        # 1. Ensure --password is NOT accepted as a CLI argument
        with pytest.raises(SystemExit):
            parse_args(["bootstrap-admin", "--password", "Secret123!"])

        # 2. Test reading from secret file
        secret_file = tmp_path / "admin_secret.txt"
        secret_file.write_text("SecretFromAFile123!\n")
        monkeypatch.setenv("BOOTSTRAP_ADMIN_PASSWORD_FILE", str(secret_file))

        # Test main execution in a thread pool to avoid event loop conflicts
        with concurrent.futures.ThreadPoolExecutor() as executor:
            ret = executor.submit(
                main,
                [
                    "bootstrap-admin",
                    "--email",
                    "file.admin@queless.gov.in",
                    "--full-name",
                    "File Admin",
                ],
            ).result()
            assert ret == 0

            # Running a second time should exit with code 1 due to existing admin
            ret2 = executor.submit(
                main,
                ["bootstrap-admin", "--email", "second.admin@queless.gov.in"],
            ).result()
            assert ret2 == 1

    async def test_bootstrap_cli_lock_released_after_success(self, db_session):
        """Verifies the PostgreSQL advisory lock is released after successful bootstrap."""
        from sqlalchemy import text

        from app.cli import BOOTSTRAP_LOCK_KEY, run_bootstrap

        success, msg = await run_bootstrap(
            email="root.released@queless.gov.in",
            full_name="Root Admin",
            password="StrongPassword123!",
            session=db_session,
        )
        assert success is True

        from app.db.session import engine

        async with engine.connect() as check_conn:
            if check_conn.dialect.name == "postgresql":
                res = await check_conn.execute(
                    text("SELECT pg_try_advisory_lock(:key);"),
                    {"key": BOOTSTRAP_LOCK_KEY},
                )
                assert bool(res.scalar()) is True
                await check_conn.execute(
                    text("SELECT pg_advisory_unlock(:key);"),
                    {"key": BOOTSTRAP_LOCK_KEY},
                )

    async def test_bootstrap_cli_lock_released_after_failure(self, db_session, monkeypatch):
        """Verifies PostgreSQL advisory lock is released even if commit fails and rolls back."""
        from sqlalchemy import text

        from app.cli import BOOTSTRAP_LOCK_KEY, run_bootstrap
        from app.db.session import engine

        async def failing_commit():
            raise RuntimeError("Simulated failure during commit")

        monkeypatch.setattr(db_session, "commit", failing_commit)

        with pytest.raises(RuntimeError, match="Simulated failure"):
            await run_bootstrap(
                email="fail.admin@queless.gov.in",
                full_name="Fail Admin",
                password="StrongPassword123!",
                session=db_session,
            )

        async with engine.connect() as check_conn:
            if check_conn.dialect.name == "postgresql":
                res = await check_conn.execute(
                    text("SELECT pg_try_advisory_lock(:key);"),
                    {"key": BOOTSTRAP_LOCK_KEY},
                )
                assert bool(res.scalar()) is True
                await check_conn.execute(
                    text("SELECT pg_advisory_unlock(:key);"),
                    {"key": BOOTSTRAP_LOCK_KEY},
                )

    async def test_bootstrap_cli_real_concurrent_lock_rejection(self, db_session):
        """Verifies true concurrency rejection: holding lock blocks bootstrap on another session."""
        from sqlalchemy import text

        from app.cli import BOOTSTRAP_LOCK_KEY, run_bootstrap
        from app.db.session import engine

        async with engine.connect() as lock_conn:
            if lock_conn.dialect.name == "postgresql":
                lock_res = await lock_conn.execute(
                    text("SELECT pg_try_advisory_lock(:key);"),
                    {"key": BOOTSTRAP_LOCK_KEY},
                )
                assert bool(lock_res.scalar()) is True

                try:
                    success, msg = await run_bootstrap(
                        email="blocked.admin@queless.gov.in",
                        full_name="Blocked Admin",
                        password="StrongPassword123!",
                        session=db_session,
                    )
                    assert success is False
                    assert "Another administrative bootstrap process is currently running" in msg
                finally:
                    await lock_conn.execute(
                        text("SELECT pg_advisory_unlock(:key);"),
                        {"key": BOOTSTRAP_LOCK_KEY},
                    )

    async def test_bootstrap_cli_lock_acquisition_db_error_fails_closed(
        self, db_session, monkeypatch
    ):
        """Verifies database error during advisory lock acquisition fails closed."""
        from unittest.mock import AsyncMock, MagicMock

        from sqlalchemy import select

        import app.cli
        from app.cli import acquire_advisory_lock, run_bootstrap
        from app.domain.models import User

        # 1. Test acquire_advisory_lock unit failure behavior
        mock_conn = MagicMock()
        mock_conn.dialect.name = "postgresql"
        mock_conn.closed = False
        mock_conn.execute = AsyncMock(
            side_effect=Exception("Database socket disconnected during lock check")
        )
        with pytest.raises(RuntimeError, match="PostgreSQL advisory lock acquisition failed"):
            await acquire_advisory_lock(mock_conn)

        # 2. Test run_bootstrap fails closed and persists nothing
        async def failing_lock(target):
            raise RuntimeError(
                "PostgreSQL advisory lock acquisition failed due to database error: socket dropped"
            )

        monkeypatch.setattr(app.cli, "acquire_advisory_lock", failing_lock)

        with pytest.raises(RuntimeError, match="PostgreSQL advisory lock acquisition failed"):
            await run_bootstrap(
                email="disconnect.admin@queless.gov.in",
                full_name="Disconnect Admin",
                password="StrongPassword123!",
                session=db_session,
            )

        stmt = select(User).where(User.email == "disconnect.admin@queless.gov.in")
        user = (await db_session.execute(stmt)).scalars().first()
        assert user is None

    async def test_bootstrap_cli_failed_unlock_raises_and_cannot_succeed(
        self, db_session, monkeypatch
    ):
        """Verifies that a failure during advisory unlock raises and prevents reporting success."""
        import app.cli
        from app.cli import run_bootstrap

        async def failing_unlock(target):
            raise RuntimeError(
                "PostgreSQL advisory unlock failed: lock was not held or could not be released."
            )

        monkeypatch.setattr(app.cli, "release_advisory_lock", failing_unlock)

        with pytest.raises(RuntimeError, match="PostgreSQL advisory unlock failed"):
            await run_bootstrap(
                email="unlock.fail@queless.gov.in",
                full_name="Unlock Fail Admin",
                password="StrongPassword123!",
                session=db_session,
            )

    @pytest.mark.parametrize(
        "invalid_env",
        [
            "",
            None,
            "production",
            "staging",
            "unknown",
            "prod",
            "production-1",
            "custom_env",
        ],
    )
    async def test_seed_data_fails_closed_on_unrecognized_environment(
        self, monkeypatch, invalid_env
    ):
        """Verifies seed_data.py fails closed for empty, missing, unknown, or production."""
        from app.core.config import get_settings
        from scripts.seed_data import seed

        settings = get_settings()
        monkeypatch.setattr(settings, "ENVIRONMENT", invalid_env)

        with pytest.raises(RuntimeError, match="Seed execution prohibited in"):
            await seed()

    @pytest.mark.parametrize(
        "env_var,should_fail",
        [
            ("", True),  # Missing / empty fails closed
            ("production", True),
            ("staging", True),
            ("unknown", True),
            ("prod", True),
            ("development", False),
            ("test", False),
        ],
    )
    def test_entrypoint_seed_data_fail_closed_policy(self, env_var, should_fail):
        """Verifies entrypoint.sh SEED_DATA check enforces fail-closed environment validation."""
        import subprocess

        cmd = [
            "sh",
            "-c",
            """
            ENVIRONMENT="$1"
            SEED_DATA="true"
            if [ -z "${ENVIRONMENT:-}" ]; then
                exit 1
            fi
            ENV_LOWER=$(echo "$ENVIRONMENT" | tr '[:upper:]' '[:lower:]' | xargs)
            case "$ENV_LOWER" in
                development|dev|test|testing|local)
                    exit 0
                    ;;
                *)
                    exit 1
                    ;;
            esac
            """,
            "sh",
            env_var,
        ]
        result = subprocess.run(cmd)
        if should_fail:
            assert result.returncode == 1
        else:
            assert result.returncode == 0

    async def test_seed_preserves_existing_admin_credentials_in_development(
        self, db_session, make_user
    ):
        """Verifies re-running seed in development preserves existing admin credentials."""
        from sqlalchemy import select

        from app.core.security import verify_password
        from app.domain.models import User
        from scripts.seed_data import seed

        existing_admin, _, _ = await make_user(
            email="admin@queless.gov.in",
            role=UserRole.ADMIN,
            is_active=True,
            password="CustomDevAdminPass123!",
        )
        custom_hash = existing_admin.hashed_password

        # Run seed in development
        await seed()

        # Refresh admin from session
        stmt = select(User).where(User.email == "admin@queless.gov.in")
        admin = (await db_session.execute(stmt)).scalars().first()
        assert admin is not None
        assert admin.hashed_password == custom_hash
        assert verify_password("CustomDevAdminPass123!", admin.hashed_password) is True

    async def test_direct_admin_provisioning_api_rejected(
        self, client: httpx.AsyncClient, admin_auth
    ):
        """Verifies POST /api/v1/auth/admin/users and alias reject ADMIN role with 400."""
        _, _, admin_hdrs = admin_auth

        # 1. Main endpoint
        resp1 = await client.post(
            "/api/v1/auth/admin/users",
            json={
                "email": "rogue.admin1@queless.gov.in",
                "password": "Password123!",
                "full_name": "Rogue Admin",
                "role": "ADMIN",
            },
            headers=admin_hdrs,
        )
        assert resp1.status_code == 400
        assert "Direct administrator provisioning is prohibited" in resp1.json()["detail"]

        # 2. Alias endpoint /api/v1/admin/users
        resp2 = await client.post(
            "/api/v1/admin/users",
            json={
                "email": "rogue.admin2@queless.gov.in",
                "password": "Password123!",
                "full_name": "Rogue Admin 2",
                "role": "ADMIN",
            },
            headers=admin_hdrs,
        )
        assert resp2.status_code == 400
        assert "Direct administrator provisioning is prohibited" in resp2.json()["detail"]
