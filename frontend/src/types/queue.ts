export type LocationCategory =
  | 'hospital'
  | 'government_office'
  | 'rto'
  | 'municipal_service_centre'
  | 'university'
  | 'college'
  | 'diagnostic_centre'
  | 'bank'
  | 'restaurant'
  | 'cafeteria'
  | 'hotel'
  | 'public_service_centre'

export interface Location {
  id: string
  name: string
  category: LocationCategory
  address: string
  city: string
  state: string
  timezone: string
  latitude?: number | null
  longitude?: number | null
  status: string
  created_at: string
  updated_at: string
}

export interface Service {
  id: string
  location_id: string
  name: string
  description?: string | null
  status: string
  created_at: string
  updated_at: string
}

export interface Counter {
  id: string
  service_id: string
  name: string
  status: string
  created_at: string
  updated_at: string
}

export type QueueSessionStatus =
  | 'WAITING'
  | 'CALLED'
  | 'IN_SERVICE'
  | 'COMPLETED'
  | 'CANCELLED'
  | 'NO_SHOW'

export interface QueueSession {
  id: string
  service_id: string
  user_id?: string | null
  user_uuid?: string | null
  token_code?: string
  token_sequence?: number | null
  issued_date?: string | null
  token_is_legacy?: boolean
  active_counter_id?: string | null
  counter_name?: string | null
  status: QueueSessionStatus
  position?: number | null
  checked_in_at: string
  called_at?: string | null
  service_started_at?: string | null
  completed_at?: string | null
  cancelled_at?: string | null
  no_show_at?: string | null
  created_at: string
  updated_at: string
}

export type EstimateConfidence = 'LOW' | 'MEDIUM' | 'HIGH'

export interface WaitEstimate {
  is_available: boolean
  lower_minutes?: number | null
  upper_minutes?: number | null
  expected_minutes?: number | null
  confidence?: EstimateConfidence | null
  sample_size: number
  freshness_seconds?: number | null
  model_version: string
  reason?: string | null
  supporting_signals?: Record<string, unknown>
}

export interface QueueStateSummary {
  waiting_count: number
  in_service_count: number
  active_counters: number
}

export type QueueOperationalStatus =
  | 'IMMEDIATE_SERVICE_AVAILABLE'
  | 'ALL_COUNTERS_OCCUPIED'
  | 'COUNTER_AVAILABILITY_UNVERIFIED'
  | 'QUEUE_ACTIVE'
  | 'COUNTERS_HALTED'
  | 'CALLED'
  | 'IN_SERVICE'
  | 'COMPLETED'
  | 'CANCELLED'
  | 'NO_SHOW'

export interface OperationalStatus {
  status: QueueOperationalStatus
  is_counter_open: boolean
  open_counters?: number
  occupied_counters?: number
  available_counters?: number | null
  counter_capacity_verified?: boolean
  immediate_service_possible: boolean
  message: string
}

export interface QueueStatusResponse {
  service: Service
  queue_state: QueueStateSummary
  people_ahead: number
  active_counters: number
  operational_status?: OperationalStatus | null
  estimated_wait: WaitEstimate
  is_simulated?: boolean
}

export interface UserQueueStatusResponse {
  session: QueueSession
  service: Service
  position: number | null
  people_ahead: number
  queue_state: QueueStateSummary
  operational_status?: OperationalStatus | null
  estimated_wait: WaitEstimate
  is_simulated?: boolean
}

export interface OperatorDeskResponse {
  service: Service
  active_session: QueueSession | null
  my_active_session?: QueueSession | null
  active_sessions?: QueueSession[]
  waiting_sessions: QueueSession[]
  waiting_count: number
  called_count?: number
  in_service_count?: number
  data_fetched_at?: string | null
  location_id?: string | null
  partnership_status?: string | null
  is_simulated_fixture?: boolean
}

export interface MyQueueSessionItem {
  session: QueueSession
  service_id: string
  service_name: string
  facility_id: string
  facility_name: string
  facility_slug?: string | null
  facility_city: string
  position?: number | null
  people_ahead: number
  active_counters: number
  is_simulated: boolean
  last_updated_at: string
}

export interface MyActiveQueueSessionsResponse {
  items: MyQueueSessionItem[]
  total: number
  limit: number
  offset: number
  has_more: boolean
  data_fetched_at: string
}
