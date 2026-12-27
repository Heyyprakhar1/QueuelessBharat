/**
 * Strict TypeScript contracts matching backend/app/schemas/display.py (Phase 2F.4).
 */

export type DisplayMode = 'live' | 'preview'
export type DisplayTokenStatus = 'active' | 'expired' | 'revoked'
export type DisplayOriginScope = 'public_https' | 'local_only' | 'configured_http' | 'unconfigured'

export interface DisplayEligibilityBlocker {
  code: string
  message: string
}

export interface DisplayServiceOption {
  id: string
  name: string
  status: string
  availability_status: string
  publication_status: string
  data_provenance: string
  is_archived: boolean
  live_eligible: boolean
  preview_eligible: boolean
}

export interface DisplayTokenItem {
  id: string
  location_id: string
  label: string
  mode: DisplayMode
  allowed_service_ids: string[]
  allowed_service_names: string[]
  status: DisplayTokenStatus
  created_at: string
  expires_at: string
  last_seen_at: string | null
  revoked_at: string | null
  revoked_reason: string | null
  rotated_from_token_id: string | null
}

export interface DisplayTokenSecretResponse {
  credential: DisplayTokenItem
  token: string
  display_base_url: string | null
  display_origin_scope: DisplayOriginScope
  display_origin_warning: string | null
}

export interface DisplayTokenInventoryResponse {
  facility_id: string
  facility_name: string
  data_provenance: string
  partnership_status: string
  publication_status: string
  facility_status: string
  live_eligible: boolean
  live_blockers: DisplayEligibilityBlocker[]
  preview_environment_allowed: boolean
  preview_eligible: boolean
  preview_blockers: DisplayEligibilityBlocker[]
  display_base_url: string | null
  display_origin_scope: DisplayOriginScope
  display_origin_warning: string | null
  active_count: number
  max_active_tokens: number
  default_expiry_days: number
  max_expiry_days: number
  services: DisplayServiceOption[]
  items: DisplayTokenItem[]
  total: number
  limit: number
  offset: number
}

export interface DisplayBoardFacility {
  name: string
  city: string
  state: string
  timezone: string
}

export interface DisplayBoardServiceSummary {
  name: string
  waiting_count: number
  active_counters: number
}

export interface DisplayBoardCallItem {
  token_code: string
  service_name: string
  counter_label: string | null
}

export interface DisplayBoardWaitingItem {
  token_code: string
  service_name: string
}

export interface DisplayBoardCounts {
  now_calling: number
  in_service: number
  waiting: number
}

export interface DisplayBoardLimits {
  now_calling: number
  in_service: number
  waiting: number
}

export interface DisplayBoardResponse {
  facility: DisplayBoardFacility
  screen_label: string
  mode: DisplayMode
  is_simulated_preview: boolean
  environment: string
  is_production: boolean
  generated_at: string
  refresh_interval_seconds: number
  stale_after_seconds: number
  services: DisplayBoardServiceSummary[]
  now_calling: DisplayBoardCallItem[]
  in_service: DisplayBoardCallItem[]
  next_waiting: DisplayBoardWaitingItem[]
  counts: DisplayBoardCounts
  limits: DisplayBoardLimits
}
