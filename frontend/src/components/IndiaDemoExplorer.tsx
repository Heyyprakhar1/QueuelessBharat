import type React from 'react'
import { useLanguage } from '../i18n'
import type { Location, OperationalStatus, QueueStatusResponse, Service } from '../types/queue'
import { Alert, Badge, Button, Card, EmptyState, FieldLabel, LoadingState, Select } from './ui'

interface IndiaDemoExplorerProps {
  cities: string[]
  selectedCity: string
  onSelectCity: (city: string) => void
  facilities: Location[]
  selectedFacilityId: string
  onSelectFacility: (facilityId: string) => void
  facilityServices: Service[]
  selectedDemoServiceId: string
  onSelectDemoService: (serviceId: string) => void
  demoQueueStatus: QueueStatusResponse | null
  demoQueueLoading: boolean
  demoQueueError: string | null
  onTestServiceInTokenDesk: (serviceId: string) => void
  onCheckQueue?: () => void
  facilitiesLoading?: boolean
  facilitiesError?: string | null
  onRetryFacilities?: () => void
}

const ALL_20_CITIES = [
  'Pune',
  'Mumbai',
  'Bengaluru',
  'Chennai',
  'Kolkata',
  'Delhi',
  'Hyderabad',
  'Ahmedabad',
  'Jaipur',
  'Lucknow',
  'Patna',
  'Gurugram',
  'Noida',
  'Surat',
  'Nagpur',
  'Indore',
  'Kochi',
  'Coimbatore',
  'Chandigarh',
  'Vadodara',
]

function getOperationalBadgeVariant(
  op?: OperationalStatus | null
): 'success' | 'warning' | 'danger' | 'neutral' {
  if (!op) return 'neutral'
  switch (op.status) {
    case 'IMMEDIATE_SERVICE_AVAILABLE':
    case 'IN_SERVICE':
    case 'QUEUE_ACTIVE':
      return 'success'
    case 'ALL_COUNTERS_OCCUPIED':
    case 'COUNTER_AVAILABILITY_UNVERIFIED':
      return 'warning'
    case 'COUNTERS_HALTED':
    case 'CANCELLED':
      return 'danger'
    default:
      return 'neutral'
  }
}

function getFacilityStatusBadge(status?: string): {
  label: string
  variant: 'success' | 'warning' | 'danger' | 'neutral'
} {
  const normalized = (status || '').trim().toUpperCase()
  if (normalized === 'ACTIVE' || normalized === 'OPEN' || normalized === 'OPERATIONAL') {
    return { label: status || 'Active', variant: 'success' }
  }
  if (normalized === 'PAUSED' || normalized === 'LIMITED' || normalized === 'MAINTENANCE') {
    return { label: status || 'Limited', variant: 'warning' }
  }
  if (normalized === 'CLOSED' || normalized === 'INACTIVE') {
    return { label: status || 'Inactive', variant: 'danger' }
  }
  return { label: status || 'Status unverified', variant: 'neutral' }
}

