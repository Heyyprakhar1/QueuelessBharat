import { useEffect, useState } from 'react'
import type React from 'react'
import {
  localizeDemoServiceDescription,
  localizeEnum,
  localizeEstimateReason,
  localizeOperationalMessage,
  useLanguage,
} from '../i18n'
import type { Location, OperationalStatus, QueueStatusResponse, Service } from '../types/queue'
import {
  classifyEstimateState,
  formatFreshnessAge,
} from '../utils/estimatePresentation'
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

function getFacilityStatusBadge(
  status: string | undefined,
  lang: 'en' | 'hi'
): {
  label: string
  variant: 'success' | 'warning' | 'danger' | 'neutral'
} {
  const normalized = (status || '').trim().toUpperCase()
  const label = status
    ? localizeEnum('location_status', status, lang)
    : lang === 'hi'
      ? 'स्थिति अपुष्ट'
      : 'Status unverified'
  if (normalized === 'ACTIVE' || normalized === 'OPEN' || normalized === 'OPERATIONAL') {
    return { label, variant: 'success' }
  }
  if (normalized === 'PAUSED' || normalized === 'LIMITED' || normalized === 'MAINTENANCE') {
    return { label, variant: 'warning' }
  }
  if (normalized === 'CLOSED' || normalized === 'INACTIVE') {
    return { label, variant: 'danger' }
  }
  return { label, variant: 'neutral' }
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
  const { language, t } = useLanguage()
  const isHi = language === 'hi'
  const selectedFacility = facilities.find((f) => f.id === selectedFacilityId)
  const selectedDemoService = facilityServices.find((s) => s.id === selectedDemoServiceId)
  const otherFacilityServices = facilityServices.filter((s) => s.id !== selectedDemoServiceId)

  const activeCityList =
    cities.length > 0 ? Array.from(new Set([...cities, ...ALL_20_CITIES])) : ALL_20_CITIES

  const categoryLabel = selectedFacility?.category
    ? localizeEnum('category', selectedFacility.category, language)
    : ''

  const facilityStatus = selectedFacility
    ? getFacilityStatusBadge(selectedFacility.status, language)
    : null

  const osmUrl =
    selectedFacility?.latitude && selectedFacility?.longitude
      ? `https://www.openstreetmap.org/?mlat=${selectedFacility.latitude}&mlon=${selectedFacility.longitude}#map=16/${selectedFacility.latitude}/${selectedFacility.longitude}`
      : null

  const operationalStatus = demoQueueStatus?.operational_status

  // Track elapsed wall-clock seconds since the current estimate snapshot arrived so an
  // initially fresh estimate transitions cleanly to stale/historical while page stays open.
  const [receivedAtMs, setReceivedAtMs] = useState<number>(() => Date.now())
  const [nowMs, setNowMs] = useState<number>(() => Date.now())
  useEffect(() => {
    const ts = Date.now()
    setReceivedAtMs(ts)
    setNowMs(ts)
  }, [demoQueueStatus])
  useEffect(() => {
    if (!demoQueueStatus?.estimated_wait?.is_available) return
    const id = window.setInterval(() => setNowMs(Date.now()), 15_000)
    return () => window.clearInterval(id)
  }, [demoQueueStatus])

  const elapsedSeconds = Math.max(0, Math.floor((nowMs - receivedAtMs) / 1000))
  const estimatePresentation = classifyEstimateState(demoQueueStatus?.estimated_wait, {
    isSimulated: demoQueueStatus?.is_simulated,
    elapsedSeconds,
  })
  const freshnessAgeText = formatFreshnessAge(
    estimatePresentation.effectiveFreshnessSeconds,
    language
  )

  return (
    <section aria-labelledby="service-discovery-heading" className="space-y-5">
      <Card className="space-y-5">
        {/* Section Header */}
        <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 border-b border-[var(--qb-border)] pb-4">
          <div className="space-y-1">
            <h2
              id="service-discovery-heading"
              className="text-xl sm:text-2xl font-semibold tracking-tight text-[var(--qb-text)]"
            >
              {t('discovery.heading')}
            </h2>
            <p className="text-xs sm:text-sm text-[var(--qb-text-muted)] max-w-2xl leading-relaxed">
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
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-3 items-end">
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
                  className="text-xs font-medium text-[var(--qb-text-secondary)] truncate"
                >
                  {t('discovery.step2Facility')}
                </label>
                <span className="text-[11px] font-medium text-[var(--qb-text-muted)] tabular-nums shrink-0 whitespace-nowrap">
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
                  className="text-xs font-medium text-[var(--qb-text-secondary)] truncate"
                >
                  {t('discovery.step3Service')}
                </label>
                <span className="text-[11px] font-medium text-[var(--qb-text-muted)] tabular-nums shrink-0 whitespace-nowrap">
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
              {demoQueueLoading ? t('common.loading') : isHi ? 'कतार देखें' : 'Check Queue'}
            </Button>
          </div>
        </div>

        {/* Empty Facilities Notice */}
        {!facilitiesLoading && !facilitiesError && facilities.length === 0 && (
          <div id="empty-facilities-notice">
            <EmptyState
              compact
              title={
                isHi
                  ? `${selectedCity} में अभी कोई पंजीकृत सेवा केंद्र नहीं है`
                  : `No registered public facilities in ${selectedCity}`
              }
              description={
                isHi
                  ? 'अन्य शहर (जैसे पुणे) चुनकर सेवा केंद्र, प्रतीक्षा अनुमान और दस्तावेज़ सूची देखें।'
                  : 'Please select another city jurisdiction (such as Pune) to explore public offices, queue estimates, and document checklists.'
              }
            />
          </div>
        )}

        {/* Facility Context Card */}
        {selectedFacility && (
          <div
            id="facility-spatial-card"
            className="rounded-xl border border-[var(--qb-border)] bg-[var(--qb-surface-subtle)] p-4 space-y-3"
          >
            <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
              <div className="space-y-1.5 min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-sm sm:text-base font-semibold text-[var(--qb-text)]">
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

                <div className="flex items-start gap-1.5 text-xs text-[var(--qb-text-muted)]">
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
                  <span className="text-[var(--qb-text-secondary)] font-mono text-[11px] bg-[var(--qb-surface)] border border-[var(--qb-border)] px-2.5 py-1 rounded-lg tabular-nums">
                    {selectedFacility.latitude.toFixed(4)}&deg; N,{' '}
                    {selectedFacility.longitude.toFixed(4)}&deg; E
                  </span>
                )}
                {osmUrl && (
                  <a
                    href={osmUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-xs font-medium text-[var(--qb-accent)] hover:underline underline-offset-2 bg-[var(--qb-surface)] border border-[var(--qb-ok-line)] px-2.5 py-1 rounded-lg transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--qb-ring)]"
                    title={
                      isHi ? 'OpenStreetMap में स्थान खोलें' : 'Open coordinates in OpenStreetMap'
                    }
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
              <div className="pt-3 border-t border-[var(--qb-border)] space-y-2">
                <div className="text-xs font-medium text-[var(--qb-text-muted)]">
                  {t('discovery.otherDesks', { count: otherFacilityServices.length })}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {otherFacilityServices.map((otherSvc) => (
                    <button
                      key={otherSvc.id}
                      type="button"
                      onClick={() => onSelectDemoService(otherSvc.id)}
                      className="text-xs bg-[var(--qb-surface)] hover:bg-[var(--qb-accent-soft)] text-[var(--qb-text-secondary)] hover:text-[var(--qb-accent)] border border-[var(--qb-border)] hover:border-[var(--qb-ok-line)] px-2.5 py-1 rounded-lg transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--qb-ring)]"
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
          <div className="flex flex-col gap-2 border-b border-[var(--qb-border)] pb-4">
            <div className="flex flex-wrap items-center gap-2">
              {estimatePresentation.state === 'fresh' && (
                <Badge variant="success" size="xs" dot>
                  {isHi ? 'अनुमानित प्रतीक्षा समय' : 'Estimated waiting time'}
                </Badge>
              )}
              {(estimatePresentation.state === 'stale_historical' ||
                estimatePresentation.state === 'simulated_stale') && (
                <Badge variant="warning" size="xs" dot>
                  {isHi ? 'पिछला अनुमान' : 'Historical estimate'}
                </Badge>
              )}
              {estimatePresentation.state === 'simulated' && (
                <Badge variant="warning" size="xs" dot>
                  {isHi ? 'सिमुलेटेड अनुमान' : 'Simulated estimate'}
                </Badge>
              )}
              {estimatePresentation.state === 'unverified_freshness' && (
                <Badge variant="warning" size="xs" dot>
                  {isHi ? 'डेटा समय अपुष्ट' : 'Freshness unverified'}
                </Badge>
              )}
              {estimatePresentation.state === 'unavailable' && (
                <Badge variant="warning" size="xs" dot>
                  {t('queue.estimateUnavailable')}
                </Badge>
              )}

              {operationalStatus && (
                <Badge
                  variant={getOperationalBadgeVariant(operationalStatus)}
                  size="xs"
                >
                  {localizeEnum('operational_status', operationalStatus.status, language)}
                </Badge>
              )}
            </div>

            <h3 className="text-lg sm:text-xl font-semibold text-[var(--qb-text)]">
              {selectedDemoService.name}
            </h3>
            {selectedDemoService.description && (
              <p className="text-xs sm:text-sm text-[var(--qb-text-muted)]">
                {localizeDemoServiceDescription(selectedDemoService.description, language)}
              </p>
            )}
            {operationalStatus?.message && (
              <p className="text-xs text-[var(--qb-text-secondary)] bg-[var(--qb-surface-subtle)] border border-[var(--qb-border)] rounded-lg px-3 py-2 mt-1">
                {localizeOperationalMessage(
                  {
                    status: operationalStatus.status,
                    peopleAhead: demoQueueStatus.people_ahead,
                    openCounters:
                      operationalStatus.open_counters ?? demoQueueStatus.active_counters,
                    occupiedCounters: operationalStatus.occupied_counters,
                    availableCounters: operationalStatus.available_counters,
                    counterCapacityVerified: operationalStatus.counter_capacity_verified,
                    rawMessage: operationalStatus.message,
                  },
                  language
                )}
              </p>
            )}
          </div>

          {/* Core Metrics Grid */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="bg-[var(--qb-surface-subtle)] p-4 rounded-xl border border-[var(--qb-border)] flex flex-col justify-between gap-1.5">
              <span className="text-xs font-medium text-[var(--qb-text-muted)]">
                {t('queue.peopleAheadLabel')}
              </span>
              <div
                id="demo-people-ahead"
                className="text-3xl font-semibold text-[var(--qb-text)] tracking-tight tabular-nums"
              >
                {demoQueueStatus.people_ahead}
              </div>
              <span className="text-xs text-[var(--qb-text-muted)]">
                {t('queue.waitingParticipants')}
              </span>
            </div>

            <div className="bg-[var(--qb-surface-subtle)] p-4 rounded-xl border border-[var(--qb-border)] flex flex-col justify-between gap-1.5">
              <span className="text-xs font-medium text-[var(--qb-text-muted)]">
                {t('queue.activeCountersLabel')}
              </span>
              <div
                id="demo-active-counters"
                className={`text-3xl font-semibold tracking-tight tabular-nums ${
                  demoQueueStatus.active_counters > 0
                    ? 'text-[var(--qb-accent)]'
                    : 'text-[var(--qb-text-muted)]'
                }`}
              >
                {demoQueueStatus.active_counters}
              </div>
              <span className="text-xs text-[var(--qb-text-muted)]">
                {isHi
                  ? 'सक्रिय (खोले गए) काउंटर — स्टाफ़-युक्त काउंटरों से भिन्न हो सकते हैं'
                  : 'Configured active desks (distinct from staffed desks)'}
              </span>
            </div>

            <div className="bg-[var(--qb-surface-subtle)] p-4 rounded-xl border border-[var(--qb-border)] flex flex-col justify-between gap-1.5">
              <span className="text-xs font-medium text-[var(--qb-text-muted)]">
                {t('queue.deterministicProjection')}
              </span>

              <div>
                {demoQueueStatus.estimated_wait?.is_available ? (
                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {estimatePresentation.isSimulated && (
                        <Badge variant="warning" size="xs">
                          {isHi ? 'सिमुलेटेड अनुमान' : 'Simulated estimate'}
                        </Badge>
                      )}
                      {estimatePresentation.isHistoricalOrStale && (
                        <Badge variant="warning" size="xs">
                          {isHi
                            ? `पिछला अनुमान (${freshnessAgeText})`
                            : `Historical estimate (${freshnessAgeText})`}
                        </Badge>
                      )}
                      {estimatePresentation.isFreshnessUnverified && (
                        <Badge variant="warning" size="xs">
                          {isHi ? 'डेटा समय अपुष्ट' : 'Freshness unverified'}
                        </Badge>
                      )}
                    </div>
                    <div className="text-2xl sm:text-3xl font-semibold text-[var(--qb-text)] tracking-tight tabular-nums">
                      {demoQueueStatus.estimated_wait.lower_minutes}&ndash;
                      {demoQueueStatus.estimated_wait.upper_minutes}{' '}
                      <span className="text-sm font-medium text-[var(--qb-text-muted)]">
                        {t('queue.minutes')}
                      </span>
                    </div>
                    <div className="text-xs text-[var(--qb-text-muted)] flex flex-wrap items-center gap-1.5 tabular-nums">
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
                            level: localizeEnum(
                              'confidence',
                              demoQueueStatus.estimated_wait.confidence,
                              language
                            ),
                          })}
                        </Badge>
                      )}
                    </div>
                    {estimatePresentation.isHistoricalOrStale && (
                      <p className="text-[11px] leading-snug text-[var(--qb-warn-ink)]">
                        {isHi
                          ? `नवीनतम डेटा ${freshnessAgeText} का है। यह केवल पिछला अनुमान है — वर्तमान प्रतीक्षा समय नहीं। इसलिए स्मार्ट विज़िट प्लानर आगमन सुझाव नहीं दिखा रहा।`
                          : `Latest session data is from ${freshnessAgeText}. This is a historical estimate only — not a current live estimate. Smart Visit Planner pauses arrival recommendations.`}
                      </p>
                    )}
                    {estimatePresentation.isFreshnessUnverified && (
                      <p className="text-[11px] leading-snug text-[var(--qb-warn-ink)]">
                        {isHi
                          ? 'डेटा अपडेट होने का समय उपलब्ध नहीं है; इसे वर्तमान लाइव अनुमान नहीं माना गया है।'
                          : 'Data freshness timestamp is missing; this estimate is not treated as a current live estimate.'}
                      </p>
                    )}
                  </div>
                ) : (
                  <div id="demo-unavailable-msg" className="space-y-1 py-0.5">
                    <div className="text-sm font-semibold text-[var(--qb-warn-ink)]">
                      {t('queue.estimateUnavailable')}
                    </div>
                    <p className="text-xs text-[var(--qb-warn-ink)]">
                      {demoQueueStatus.estimated_wait?.reason
                        ? localizeEstimateReason(demoQueueStatus.estimated_wait.reason, language)
                        : t('queue.zeroFabricationSubtitle')}
                    </p>
                    <p className="text-[11px] text-[var(--qb-text-muted)]">
                      {t('queue.policyNote')}
                    </p>
                  </div>
                )}
              </div>

              <span className="text-[11px] text-[var(--qb-text-muted)]">
                {demoQueueStatus.estimated_wait?.is_available
                  ? t('queue.mathRangeSubtitle')
                  : t('queue.zeroFabricationSubtitle')}
              </span>
            </div>
          </div>

          {/* Mathematical Signals */}
          {demoQueueStatus.estimated_wait?.is_available && (
            <details className="group p-3.5 rounded-xl bg-[var(--qb-surface-subtle)] border border-[var(--qb-border)] text-xs text-[var(--qb-text-secondary)]">
              <summary className="font-medium text-[var(--qb-text)] flex items-center justify-between cursor-pointer select-none">
                <span className="tabular-nums">
                  {t('queue.sampleBaseline', {
                    count: demoQueueStatus.estimated_wait.sample_size ?? 0,
                  })}
                </span>
                <span className="text-[11px] text-[var(--qb-accent)] group-open:hidden">
                  {isHi ? 'विवरण देखें' : 'View details'} &darr;
                </span>
                <span className="text-[11px] text-[var(--qb-text-muted)] hidden group-open:inline">
                  {isHi ? 'विवरण छिपाएँ' : 'Hide details'} &uarr;
                </span>
              </summary>
              <div className="pt-2.5 mt-2.5 border-t border-[var(--qb-border)] space-y-1 tabular-nums">
                {typeof demoQueueStatus.estimated_wait.supporting_signals?.service_rate_per_hour ===
                  'number' && (
                  <div className="text-[var(--qb-text-muted)]">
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
                  <div className="text-[11px] text-[var(--qb-warn-ink)] font-medium">
                    {t('queue.notice')}{' '}
                    {isHi
                      ? 'यह केवल परीक्षण के लिए सिमुलेटेड डेटा है — वास्तविक केंद्र की लाइव स्थिति नहीं है।'
                      : String(demoQueueStatus.estimated_wait.supporting_signals.simulation_notice)}
                  </div>
                )}
              </div>
            </details>
          )}

          {/* Primary Actions */}
          <div className="pt-3 flex flex-col sm:flex-row items-center justify-between gap-3 border-t border-[var(--qb-border)]">
            <span className="text-xs text-[var(--qb-text-muted)]">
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
            <h3 className="text-lg font-semibold text-[var(--qb-text)]">
              {selectedDemoService.name}
            </h3>
            <p className="text-xs text-[var(--qb-text-muted)]">
              {selectedFacility?.name} &bull; {selectedCity}
            </p>
            <p className="text-xs text-[var(--qb-text-secondary)] pt-1">
              {isHi
                ? 'इस काउंटर की वर्तमान कतार स्थिति देखें या आवश्यक दस्तावेज़ सूची जाँचें।'
                : 'Check current queue status or review the document checklist for this counter.'}
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2.5">
            <Button
              type="button"
              variant="primary"
              size="sm"
              onClick={() => onCheckQueue?.()}
            >
              {isHi ? 'कतार की स्थिति देखें' : 'Check Queue Status'}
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
            description={
              isHi
                ? 'अनुमानित प्रतीक्षा समय देखने के लिए ऊपर से शहर, केंद्र और सेवा चुनें।'
                : 'Select a city, facility, and service counter above to view wait projections.'
            }
          />
        </Card>
      )}
    </section>
  )
}

export default IndiaDemoExplorer
