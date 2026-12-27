"""Centralized API routing registry."""

from fastapi import APIRouter

from app.api.v1.endpoints import (
    auth,
    counters,
    directory,
    display,
    health,
    locations,
    operations,
    partnerships,
    planner,
    queue,
    reports,
    services,
    tenancy,
)

api_router = APIRouter()

# Mount API v1 route groups
api_router.include_router(health.router, tags=["Health"])
api_router.include_router(auth.router, tags=["Authentication"])
api_router.include_router(directory.public_router, tags=["Civic Directory"])
api_router.include_router(directory.admin_router, tags=["Admin Directory"])
api_router.include_router(locations.router, tags=["Locations"])
api_router.include_router(services.router, tags=["Services"])
api_router.include_router(planner.router, tags=["Visit Planner"])
api_router.include_router(counters.router, tags=["Counters"])
api_router.include_router(tenancy.router, tags=["Facility Tenancy"])
api_router.include_router(partnerships.router, tags=["Partner Onboarding (Admin)"])
api_router.include_router(operations.router, tags=["Partner Operations"])
api_router.include_router(reports.facility_reports_router, tags=["Operational Reports"])
api_router.include_router(reports.admin_analytics_router, tags=["Platform Analytics (Admin)"])
api_router.include_router(display.manage_router, tags=["Display Credentials"])
api_router.include_router(display.public_router, tags=["Public Queue Display"])
api_router.include_router(queue.router, tags=["Queue"])

# Admin router alias for /admin/users
admin_router = APIRouter(prefix="/admin", tags=["Admin"])
admin_router.add_api_route(
    "/users",
    auth.create_privileged_user,
    methods=["POST"],
    response_model=auth.UserResponse,
    status_code=201,
    summary="Create privileged user (Admin only alias)",
)
api_router.include_router(admin_router)