export const IndiaDemoExplorer: React.FC<IndiaDemoExplorerProps> = ({
  cities,
  selectedCity,
  onSelectCity,
  facilities,
  selectedFacilityId,
  onSelectFacility,
  facilityServices,
  selectedDemoServiceId,
  onSelectDemoService,
  demoQueueStatus,
  demoQueueLoading,
  demoQueueError,
  onTestServiceInTokenDesk,
  onCheckQueue,
  facilitiesLoading = false,
  facilitiesError = null,
  onRetryFacilities,
}) => {
  const { t } = useLanguage()
  const selectedFacility = facilities.find((f) => f.id === selectedFacilityId)
  const selectedDemoService = facilityServices.find((s) => s.id === selectedDemoServiceId)
  const otherFacilityServices = facilityServices.filter((s) => s.id !== selectedDemoServiceId)

  const activeCityList =
    cities.length > 0 ? Array.from(new Set([...cities, ...ALL_20_CITIES])) : ALL_20_CITIES

  const categoryLabel = selectedFacility?.category
    ? t(`categories.${selectedFacility.category}`) || selectedFacility.category.replace(/_/g, ' ')
    : ''

  const facilityStatus = selectedFacility
    ? getFacilityStatusBadge(selectedFacility.status)
    : null

  const osmUrl =
    selectedFacility?.latitude && selectedFacility?.longitude
      ? `https://www.openstreetmap.org/?mlat=${selectedFacility.latitude}&mlon=${selectedFacility.longitude}#map=16/${selectedFacility.latitude}/${selectedFacility.longitude}`
      : null

  const operationalStatus = demoQueueStatus?.operational_status

  return (
    <section aria-labelledby="service-discovery-heading" className="space-y-5">
      <Card className="space-y-5">
        {/* Section Header */}
        <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 border-b border-[#D8E0DC] dark:border-[#1E354D] pb-4">
          <div className="space-y-1">
            <h2
              id="service-discovery-heading"
              className="text-xl sm:text-2xl font-semibold tracking-tight text-[#0B2035] dark:text-[#EDF2F6]"
            >
              {t('discovery.heading')}
            </h2>
            <p className="text-xs sm:text-sm text-[#5A6778] dark:text-[#8EA3B8] max-w-2xl leading-relaxed">
              {t('discovery.description')}
            </p>
          </div>

          <Badge variant="warning" size="sm" dot className="shrink-0">
            {t('hero.simulatedBadge')}
          </Badge>
        </div>

        {/* Facilities Error */}
        {facilitiesError && (
          <Alert variant="error" title={t('common.error')}>
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <span>{facilitiesError}</span>
              {onRetryFacilities && (
                <Button type="button" variant="outline" size="sm" onClick={onRetryFacilities}>
                  {t('common.refresh')}
                </Button>
              )}
            </div>
          </Alert>
        )}

        {/* Selector Row: City -> Facility -> Service + aligned Check Queue action */}
        <div className="space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
            <div className="min-w-0">
              <FieldLabel htmlFor="city-select" className="truncate">
                {t('discovery.step1City')}
              </FieldLabel>
              <Select
                id="city-select"
                value={selectedCity}
                onChange={(e) => onSelectCity(e.target.value)}
              >
                {activeCityList.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </Select>
            </div>

            <div className="min-w-0">
              <div className="flex items-baseline justify-between gap-2 mb-1.5">
                <label
                  htmlFor="facility-select"
                  className="text-xs font-medium text-[#344054] dark:text-[#C4D1DE] truncate"
                >
                  {t('discovery.step2Facility')}
                </label>
                <span className="text-[11px] font-medium text-[#5A6778] dark:text-[#8EA3B8] tabular-nums shrink-0 whitespace-nowrap">
                  {facilitiesLoading
                    ? t('common.loading')
                    : t('discovery.availableCount', { count: facilities.length })}
                </span>
              </div>
              <Select
                id="facility-select"
                value={selectedFacilityId}
                onChange={(e) => onSelectFacility(e.target.value)}
                disabled={facilitiesLoading || facilities.length === 0}
              >
                {facilitiesLoading ? (
                  <option value="" disabled>
                    {t('common.loading')}
                  </option>
                ) : facilities.length === 0 ? (
                  <option value="">{t('discovery.noFacilities')}</option>
                ) : (
                  facilities.map((fac) => (
                    <option key={fac.id} value={fac.id}>
                      {fac.name}
                    </option>
                  ))
                )}
              </Select>
            </div>

            <div className="min-w-0">
              <div className="flex items-baseline justify-between gap-2 mb-1.5">
                <label
                  htmlFor="service-select"
                  className="text-xs font-medium text-[#344054] dark:text-[#C4D1DE] truncate"
                >
                  {t('discovery.step3Service')}
                </label>
                <span className="text-[11px] font-medium text-[#5A6778] dark:text-[#8EA3B8] tabular-nums shrink-0 whitespace-nowrap">
                  {t('discovery.countersCount', { count: facilityServices.length })}
                </span>
              </div>
              <Select
                id="service-select"
                value={selectedDemoServiceId}
                onChange={(e) => onSelectDemoService(e.target.value)}
                disabled={facilityServices.length === 0}
              >
                {facilityServices.length === 0 ? (
                  <option value="">{t('discovery.noServices')}</option>
                ) : (
                  facilityServices.map((svc) => (
                    <option key={svc.id} value={svc.id}>
                      {svc.name}
                    </option>
                  ))
                )}
              </Select>
            </div>
          </div>

          <div className="flex justify-end">
            <Button
              id="btn-check-queue"
              type="button"
              variant="primary"
              size="md"
              onClick={() => {
                if (onCheckQueue) {
                  onCheckQueue()
                } else {
                  document
                    .getElementById('demo-wait-projection')
                    ?.scrollIntoView({ behavior: 'smooth' })
                }
              }}
              disabled={!selectedDemoServiceId || demoQueueLoading}
              className="w-full sm:w-auto whitespace-nowrap"
            >
              {demoQueueLoading ? t('common.loading') : 'Check Queue'}
            </Button>
          </div>
        </div>

        {/* Empty Facilities Notice */}
        {!facilitiesLoading && !facilitiesError && facilities.length === 0 && (
          <div id="empty-facilities-notice">
            <EmptyState
              compact
              title={`No registered public facilities in ${selectedCity}`}
              description="Please select another city jurisdiction (such as Pune) to explore public offices, queue estimates, and document checklists."
            />
          </div>
        )}

        {/* Facility Context Card */}
        {selectedFacility && (
          <div
            id="facility-spatial-card"
            className="rounded-xl border border-[#D8E0DC] dark:border-[#1E354D] bg-[#F8FAF7] dark:bg-[#12273D]/60 p-4 space-y-3"
          >
            <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
              <div className="space-y-1.5 min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-sm sm:text-base font-semibold text-[#0B2035] dark:text-[#EDF2F6]">
                    {selectedFacility.name}
                  </h3>
                  {categoryLabel && (
                    <Badge variant="navy" size="xs">
                      {categoryLabel}
                    </Badge>
                  )}
                  <Badge variant="neutral" size="xs">
                    {selectedFacility.city}, {selectedFacility.state}
                  </Badge>
                  {facilityStatus && (
                    <Badge variant={facilityStatus.variant} size="xs" dot>
                      {facilityStatus.label}
                    </Badge>
                  )}
                </div>

                <div className="flex items-start gap-1.5 text-xs text-[#5A6778] dark:text-[#8EA3B8]">
                  <svg
                    className="w-3.5 h-3.5 mt-0.5 shrink-0"
                    fill="none"
                    viewBox="0 0 24 24"
                    stroke="currentColor"
                    strokeWidth={1.75}
                    aria-hidden="true"
                  >
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      d="M17.657 16.657L13.414 20.9a1.998 1.998 0 01-2.827 0l-4.244-4.243a8 8 0 1111.314 0z"
                    />
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      d="M15 11a3 3 0 11-6 0 3 3 0 016 0z"
                    />
                  </svg>
                  <span>{selectedFacility.address}</span>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {selectedFacility.latitude && selectedFacility.longitude && (
                  <span className="text-[#344054] dark:text-[#C4D1DE] font-mono text-[11px] bg-white dark:bg-[#0D1E30] border border-[#D8E0DC] dark:border-[#1E354D] px-2.5 py-1 rounded-lg tabular-nums">
                    {selectedFacility.latitude.toFixed(4)}&deg; N,{' '}
                    {selectedFacility.longitude.toFixed(4)}&deg; E
                  </span>
                )}
                {osmUrl && (
                  <a
                    href={osmUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-xs font-medium text-[#087F78] dark:text-[#2BB5AC] hover:underline underline-offset-2 bg-white dark:bg-[#0D1E30] border border-[#B7DFDB] dark:border-[#1C5552] px-2.5 py-1 rounded-lg transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#087F78]"
                    title="Open coordinates in OpenStreetMap"
                  >
                    <span>{t('discovery.viewMap')}</span>
                    <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden="true">
                      <path strokeLinecap="round" strokeLinejoin="round" d="M10 6H6a2 2 0 00-2 2v10a2 2 0 002 2h10a2 2 0 002-2v-4M14 4h6m0 0v6m0-6L10 14" />
                    </svg>
                  </a>
                )}
              </div>
            </div>

            {otherFacilityServices.length > 0 && (
              <div className="pt-3 border-t border-[#D8E0DC] dark:border-[#1E354D] space-y-2">
                <div className="text-xs font-medium text-[#5A6778] dark:text-[#8EA3B8]">
                  {t('discovery.otherDesks', { count: otherFacilityServices.length })}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {otherFacilityServices.map((otherSvc) => (
                    <button
                      key={otherSvc.id}
                      type="button"
                      onClick={() => onSelectDemoService(otherSvc.id)}
                      className="text-xs bg-white dark:bg-[#0D1E30] hover:bg-[#E6F4F2] dark:hover:bg-[#0D3333] text-[#344054] dark:text-[#C4D1DE] hover:text-[#087F78] dark:hover:text-[#7CE0D9] border border-[#D8E0DC] dark:border-[#1E354D] hover:border-[#B7DFDB] dark:hover:border-[#1C5552] px-2.5 py-1 rounded-lg transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#087F78]"
                    >
                      {otherSvc.name} &rarr;
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </Card>

      {/* Error Alert */}
      {demoQueueError && (
        <Alert variant="error" title={t('discovery.catalogNotice')}>
          {demoQueueError}
        </Alert>
      )}

      {/* Queue Projection Card */}
      {demoQueueLoading ? (
        <LoadingState
          title={t('queue.queryingEngine')}
          description={t('queue.calculatingBounds')}
        />
      ) : demoQueueStatus && selectedDemoService ? (
        <Card id="demo-wait-projection" className="space-y-5">
          {/* Header & Operational Status */}
          <div className="flex flex-col gap-2 border-b border-[#D8E0DC] dark:border-[#1E354D] pb-4">
            <div className="flex flex-wrap items-center gap-2">
              {demoQueueStatus.estimated_wait.is_available ? (
                <Badge variant="success" size="xs" dot>
                  {t('queue.estimateAvailable')}
                </Badge>
              ) : (
                <Badge variant="warning" size="xs" dot>
                  {t('queue.estimateUnavailable')}
                </Badge>
              )}

              {operationalStatus && (
                <Badge
                  variant={getOperationalBadgeVariant(operationalStatus)}
                  size="xs"
                >
                  {operationalStatus.status.replace(/_/g, ' ')}
                </Badge>
              )}
            </div>

            <h3 className="text-lg sm:text-xl font-semibold text-[#0B2035] dark:text-[#EDF2F6]">
              {selectedDemoService.name}
            </h3>
            {selectedDemoService.description && (
              <p className="text-xs sm:text-sm text-[#5A6778] dark:text-[#8EA3B8]">
                {selectedDemoService.description}
              </p>
            )}
            {operationalStatus?.message && (
              <p className="text-xs text-[#344054] dark:text-[#C4D1DE] bg-[#F8FAF7] dark:bg-[#12273D]/60 border border-[#D8E0DC] dark:border-[#1E354D] rounded-lg px-3 py-2 mt-1">
                {operationalStatus.message}
              </p>
            )}
          </div>

          {/* Core Metrics Grid */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="bg-[#F8FAF7] dark:bg-[#12273D]/60 p-4 rounded-xl border border-[#D8E0DC] dark:border-[#1E354D] flex flex-col justify-between gap-1.5">
              <span className="text-xs font-medium text-[#5A6778] dark:text-[#8EA3B8]">
                {t('queue.peopleAheadLabel')}
              </span>
              <div
                id="demo-people-ahead"
                className="text-3xl font-semibold text-[#0B2035] dark:text-[#EDF2F6] tracking-tight tabular-nums"
              >
                {demoQueueStatus.people_ahead}
              </div>
              <span className="text-xs text-[#5A6778] dark:text-[#8EA3B8]">
                {t('queue.waitingParticipants')}
              </span>
            </div>

            <div className="bg-[#F8FAF7] dark:bg-[#12273D]/60 p-4 rounded-xl border border-[#D8E0DC] dark:border-[#1E354D] flex flex-col justify-between gap-1.5">
              <span className="text-xs font-medium text-[#5A6778] dark:text-[#8EA3B8]">
                {t('queue.activeCountersLabel')}
              </span>
              <div
                id="demo-active-counters"
                className={`text-3xl font-semibold tracking-tight tabular-nums ${
                  demoQueueStatus.active_counters > 0
                    ? 'text-[#087F78] dark:text-[#2BB5AC]'
                    : 'text-[#667085] dark:text-[#5C738A]'
                }`}
              >
                {demoQueueStatus.active_counters}
              </div>
              <span className="text-xs text-[#5A6778] dark:text-[#8EA3B8]">
                {t('queue.servingDesksActive')}
              </span>
            </div>

            <div className="bg-[#F8FAF7] dark:bg-[#12273D]/60 p-4 rounded-xl border border-[#D8E0DC] dark:border-[#1E354D] flex flex-col justify-between gap-1.5">
              <span className="text-xs font-medium text-[#5A6778] dark:text-[#8EA3B8]">
                {t('queue.deterministicProjection')}
              </span>

              <div>
                {demoQueueStatus.estimated_wait?.is_available ? (
                  <div className="space-y-1">
                    <div className="text-2xl sm:text-3xl font-semibold text-[#0B2035] dark:text-[#EDF2F6] tracking-tight tabular-nums">
                      {demoQueueStatus.estimated_wait.lower_minutes}&ndash;
                      {demoQueueStatus.estimated_wait.upper_minutes}{' '}
                      <span className="text-sm font-medium text-[#5A6778] dark:text-[#8EA3B8]">
                        {t('queue.minutes')}
                      </span>
                    </div>
                    <div className="text-xs text-[#5A6778] dark:text-[#8EA3B8] flex flex-wrap items-center gap-1.5 tabular-nums">
                      <span>
                        {t('queue.expected', {
                          mins: demoQueueStatus.estimated_wait.expected_minutes ?? 0,
                        })}
                      </span>
                      {demoQueueStatus.estimated_wait.confidence && (
                        <Badge
                          variant={
                            demoQueueStatus.estimated_wait.confidence === 'HIGH'
                              ? 'success'
                              : demoQueueStatus.estimated_wait.confidence === 'MEDIUM'
                                ? 'primary'
                                : 'warning'
                          }
                          size="xs"
                        >
                          {t('queue.confidence', {
                            level:
                              demoQueueStatus.estimated_wait.confidence === 'HIGH'
                                ? t('queue.confidenceHigh')
                                : demoQueueStatus.estimated_wait.confidence === 'MEDIUM'
                                  ? t('queue.confidenceMedium')
                                  : t('queue.confidenceLow'),
                          })}
                        </Badge>
                      )}
                    </div>
                  </div>
                ) : (
                  <div id="demo-unavailable-msg" className="space-y-1 py-0.5">
                    <div className="text-sm font-semibold text-[#8A5A12] dark:text-[#F0C878]">
                      {t('queue.estimateUnavailable')}
                    </div>
                    <p className="text-xs text-[#6B4610] dark:text-[#F0C878]/90">
                      {demoQueueStatus.estimated_wait?.reason || t('queue.zeroFabricationSubtitle')}
                    </p>
                    <p className="text-[11px] text-[#5A6778] dark:text-[#8EA3B8]">
                      {t('queue.policyNote')}
                    </p>
                  </div>
                )}
              </div>

              <span className="text-[11px] text-[#5A6778] dark:text-[#8EA3B8]">
                {demoQueueStatus.estimated_wait?.is_available
                  ? t('queue.mathRangeSubtitle')
                  : t('queue.zeroFabricationSubtitle')}
              </span>
            </div>
          </div>

          {/* Mathematical Signals */}
          {demoQueueStatus.estimated_wait?.is_available && (
            <details className="group p-3.5 rounded-xl bg-[#F8FAF7] dark:bg-[#12273D]/60 border border-[#D8E0DC] dark:border-[#1E354D] text-xs text-[#344054] dark:text-[#C4D1DE]">
              <summary className="font-medium text-[#0B2035] dark:text-[#EDF2F6] flex items-center justify-between cursor-pointer select-none">
                <span className="tabular-nums">
                  {t('queue.sampleBaseline', {
                    count: demoQueueStatus.estimated_wait.sample_size ?? 0,
                  })}
                </span>
                <span className="text-[11px] text-[#087F78] dark:text-[#2BB5AC] group-open:hidden">
                  View details &darr;
                </span>
                <span className="text-[11px] text-[#5A6778] dark:text-[#8EA3B8] hidden group-open:inline">
                  Hide details &uarr;
                </span>
              </summary>
              <div className="pt-2.5 mt-2.5 border-t border-[#D8E0DC] dark:border-[#1E354D] space-y-1 tabular-nums">
                {typeof demoQueueStatus.estimated_wait.supporting_signals?.service_rate_per_hour ===
                  'number' && (
                  <div className="text-[#5A6778] dark:text-[#8EA3B8]">
                    {t('queue.counterThroughput', {
                      rate: (
                        demoQueueStatus.estimated_wait.supporting_signals
                          .service_rate_per_hour as number
                      ).toFixed(1),
                    })}
                  </div>
                )}
                {typeof demoQueueStatus.estimated_wait.supporting_signals?.simulation_notice ===
                  'string' && (
                  <div className="text-[11px] text-[#8A5A12] dark:text-[#F0C878] font-medium">
                    {t('queue.notice')}{' '}
                    {String(demoQueueStatus.estimated_wait.supporting_signals.simulation_notice)}
                  </div>
                )}
              </div>
            </details>
          )}

          {/* Primary Actions */}
          <div className="pt-3 flex flex-col sm:flex-row items-center justify-between gap-3 border-t border-[#D8E0DC] dark:border-[#1E354D]">
            <span className="text-xs text-[#5A6778] dark:text-[#8EA3B8]">
              {t('queue.readyToTakeSpot')}
            </span>
            <div className="flex flex-col sm:flex-row items-center gap-2 w-full sm:w-auto">
              <Button
                id="btn-plan-visit"
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  document
                    .getElementById('smart-visit-planner-section')
                    ?.scrollIntoView({ behavior: 'smooth' })
                }}
                className="w-full sm:w-auto"
              >
                {t('planner.planVisitBtn')}
              </Button>
              <Button
                id="btn-test-in-token-desk"
                type="button"
                variant="primary"
                size="sm"
                onClick={() => onTestServiceInTokenDesk(selectedDemoService.id)}
                className="w-full sm:w-auto"
              >
                <span>{t('queue.issueTokenForService')}</span>
                <span aria-hidden="true">&rarr;</span>
              </Button>
            </div>
          </div>
        </Card>
      ) : selectedDemoService ? (
        <Card className="text-center space-y-4">
          <div className="max-w-md mx-auto space-y-1">
            <h3 className="text-lg font-semibold text-[#0B2035] dark:text-[#EDF2F6]">
              {selectedDemoService.name}
            </h3>
            <p className="text-xs text-[#5A6778] dark:text-[#8EA3B8]">
              {selectedFacility?.name} &bull; {selectedCity}
            </p>
            <p className="text-xs text-[#344054] dark:text-[#C4D1DE] pt-1">
              Check current queue status or review the document checklist for this counter.
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2.5">
            <Button
              type="button"
              variant="primary"
              size="sm"
              onClick={() => onCheckQueue?.()}
            >
              Check Queue Status
            </Button>
            <Button
              id="btn-plan-visit"
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                document
                  .getElementById('smart-visit-planner-section')
                  ?.scrollIntoView({ behavior: 'smooth' })
              }}
            >
              {t('planner.planVisitBtn')}
            </Button>
          </div>
        </Card>
      ) : (
        <Card>
          <EmptyState
            compact
            title={t('discovery.emptyPrompt')}
            description="Select a city, facility, and service counter above to view wait projections."
          />
        </Card>
      )}
    </section>
  )
}

export default IndiaDemoExplorer
