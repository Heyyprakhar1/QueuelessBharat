import type { VisitPlanResponse } from '../types/planner'
import { authenticatedFetch } from './auth'
import { API_BASE_URL, ApiError, parseRetryAfterSeconds } from './client'

/**
 * Fetches deterministic visit plan, arrival window, and document checklist for a service.
 */
export async function fetchVisitPlan(serviceId: string): Promise<VisitPlanResponse> {
  const response = await authenticatedFetch(
    `${API_BASE_URL}/api/v1/services/${serviceId}/visit-plan`,
    {
      headers: {
        Accept: 'application/json',
      },
    }
  )

  if (!response.ok) {
    let errorDetail = `Failed to fetch visit plan: HTTP ${response.status}`
    try {
      const errJson = await response.json()
      if (errJson.detail) {
        errorDetail = errJson.detail
      }
    } catch {
      // ignore json parse error
    }
    throw new ApiError(
      response.status,
      errorDetail,
      errorDetail,
      parseRetryAfterSeconds(response.headers.get('Retry-After'))
    )
  }

  return response.json()
}
