"""Estimation orchestration service integrating DB state with deterministic queue engine."""

import statistics
import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.domain.enums import (
    CounterStatus,
    QueueOperationalStatus,
    QueueSessionStatus,
    ServiceAvailabilityStatus,
)
from app.domain.exceptions import ResourceNotFoundError
from app.domain.models import (
    Counter,
    Estimate,
    Location,
    QueueSession,
    Service,
    ServiceSession,
    WaitObservation,
)
from app.engine.estimator import (
    DeterministicQueueEstimator,
    EstimatorInput,
    WaitEstimate,
)
from app.schemas.queue import (
    OperationalStatusPayload,
    QueueSessionResponse,
    QueueStateSummary,
    QueueStatusResponse,
    UserQueueStatusResponse,
    WaitEstimatePayload,
)
from app.schemas.service import ServiceResponse
from app.services.directory_service import is_publicly_visible_in_restricted_env
from app.services.provenance import is_fully_simulated_fixture

# Authoritative telemetry freshness window shared with Smart Visit Planner & frontend.
ESTIMATE_FRESHNESS_MAX_SECONDS = 1800

_NON_WAITING_SESSION_SPECS: dict[
    QueueSessionStatus, tuple[QueueOperationalStatus, str, str, str]
] = {
    QueueSessionStatus.CALLED: (
        QueueOperationalStatus.CALLED,
        "called",
        "Called to counter",
        "Your token has been called. Please proceed to the assigned counter.",
    ),
    QueueSessionStatus.IN_SERVICE: (
        QueueOperationalStatus.IN_SERVICE,
        "in_service",
        "Currently in service",
        "Currently in service at an active counter.",
    ),
    QueueSessionStatus.COMPLETED: (
        QueueOperationalStatus.COMPLETED,
        "completed",
        "Service completed",
        "Service session has completed.",
    ),
    QueueSessionStatus.CANCELLED: (
        QueueOperationalStatus.CANCELLED,
        "cancelled",
        "Queue session cancelled",
        "Queue session was cancelled.",
    ),
    QueueSessionStatus.NO_SHOW: (
        QueueOperationalStatus.NO_SHOW,
        "no_show",
        "Marked as no-show",
        "Participant did not arrive after being called to the counter.",
    ),
}


_UNAVAILABLE_SERVICE_REASONS: dict[str, str] = {
    ServiceAvailabilityStatus.PAUSED.value: (
        "Service queue is temporarily paused; wait-time estimates are unavailable."
    ),
    ServiceAvailabilityStatus.TEMPORARILY_UNAVAILABLE.value: (
        "Service is temporarily unavailable; wait-time estimates are unavailable."
    ),
    ServiceAvailabilityStatus.DISCONTINUED.value: (
        "Service has been discontinued; wait-time estimates are unavailable."
    ),
}


