"""Milestone 4 Security Suite: Authentication, RBAC, and BOLA Authorization."""

import uuid
from datetime import UTC, datetime, timedelta

import httpx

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
        assert "already exists" in dup_resp.json()["detail"]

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

        # Admin activates the pending staff account
        act_resp = await client.post(
            f"/api/v1/auth/admin/users/{user_id}/activate", headers=admin_hdrs
        )
        assert act_resp.status_code == 200
        assert act_resp.json()["is_active"] is True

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

        # Admin creates Operator
        op_payload = {
            "email": "legit.operator@example.com",
            "password": "Password123!",
            "full_name": "Legit Operator",
            "role": "OPERATOR",
        }
        op_resp = await client.post("/api/v1/auth/admin/users", json=op_payload, headers=admin_hdrs)
        assert op_resp.status_code == 201
        assert op_resp.json()["role"] == "OPERATOR"

        # Admin creates Admin via alias /api/v1/admin/users
        admin_payload = {
            "email": "new.admin@example.com",
            "password": "Password123!",
            "full_name": "New Admin",
            "role": "ADMIN",
        }
        adm_resp = await client.post("/api/v1/admin/users", json=admin_payload, headers=admin_hdrs)
        assert adm_resp.status_code == 201
        assert adm_resp.json()["role"] == "ADMIN"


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
                },
                headers=admin_hdrs,
            )
        ).json()
        svc = (
            await client.post(
                "/api/v1/services",
                json={"location_id": loc["id"], "name": "Cardiology"},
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
                },
                headers=admin_hdrs,
            )
        ).json()
        svc1 = (
            await client.post(
                "/api/v1/services",
                json={"location_id": loc["id"], "name": "General OPD"},
                headers=admin_hdrs,
            )
        ).json()
        svc2 = (
            await client.post(
                "/api/v1/services",
                json={"location_id": loc["id"], "name": "Dental Clinic"},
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
        assert "not assigned to this service" in unauth_start.json()["detail"].lower()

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

        # Citizen B checks in supplying custom participant name -> 201 Created
        valid_name_resp = await client.post(
            "/api/v1/queue/check-in",
            json={"service_id": svc["id"], "user_id": "Custom Participant Name"},
            headers=hdrs_b,
        )
        assert valid_name_resp.status_code == 201
        valid_name_ticket = valid_name_resp.json()
        assert valid_name_ticket["user_uuid"] == str(user_b.id)
        assert valid_name_ticket["user_id"] == "Custom Participant Name"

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
        # user_b cannot access it because user_uuid belongs to user_a
        forged_session = QueueSession(
            service_id=uuid.UUID(svc["id"]),
            user_id=user_b.email,
            user_uuid=user_a.id,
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
        assert "no assigned service" in resp_wait.json()["detail"].lower()

        # 2. Service desk endpoint -> 403
        resp_desk = await client.get(
            f"/api/v1/queue/services/{svc['id']}/desk",
            headers=unassigned_op_hdrs,
        )
        assert resp_desk.status_code == 403
        assert "no assigned service" in resp_desk.json()["detail"].lower()

        # 3. /operator/desk endpoint without query param -> 403
        resp_my_desk = await client.get(
            "/api/v1/queue/operator/desk",
            headers=unassigned_op_hdrs,
        )
        assert resp_my_desk.status_code == 403
        assert "no assigned service" in resp_my_desk.json()["detail"].lower()

        # 4. /operator/desk endpoint with query param -> 403
        resp_my_desk_query = await client.get(
            f"/api/v1/queue/operator/desk?service_id={svc['id']}",
            headers=unassigned_op_hdrs,
        )
        assert resp_my_desk_query.status_code == 403
        assert "no assigned service" in resp_my_desk_query.json()["detail"].lower()

        # 5. Get session details -> 403
        resp_get_sess = await client.get(
            f"/api/v1/queue/{cit_ticket['id']}",
            headers=unassigned_op_hdrs,
        )
        assert resp_get_sess.status_code == 403
        assert "no assigned service" in resp_get_sess.json()["detail"].lower()

        # 6. Start service -> 403
        resp_start = await client.post(
            f"/api/v1/queue/{cit_ticket['id']}/start",
            headers=unassigned_op_hdrs,
        )
        assert resp_start.status_code == 403
        assert "no assigned service" in resp_start.json()["detail"].lower()

        # 7. Complete service -> 403
        resp_complete = await client.post(
            f"/api/v1/queue/{cit_ticket['id']}/complete",
            headers=unassigned_op_hdrs,
        )
        assert resp_complete.status_code == 403
        assert "no assigned service" in resp_complete.json()["detail"].lower()

        # 8. Cancel session -> 403
        resp_cancel = await client.post(
            f"/api/v1/queue/{cit_ticket['id']}/cancel",
            headers=unassigned_op_hdrs,
        )
        assert resp_cancel.status_code == 403
        assert "no assigned service" in resp_cancel.json()["detail"].lower()

        # 9. Create counter -> 403
        resp_cnt = await client.post(
            "/api/v1/counters",
            json={"service_id": svc["id"], "name": "Counter Unauth"},
            headers=unassigned_op_hdrs,
        )
        assert resp_cnt.status_code == 403
        assert "no assigned service" in resp_cnt.json()["detail"].lower()

        # 10. Check in queue -> 403
        resp_checkin = await client.post(
            "/api/v1/queue/check-in",
            json={"service_id": svc["id"]},
            headers=unassigned_op_hdrs,
        )
        assert resp_checkin.status_code == 403
        assert "no assigned service" in resp_checkin.json()["detail"].lower()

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
        assert "not assigned to this service" in resp_b_wait.json()["detail"].lower()

        # Operator A attempts to view desk for svcB -> 403
        resp_b_desk = await client.get(
            f"/api/v1/queue/services/{svcB['id']}/desk",
            headers=op_a_hdrs,
        )
        assert resp_b_desk.status_code == 403
        assert "not assigned to this service" in resp_b_desk.json()["detail"].lower()

        # Operator A attempts to query operator desk for svcB -> 403
        resp_b_my_desk = await client.get(
            f"/api/v1/queue/operator/desk?service_id={svcB['id']}",
            headers=op_a_hdrs,
        )
        assert resp_b_my_desk.status_code == 403
        assert "not assigned to this service" in resp_b_my_desk.json()["detail"].lower()

        # Operator A attempts to view ticket in svcB -> 403
        resp_b_view = await client.get(
            f"/api/v1/queue/{ticket_b['id']}",
            headers=op_a_hdrs,
        )
        assert resp_b_view.status_code == 403
        assert "not assigned to this service" in resp_b_view.json()["detail"].lower()

        # Operator A attempts to view status of ticket in svcB -> 403
        resp_b_stat = await client.get(
            f"/api/v1/queue/{ticket_b['id']}/status",
            headers=op_a_hdrs,
        )
        assert resp_b_stat.status_code == 403
        assert "not assigned to this service" in resp_b_stat.json()["detail"].lower()

        # Operator A attempts to start ticket in svcB -> 403
        resp_b_start = await client.post(
            f"/api/v1/queue/{ticket_b['id']}/start",
            headers=op_a_hdrs,
        )
        assert resp_b_start.status_code == 403
        assert "not assigned to this service" in resp_b_start.json()["detail"].lower()

        # Operator A attempts to cancel ticket in svcB -> 403
        resp_b_cancel = await client.post(
            f"/api/v1/queue/{ticket_b['id']}/cancel",
            headers=op_a_hdrs,
        )
        assert resp_b_cancel.status_code == 403
        assert "not assigned to this service" in resp_b_cancel.json()["detail"].lower()

        # Operator A attempts to create counter for svcB -> 403
        resp_b_cnt = await client.post(
            "/api/v1/counters",
            json={"service_id": svcB["id"], "name": "Counter B"},
            headers=op_a_hdrs,
        )
        assert resp_b_cnt.status_code == 403
        assert "not assigned to this service" in resp_b_cnt.json()["detail"].lower()

        # Operator A attempts to check in participant to svcB -> 403
        resp_b_checkin = await client.post(
            "/api/v1/queue/check-in",
            json={"service_id": svcB["id"]},
            headers=op_a_hdrs,
        )
        assert resp_b_checkin.status_code == 403
        assert "not assigned to this service" in resp_b_checkin.json()["detail"].lower()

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
                },
                headers=admin_hdrs,
            )
        ).json()
        svcA = (
            await client.post(
                "/api/v1/services",
                json={"location_id": loc["id"], "name": "Commercial License"},
                headers=admin_hdrs,
            )
        ).json()
        svcB = (
            await client.post(
                "/api/v1/services",
                json={"location_id": loc["id"], "name": "Private License"},
                headers=admin_hdrs,
            )
        ).json()

        # Operator assigned to svcA
        _, _, op_a_hdrs = await make_user(
            "rto_op_a@nagpur.gov.in",
            role=UserRole.OPERATOR,
            assigned_service_id=uuid.UUID(svcA["id"]),
        )

        # 1. Operator A creates a counter for svcA -> 201 Created
        cnt_a = (
            await client.post(
                "/api/v1/counters",
                json={"service_id": svcA["id"], "name": "Counter 1"},
                headers=op_a_hdrs,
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
                },
                headers=admin_hdrs,
            )
        ).json()
        svc_a = (
            await client.post(
                "/api/v1/services",
                json={"location_id": loc["id"], "name": "Aadhaar Seva"},
                headers=admin_hdrs,
            )
        ).json()
        svc_b = (
            await client.post(
                "/api/v1/services",
                json={"location_id": loc["id"], "name": "Voter ID Seva"},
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

        # Counter for Service A
        cnt_a = (
            await client.post(
                "/api/v1/counters",
                json={"service_id": svc_a["id"], "name": "Aadhaar Counter 1"},
                headers=op_a_hdrs,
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

        # Simulate legacy/forged record where user_uuid belongs to Alice, but user_id is Bob's email
        db_forged = QueueSession(
            service_id=uuid.UUID(svc_a["id"]),
            user_id=user_b.email,
            user_uuid=user_a.id,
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
        assert "not assigned to this service" in op_b_get.json()["detail"].lower()

        # Operator B attempts to view status -> 403 Forbidden
        op_b_stat = await client.get(
            f"/api/v1/queue/{walkin_a_fresh['id']}/status", headers=op_b_hdrs
        )
        assert op_b_stat.status_code == 403
        assert "not assigned to this service" in op_b_stat.json()["detail"].lower()

        # Operator B attempts to start service -> 403 Forbidden
        op_b_start = await client.post(
            f"/api/v1/queue/{walkin_a_fresh['id']}/start", headers=op_b_hdrs
        )
        assert op_b_start.status_code == 403
        assert "not assigned to this service" in op_b_start.json()["detail"].lower()

        # Operator B attempts to complete service -> 403 Forbidden
        op_b_comp = await client.post(
            f"/api/v1/queue/{walkin_a_fresh['id']}/complete", headers=op_b_hdrs
        )
        assert op_b_comp.status_code == 403
        assert "not assigned to this service" in op_b_comp.json()["detail"].lower()

        # Operator B attempts to cancel session -> 403 Forbidden
        op_b_cancel = await client.post(
            f"/api/v1/queue/{walkin_a_fresh['id']}/cancel", headers=op_b_hdrs
        )
        assert op_b_cancel.status_code == 403
        assert "not assigned to this service" in op_b_cancel.json()["detail"].lower()
