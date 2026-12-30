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
      if (typeof errJson?.detail === 'string' && errJson.detail.trim()) {
        errorDetail = errJson.detail
      } else if (Array.isArray(errJson?.detail) && errJson.detail.length > 0) {
        const msgs = errJson.detail
          .map((item: unknown) =>
            item && typeof item === 'object' && 'msg' in item && typeof item.msg === 'string'
              ? item.msg
              : null
          )
          .filter((m: string | null): m is string => m !== null)
        if (msgs.length > 0) {
          errorDetail = msgs.join('; ')
        }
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