class EstimationService:
    """Orchestrates DB signal retrieval, deterministic estimation, and estimate persistence."""

    def __init__(
        self,
        session: AsyncSession,
        estimator: DeterministicQueueEstimator | None = None,
    ) -> None:
        self.session = session
        self.estimator = estimator or DeterministicQueueEstimator()

    async def _resolve_counter_context(
        self, service_id: uuid.UUID, now: datetime
    ) -> tuple[int, bool, WaitObservation | None]:
        """Resolves effective counters, whether counters are DB-verified, and latest obs."""
        eff_counters, verified, latest_obs, _ = await self._resolve_counter_and_advisory_context(
            service_id, now
        )
        return eff_counters, verified, latest_obs

    async def _resolve_counter_and_advisory_context(
        self, service_id: uuid.UUID, now: datetime
    ) -> tuple[int, bool, WaitObservation | None, dict[str, Any] | None]:
        """Resolves authoritative DB counters and deduplicated unverified crowd advisory data.

        Repeated observations from the same authenticated user within the 30-minute window
        are collapsed to that user's latest entry so one account cannot outvote other reporters
        or manipulate advisory median active_counters / reported_wait_minutes.
        """
        total_counters_stmt = (
            select(func.count()).select_from(Counter).where(Counter.service_id == service_id)
        )
        total_registered_counters = (await self.session.execute(total_counters_stmt)).scalar() or 0

        active_counter_stmt = (
            select(func.count())
            .select_from(Counter)
            .where(
                Counter.service_id == service_id,
                Counter.status == CounterStatus.ACTIVE,
            )
        )
        active_counters_count = (await self.session.execute(active_counter_stmt)).scalar() or 0

        window_cutoff = now - timedelta(seconds=ESTIMATE_FRESHNESS_MAX_SECONDS)
        recent_obs_stmt = (
            select(WaitObservation)
            .where(
                WaitObservation.service_id == service_id,
                WaitObservation.observed_at >= window_cutoff,
                WaitObservation.observed_at <= now,
            )
            .order_by(WaitObservation.observed_at.desc())
            .limit(100)
        )
        recent_observations = list((await self.session.execute(recent_obs_stmt)).scalars().all())
        latest_observation = recent_observations[0] if recent_observations else None

        # Collapse repeated submissions per distinct user to prevent stuffing/voting abuse.
        deduped_obs: list[WaitObservation] = []
        seen_users: set[uuid.UUID] = set()
        seen_unattributed_user_reported = False
        for obs in recent_observations:
            if obs.submitted_by_user_id is not None:
                if obs.submitted_by_user_id in seen_users:
                    continue
                seen_users.add(obs.submitted_by_user_id)
                deduped_obs.append(obs)
            elif obs.source == "SYSTEM":
                deduped_obs.append(obs)
            elif not seen_unattributed_user_reported:
                # Legacy unattributed USER_REPORTED rows share a single advisory slot.
                seen_unattributed_user_reported = True
                deduped_obs.append(obs)

        advisory: dict[str, Any] | None = None
        median_counters = 0
        if deduped_obs:
            counter_samples = [o.active_counters for o in deduped_obs]
            median_counters = int(statistics.median_low(counter_samples))
            wait_samples = [
                float(o.reported_wait_minutes)
                for o in deduped_obs
                if o.reported_wait_minutes is not None
            ]
            freshness_sec = (
                max(0, int((now - deduped_obs[0].observed_at).total_seconds()))
                if deduped_obs[0].observed_at
                else None
            )
            advisory = {
                "source": "USER_REPORTED",
                "verified": False,
                "distinct_reporters": len(deduped_obs),
                "raw_sample_count": len(recent_observations),
                "freshness_seconds": freshness_sec,
                "median_active_counters": median_counters,
                "median_reported_wait_minutes": (
                    round(float(statistics.median(wait_samples)), 1) if wait_samples else None
                ),
            }

        if total_registered_counters > 0:
            # Registered counters in DB are strictly authoritative — observations never override.
            return active_counters_count, True, latest_observation, advisory

        # Unmanaged service fallback: median of deduplicated crowd observations provides
        # unverified advisory active count only, never authoritative proof of free capacity.
        if advisory is not None and median_counters > 0:
            return median_counters, False, latest_observation, advisory

        return 0, False, latest_observation, advisory

    async def _resolve_effective_counters(
        self, service_id: uuid.UUID, now: datetime
    ) -> tuple[int, WaitObservation | None]:
        """Resolves active counters with authoritative DB counter precedence."""
        effective_counters, _, latest_observation = await self._resolve_counter_context(
            service_id, now
        )
        return effective_counters, latest_observation

    async def _get_open_service_sessions_count(self, service_id: uuid.UUID) -> int:
        """Counts open ServiceSession records (started but not yet completed)."""
        open_ss_stmt = (
            select(func.count())
            .select_from(ServiceSession)
            .where(
                ServiceSession.service_id == service_id,
                ServiceSession.completed_at.is_(None),
            )
        )
        return (await self.session.execute(open_ss_stmt)).scalar() or 0

    async def _get_occupied_counters_count(self, service_id: uuid.UUID) -> int:
        """Counts counters currently occupied by CALLED or IN_SERVICE reservations."""
        reserved_stmt = (
            select(func.count(func.distinct(QueueSession.active_counter_id)))
            .select_from(QueueSession)
            .where(
                QueueSession.service_id == service_id,
                QueueSession.active_counter_id.is_not(None),
                QueueSession.status.in_((QueueSessionStatus.CALLED, QueueSessionStatus.IN_SERVICE)),
            )
        )
        reserved_count = (await self.session.execute(reserved_stmt)).scalar() or 0
        open_ss_count = await self._get_open_service_sessions_count(service_id)
        return max(reserved_count, open_ss_count)

    async def _get_queue_counts(self, service_id: uuid.UUID) -> tuple[int, int, int]:
        """Counts WAITING, CALLED, and IN_SERVICE participants for a service."""
        waiting_stmt = (
            select(func.count())
            .select_from(QueueSession)
            .where(
                QueueSession.service_id == service_id,
                QueueSession.status == QueueSessionStatus.WAITING,
            )
        )
        waiting_count = (await self.session.execute(waiting_stmt)).scalar() or 0

        called_stmt = (
            select(func.count())
            .select_from(QueueSession)
            .where(
                QueueSession.service_id == service_id,
                QueueSession.status == QueueSessionStatus.CALLED,
            )
        )
        called_count = (await self.session.execute(called_stmt)).scalar() or 0

        in_service_stmt = (
            select(func.count())
            .select_from(QueueSession)
            .where(
                QueueSession.service_id == service_id,
                QueueSession.status == QueueSessionStatus.IN_SERVICE,
            )
        )
        in_service_count = (await self.session.execute(in_service_stmt)).scalar() or 0
        return waiting_count, called_count, in_service_count

    async def _get_recent_completed_sessions(self, service_id: uuid.UUID) -> list[ServiceSession]:
        """Fetches up to 50 most recent completed service sessions with duration."""
        ss_stmt = (
            select(ServiceSession)
            .where(
                ServiceSession.service_id == service_id,
                ServiceSession.completed_at.is_not(None),
                ServiceSession.duration_seconds.is_not(None),
            )
            .order_by(ServiceSession.completed_at.desc())
            .limit(50)
        )
        return list((await self.session.execute(ss_stmt)).scalars().all())

    def _calculate_service_history_freshness(
        self,
        completed_sessions: list[ServiceSession],
        now: datetime,
    ) -> int | None:
        """Calculates age in seconds of the most recent completed service session.

        Community/crowd WaitObservation timestamps are intentionally excluded so
        unverified observations cannot refresh stale authoritative throughput history.
        """
        if not completed_sessions or not completed_sessions[0].completed_at:
            return None
        return max(0, int((now - completed_sessions[0].completed_at).total_seconds()))

    def _build_operational_status(
        self,
        people_ahead: int,
        active_counters: int,
        occupied_counters: int,
        counters_verified: bool,
        session_status: QueueSessionStatus | None = None,
    ) -> OperationalStatusPayload:
        """Builds honest operational queue state distinct from statistical wait prediction."""
        is_counter_open = active_counters > 0
        if not is_counter_open:
            available_counters: int | None = 0
        elif counters_verified:
            available_counters = max(0, active_counters - occupied_counters)
        else:
            available_counters = None

        if session_status in _NON_WAITING_SESSION_SPECS:
            op_status, _, _, op_message = _NON_WAITING_SESSION_SPECS[session_status]
            return OperationalStatusPayload(
                status=op_status,
                is_counter_open=is_counter_open,
                open_counters=active_counters,
                occupied_counters=occupied_counters,
                available_counters=available_counters,
                counter_capacity_verified=counters_verified,
                immediate_service_possible=False,
                message=op_message,
            )

        if not is_counter_open:
            return OperationalStatusPayload(
                status=QueueOperationalStatus.COUNTERS_HALTED,
                is_counter_open=False,
                open_counters=0,
                occupied_counters=occupied_counters,
                available_counters=0,
                counter_capacity_verified=counters_verified,
                immediate_service_possible=False,
                message="All service counters are currently closed or halted.",
            )

        if people_ahead == 0:
            if not counters_verified:
                return OperationalStatusPayload(
                    status=QueueOperationalStatus.COUNTER_AVAILABILITY_UNVERIFIED,
                    is_counter_open=True,
                    open_counters=active_counters,
                    occupied_counters=occupied_counters,
                    available_counters=None,
                    counter_capacity_verified=False,
                    immediate_service_possible=False,
                    message=(
                        "Active counter count is inferred from crowd observations; free "
                        "counter capacity cannot be verified without registered counter telemetry."
                    ),
                )
            if available_counters == 0:
                msg = (
                    "All active counters are occupied (active sessions exceed open counter "
                    "capacity); immediate service is not available."
                    if occupied_counters > active_counters
                    else f"All {active_counters} active counter(s) are currently occupied; "
                    "immediate service is not available."
                )
                return OperationalStatusPayload(
                    status=QueueOperationalStatus.ALL_COUNTERS_OCCUPIED,
                    is_counter_open=True,
                    open_counters=active_counters,
                    occupied_counters=occupied_counters,
                    available_counters=0,
                    counter_capacity_verified=True,
                    immediate_service_possible=False,
                    message=msg,
                )
            target_phrase = (
                "and you are next in line"
                if session_status == QueueSessionStatus.WAITING
                else "and waiting queue is empty"
            )
            return OperationalStatusPayload(
                status=QueueOperationalStatus.IMMEDIATE_SERVICE_AVAILABLE,
                is_counter_open=True,
                open_counters=active_counters,
                occupied_counters=occupied_counters,
                available_counters=available_counters,
                counter_capacity_verified=True,
                immediate_service_possible=True,
                message=(
                    f"{available_counters} of {active_counters} active counter(s) available "
                    f"{target_phrase}; immediate service is operationally available."
                ),
            )

        subject = "ahead" if session_status == QueueSessionStatus.WAITING else "waiting"
        return OperationalStatusPayload(
            status=QueueOperationalStatus.QUEUE_ACTIVE,
            is_counter_open=True,
            open_counters=active_counters,
            occupied_counters=occupied_counters,
            available_counters=available_counters,
            counter_capacity_verified=counters_verified,
            immediate_service_possible=False,
            message=(
                f"{people_ahead} participant(s) {subject} across "
                f"{active_counters} active counter(s)."
            ),
        )

    def _build_estimate_payload(
        self,
        estimate_result: WaitEstimate,
        queue_state: QueueStateSummary,
        operational_status: OperationalStatusPayload,
        *,
        is_simulated: bool,
    ) -> WaitEstimatePayload:
        """Builds API WaitEstimatePayload with standardized signals and accurate provenance."""
        signals = dict(estimate_result.supporting_signals)
        signals.setdefault("waiting_count", queue_state.waiting_count)
        signals.setdefault("in_service_count", queue_state.in_service_count)
        signals.setdefault("active_counters", queue_state.active_counters)
        signals.setdefault("occupied_counters", operational_status.occupied_counters)
        signals.setdefault("available_counters", operational_status.available_counters)
        signals.setdefault(
            "counter_capacity_verified", operational_status.counter_capacity_verified
        )
        signals.setdefault("operational_status", operational_status.status.value)
        signals.setdefault("data_freshness_seconds", estimate_result.data_freshness_seconds)
        signals.setdefault("is_simulated", is_simulated)
        if is_simulated:
            signals.setdefault(
                "simulation_notice", "DEMO / SIMULATED DATA — Not live queue measurements"
            )
        return WaitEstimatePayload(
            is_available=estimate_result.is_available,
            lower_minutes=estimate_result.lower_minutes,
            upper_minutes=estimate_result.upper_minutes,
            expected_minutes=estimate_result.expected_minutes,
            confidence=estimate_result.confidence,
            sample_size=estimate_result.sample_size,
            freshness_seconds=estimate_result.data_freshness_seconds,
            model_version=estimate_result.model_version,
            reason=estimate_result.reason,
            supporting_signals=signals,
        )

    async def get_service_queue_status(
        self,
        service_id: uuid.UUID,
        persist_estimate: bool = False,
    ) -> QueueStatusResponse:
        """Computes current queue status and deterministic wait estimation for a service."""
        # 1. Verify service exists and satisfies environment isolation
        svc_stmt = select(Service).where(Service.id == service_id)
        service = (await self.session.execute(svc_stmt)).scalar_one_or_none()
        if not service:
            raise ResourceNotFoundError("Service", str(service_id))
        loc = (
            await self.session.execute(select(Location).where(Location.id == service.location_id))
        ).scalar_one_or_none()
        if get_settings().ENVIRONMENT in ("production", "staging"):
            if not loc or not is_publicly_visible_in_restricted_env(loc, service):
                raise ResourceNotFoundError("Service", str(service_id))
        is_simulated = bool(loc and is_fully_simulated_fixture(loc, service))

        now = datetime.now(UTC)

        # 2. Count waiting, called, in-service participants plus CALLED+IN_SERVICE counter occupancy
        waiting_count, called_count, in_service_count = await self._get_queue_counts(service_id)
        occupied_counters = max(
            in_service_count + called_count,
            await self._get_occupied_counters_count(service_id),
        )

        # 3. Resolve active counters, authoritative DB verification, and advisory observations
        (
            effective_counters,
            counters_verified,
            latest_observation,
            observation_advisory,
        ) = await self._resolve_counter_and_advisory_context(service_id, now)

        # 4. Fetch recent completed service sessions (up to 50 recent sessions)
        completed_sessions = await self._get_recent_completed_sessions(service_id)

        # 5. Calculate authoritative service-history freshness (never refreshed by observations)
        service_history_freshness = self._calculate_service_history_freshness(
            completed_sessions, now
        )

        durations_sec = [
            float(s.duration_seconds) for s in completed_sessions if s.duration_seconds is not None
        ]

        # 6. Do not fabricate wait estimates when service is paused/unavailable/discontinued
        unavail_reason = _UNAVAILABLE_SERVICE_REASONS.get(service.availability_status)
        if unavail_reason is not None:
            estimate_result = WaitEstimate(
                is_available=False,
                confidence=None,
                sample_size=0,
                data_freshness_seconds=service_history_freshness,
                model_version=self.estimator.model_version,
                reason=unavail_reason,
                supporting_signals={
                    "availability_status": service.availability_status,
                    "people_ahead": waiting_count,
                    "active_counters": effective_counters,
                },
            )
        else:
            # Execute pure deterministic calculation
            estimator_input = EstimatorInput(
                people_ahead=waiting_count,
                active_counters=effective_counters,
                completed_service_durations_seconds=durations_sec,
                data_freshness_seconds=service_history_freshness,
                observation_wait_minutes=latest_observation.reported_wait_minutes
                if latest_observation
                else None,
                occupied_counters=occupied_counters,
                counters_verified=counters_verified,
            )
            estimate_result = self.estimator.estimate(estimator_input)

        queue_state = QueueStateSummary(
            waiting_count=waiting_count,
            in_service_count=in_service_count,
            active_counters=effective_counters,
        )
        operational_status = self._build_operational_status(
            people_ahead=waiting_count,
            active_counters=effective_counters,
            occupied_counters=occupied_counters,
            counters_verified=counters_verified,
        )

        # 7. Format response payload with standardized operational and accurate provenance
        estimate_payload = self._build_estimate_payload(
            estimate_result,
            queue_state=queue_state,
            operational_status=operational_status,
            is_simulated=is_simulated,
        )
        if observation_advisory is not None:
            estimate_payload.supporting_signals["observation_advisory"] = observation_advisory

        # 8. Persist derived estimate only when explicitly requested by non-GET workflows
        if persist_estimate and estimate_result.is_available:
            persisted_estimate = Estimate(
                service_id=service_id,
                estimated_at=now,
                lower_minutes=estimate_result.lower_minutes or 0.0,
                upper_minutes=estimate_result.upper_minutes or 0.0,
                confidence=estimate_result.confidence.value
                if estimate_result.confidence
                else "LOW",
                sample_size=estimate_result.sample_size,
                data_freshness_seconds=estimate_result.data_freshness_seconds or 0,
                model_version=estimate_result.model_version,
                supporting_signals=estimate_payload.supporting_signals,
            )
            self.session.add(persisted_estimate)
            await self.session.commit()

        return QueueStatusResponse(
            service=ServiceResponse.model_validate(service),
            queue_state=queue_state,
            people_ahead=waiting_count,
            active_counters=effective_counters,
            operational_status=operational_status,
            estimated_wait=estimate_payload,
            is_simulated=is_simulated,
        )

    async def get_user_queue_status(
        self,
        session_id: uuid.UUID,
    ) -> UserQueueStatusResponse:
        """Retrieves user-centric queue status including position and personal wait estimate."""
        # 1. Verify queue session exists
        sess_stmt = select(QueueSession).where(QueueSession.id == session_id)
        queue_session = (await self.session.execute(sess_stmt)).scalar_one_or_none()
        if not queue_session:
            raise ResourceNotFoundError("QueueSession", str(session_id))

        # 2. Verify service exists and satisfies environment isolation
        svc_stmt = select(Service).where(Service.id == queue_session.service_id)
        service = (await self.session.execute(svc_stmt)).scalar_one_or_none()
        if not service:
            raise ResourceNotFoundError("Service", str(queue_session.service_id))
        loc = (
            await self.session.execute(select(Location).where(Location.id == service.location_id))
        ).scalar_one_or_none()
        if get_settings().ENVIRONMENT in ("production", "staging"):
            if not loc or not is_publicly_visible_in_restricted_env(loc, service):
                raise ResourceNotFoundError("Service", str(queue_session.service_id))
        is_simulated = bool(loc and is_fully_simulated_fixture(loc, service))

        now = datetime.now(UTC)

        # 3. Overall queue state metrics including CALLED + IN_SERVICE counter occupancy
        waiting_count, called_count, in_service_count = await self._get_queue_counts(service.id)
        occupied_counters = max(
            in_service_count + called_count,
            await self._get_occupied_counters_count(service.id),
        )
        (
            effective_counters,
            counters_verified,
            latest_observation,
        ) = await self._resolve_counter_context(service.id, now)

        queue_state = QueueStateSummary(
            waiting_count=waiting_count,
            in_service_count=in_service_count,
            active_counters=effective_counters,
        )

        # 4. Handle Terminal, Called & In-Service States uniformly without fabricating wait times
        if queue_session.status in _NON_WAITING_SESSION_SPECS:
            _, signal_status, reason, _ = _NON_WAITING_SESSION_SPECS[queue_session.status]
            operational_status = self._build_operational_status(
                people_ahead=0,
                active_counters=effective_counters,
                occupied_counters=occupied_counters,
                counters_verified=counters_verified,
                session_status=queue_session.status,
            )
            non_waiting_estimate = WaitEstimate(
                is_available=False,
                confidence=None,
                sample_size=0,
                data_freshness_seconds=None,
                model_version=self.estimator.model_version,
                reason=reason,
                supporting_signals={
                    "people_ahead": 0,
                    "active_counters": effective_counters,
                    "status": signal_status,
                },
            )
            estimate_payload = self._build_estimate_payload(
                non_waiting_estimate,
                queue_state=queue_state,
                operational_status=operational_status,
                is_simulated=is_simulated,
            )
            return UserQueueStatusResponse(
                session=QueueSessionResponse.model_validate(queue_session),
                service=ServiceResponse.model_validate(service),
                position=None,
                people_ahead=0,
                queue_state=queue_state,
                operational_status=operational_status,
                estimated_wait=estimate_payload,
                is_simulated=is_simulated,
            )

        # 5. WAITING State: calculate FIFO people ahead and personalized wait
        people_ahead_stmt = (
            select(func.count())
            .select_from(QueueSession)
            .where(
                QueueSession.service_id == service.id,
                QueueSession.status == QueueSessionStatus.WAITING,
                (QueueSession.checked_in_at < queue_session.checked_in_at)
                | (
                    (QueueSession.checked_in_at == queue_session.checked_in_at)
                    & (QueueSession.id < queue_session.id)
                ),
            )
        )
        people_ahead = (await self.session.execute(people_ahead_stmt)).scalar() or 0
        position = people_ahead + 1

        # Completed sessions for throughput
        completed_sessions = await self._get_recent_completed_sessions(service.id)
        service_history_freshness = self._calculate_service_history_freshness(
            completed_sessions, now
        )

        durations_sec = [
            float(s.duration_seconds) for s in completed_sessions if s.duration_seconds is not None
        ]

        # Calculate personalized wait estimate unless service is paused/unavailable/discontinued
        unavail_reason = _UNAVAILABLE_SERVICE_REASONS.get(service.availability_status)
        if unavail_reason is not None:
            estimate_result = WaitEstimate(
                is_available=False,
                confidence=None,
                sample_size=0,
                data_freshness_seconds=service_history_freshness,
                model_version=self.estimator.model_version,
                reason=unavail_reason,
                supporting_signals={
                    "availability_status": service.availability_status,
                    "people_ahead": people_ahead,
                    "active_counters": effective_counters,
                },
            )
        else:
            est_input = EstimatorInput(
                people_ahead=people_ahead,
                active_counters=effective_counters,
                completed_service_durations_seconds=durations_sec,
                data_freshness_seconds=service_history_freshness,
                observation_wait_minutes=latest_observation.reported_wait_minutes
                if latest_observation
                else None,
                occupied_counters=occupied_counters,
                counters_verified=counters_verified,
            )
            estimate_result = self.estimator.estimate(est_input)

        operational_status = self._build_operational_status(
            people_ahead=people_ahead,
            active_counters=effective_counters,
            occupied_counters=occupied_counters,
            counters_verified=counters_verified,
            session_status=QueueSessionStatus.WAITING,
        )
        estimate_payload = self._build_estimate_payload(
            estimate_result,
            queue_state=queue_state,
            operational_status=operational_status,
            is_simulated=is_simulated,
        )

        return UserQueueStatusResponse(
            session=QueueSessionResponse.model_validate(queue_session),
            service=ServiceResponse.model_validate(service),
            position=position,
            people_ahead=people_ahead,
            queue_state=queue_state,
            operational_status=operational_status,
            estimated_wait=estimate_payload,
            is_simulated=is_simulated,
        )
