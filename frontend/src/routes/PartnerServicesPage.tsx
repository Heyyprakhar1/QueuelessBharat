import type React from 'react'
import { WORKSPACE_COPY, useLanguage, usePortalText } from '../i18n'
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react'
import {
  fetchFacilityServices,
  updateServiceAvailability,
  updateServiceSettings,
} from '../api/operations'
import type { QrPosterTarget } from '../components/partner/QrPosterDialog'
import {
  AvailabilityStateBadge,
  PartnerBadge,
  PartnerIcon,
  PartnerPanel,
  partnerBtn,
  partnerBtnPrimary,
  partnerBtnSm,
  partnerInput,
} from '../components/partner/PartnerPrimitives'
import { Dialog } from '../components/ui'
import { ActionMenu } from '../components/ui/ActionMenu'
import { usePartner } from '../context/PartnerContext'
import type { FacilityServiceSummaryItem, ServiceAvailabilityStatus } from '../types/operations'

const QrPosterDialog = lazy(() =>
  import('../components/partner/QrPosterDialog').then((m) => ({ default: m.QrPosterDialog }))
)

export const PartnerServicesPage: React.FC = () => {
  const { language } = useLanguage()
  const { pt, isHi } = usePortalText()
  const wc = WORKSPACE_COPY[language].partner.pages
  const { selectedFacilityId, canManageFacility, refreshSummary, summary, isSimulatedFacility } =
    usePartner()

  const [services, setServices] = useState<FacilityServiceSummaryItem[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<{ msg: string; isError: boolean } | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)

  const [prefixTarget, setPrefixTarget] = useState<FacilityServiceSummaryItem | null>(null)
  const [prefixDraft, setPrefixDraft] = useState('')
  const [qrTarget, setQrTarget] = useState<QrPosterTarget | null>(null)

  const loadSeqRef = useRef(0)
  const activeFacilityRef = useRef(selectedFacilityId)
  const abortRef = useRef<AbortController | null>(null)
  const isHiRef = useRef(isHi)

  useEffect(() => {
    activeFacilityRef.current = selectedFacilityId
  }, [selectedFacilityId])

  useEffect(() => {
    isHiRef.current = isHi
  }, [isHi])

  const loadServices = useCallback(async () => {
    abortRef.current?.abort()
    const targetFacilityId = selectedFacilityId
    if (!targetFacilityId || !canManageFacility) {
      setServices([])
      setError(null)
      setLoading(false)
      return
    }
    const controller = new AbortController()
    abortRef.current = controller
    const seq = ++loadSeqRef.current
    setLoading(true)
    setError(null)
    try {
      const data = await fetchFacilityServices(targetFacilityId, controller.signal)
      if (seq !== loadSeqRef.current || activeFacilityRef.current !== targetFacilityId) return
      setServices(data)
    } catch (err) {
      if (
        (err instanceof DOMException && err.name === 'AbortError') ||
        (err instanceof Error && err.name === 'AbortError') ||
        seq !== loadSeqRef.current ||
        activeFacilityRef.current !== targetFacilityId
      ) {
        return
      }
      const isHindi = isHiRef.current
      setError(
        err instanceof Error
          ? err.message
          : isHindi
            ? 'केंद्र सेवाएँ लोड नहीं हो सकीं'
            : 'Unable to load facility services'
      )
    } finally {
      if (seq === loadSeqRef.current) setLoading(false)
    }
  }, [selectedFacilityId, canManageFacility])

  useEffect(() => {
    document.title = isHi
      ? 'सेवाएँ — पार्टनर पोर्टल — QueuelessBharat'
      : 'Services — Partner Portal — QueuelessBharat'
  }, [isHi])

  useEffect(() => {
    setServices([])
    setError(null)
    setNotice(null)
    setPrefixTarget(null)
    setQrTarget(null)
    void loadServices()
    return () => {
      loadSeqRef.current += 1
      abortRef.current?.abort()
    }
  }, [loadServices])

  if (!canManageFacility) {
    return (
      <div
        role="alert"
        className="p-5 rounded-[10px] border border-[var(--qb-err-line)] bg-[var(--qb-err-bg)] text-[var(--qb-err-ink)] text-[13px]"
      >
        {pt('Facility manager or platform administrator permissions are required to manage service availability and token prefixes.')}
      </div>
    )
  }

  const handleAvailability = async (
    svc: FacilityServiceSummaryItem,
    next: ServiceAvailabilityStatus
  ) => {
    setBusyId(svc.id)
    setNotice(null)
    try {
      await updateServiceAvailability(svc.id, { availability_status: next })
      setNotice({
        msg: `"${svc.name}" availability set to ${next.replace(/_/g, ' ')}.`,
        isError: false,
      })
      await Promise.all([loadServices(), refreshSummary()])
    } catch (err) {
      setNotice({
        msg: err instanceof Error ? err.message : 'Unable to update service availability',
        isError: true,
      })
    } finally {
      setBusyId(null)
    }
  }

  const handleSavePrefix = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!prefixTarget) return
    setBusyId(prefixTarget.id)
    setNotice(null)
    try {
      const cleaned = prefixDraft.trim().toUpperCase()
      await updateServiceSettings(prefixTarget.id, {
        token_prefix: cleaned || null,
      })
      setNotice({
        msg: `Updated future token prefix for "${prefixTarget.name}"${cleaned ? ` to ${cleaned}` : ' (cleared)'}. Existing tokens remain unchanged.`,
        isError: false,
      })
      setPrefixTarget(null)
      await loadServices()
    } catch (err) {
      setNotice({
        msg: err instanceof Error ? err.message : 'Unable to update token prefix',
        isError: true,
      })
    } finally {
      setBusyId(null)
    }
  }

  const hasUnknownAvailability = services.some((s) => s.availability_status === 'unknown')

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-[22px] font-semibold tracking-[-0.025em] text-[var(--qb-text)]">
            {wc.servicesTitle}
          </h1>
          <p className="text-[13px] text-[var(--qb-text-muted)] mt-1">
            {wc.servicesSubtitle}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {summary?.facility.slug && (
            <button
              type="button"
              id="btn-facility-qr"
              onClick={() =>
                setQrTarget({
                  kind: 'facility',
                  facilityName: summary.facility.name,
                  facilitySlug: summary.facility.slug,
                  facilityCity: summary.facility.city,
                  isSimulated: isSimulatedFacility || summary.facility.data_provenance === 'simulated',
                  isLiveQueueOpen: summary.facility.is_live_queue_eligible,
                  isPublished: summary.facility.publication_status === 'published',
                  isVerified: summary.facility.verification_status === 'verified',
                  partnershipStatus: summary.facility.partnership_status,
                  publicAppBaseUrl: summary.public_app_base_url,
                  publicAppOriginStatus: summary.public_app_origin_status,
                  publicAppOriginWarning: summary.public_app_origin_warning,
                })
              }
              className={partnerBtn}
            >
              {PartnerIcon.tv('w-3.5 h-3.5')}
              <span>{pt('Facility QR poster')}</span>
            </button>
          )}
          <button type="button" onClick={() => void loadServices()} className={partnerBtn}>
            {PartnerIcon.refresh('w-3.5 h-3.5')}
            <span>{pt('Refresh')}</span>
          </button>
        </div>
      </div>

      <div className="px-3.5 py-2.5 rounded-lg bg-[var(--ctrl-info-bg)] border border-[var(--ctrl-info-line)] text-[var(--ctrl-info-ink)] text-[12.5px] flex items-start gap-2.5">
        <span className="mt-0.5 shrink-0">{PartnerIcon.shield('w-4 h-4')}</span>
        <span>
          <span className="font-semibold">{pt('Operational controls only:')}</span>{' '}
          {pt('Directory verification and public listing publication remain exclusively governed by Platform Administrators.')}
        </span>
      </div>

      {hasUnknownAvailability && (
        <div
          role="status"
          className="px-3.5 py-2.5 rounded-lg bg-[var(--qb-warn-bg)] border border-[var(--qb-warn-line)] text-[var(--qb-warn-ink)] text-[12.5px]"
        >
          <span className="font-semibold">{pt('Unknown availability:')}</span>{' '}
          {pt('Services marked Unknown (common on legacy simulated fixtures or newly added services) have not had an explicit operational availability state configured yet.')}
        </div>
      )}

      {notice && (
        <div
          role={notice.isError ? 'alert' : 'status'}
          className={`px-3.5 py-2.5 rounded-lg border text-[13px] ${
            notice.isError
              ? 'bg-[var(--qb-err-bg)] border-[var(--qb-err-line)] text-[var(--qb-err-ink)]'
              : 'bg-[var(--qb-ok-bg)] border-[var(--qb-ok-line)] text-[var(--qb-ok-ink)]'
          }`}
        >
          {notice.msg}
        </div>
      )}

      <PartnerPanel>
        {loading ? (
          <div className="p-8 text-center text-[13px] text-[var(--qb-text-muted)]">
            {pt('Loading services…')}
          </div>
        ) : error ? (
          <div className="p-5 flex flex-wrap items-center justify-between gap-2 text-[13px] text-[var(--qb-err-ink)]">
            <span>{error}</span>
            <button type="button" onClick={() => void loadServices()} className={partnerBtn}>
              {pt('Retry')}
            </button>
          </div>
        ) : services.length === 0 ? (
          <div className="p-10 text-center text-[13px] text-[var(--qb-text-muted)]">
            {pt('No services are registered under this facility yet.')}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-[13px] border-collapse">
              <thead>
                <tr className="bg-[var(--qb-surface-subtle)]/55 border-b border-[var(--qb-border)] text-left text-[11.5px] font-semibold text-[var(--qb-text-muted)]">
                  <th className="px-4 py-2.5">{pt('Service')}</th>
                  <th className="px-4 py-2.5">{pt('Intake availability')}</th>
                  <th className="px-4 py-2.5">{pt('Token prefix')}</th>
                  <th className="px-4 py-2.5">{pt('Counter capacity')}</th>
                  <th className="px-4 py-2.5">{pt('Queue')}</th>
                  <th className="px-4 py-2.5 text-right">{pt('Actions')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--qb-border)]">
                {services.map((s) => {
                  const isBusy = busyId === s.id
                  const staffed = s.counters_staffed ?? 0
                  const isAvailable = s.availability_status === 'available'
                  const capacityWarning =
                    isAvailable && (s.counters_active === 0 || staffed === 0)
                  return (
                    <tr key={s.id} className="hover:bg-[var(--qb-surface-subtle)]/30">
                      <td className="px-4 py-3">
                        <div className="font-semibold text-[var(--qb-text)]">{s.name}</div>
                        {s.description && (
                          <div className="text-[11.5px] text-[var(--qb-text-muted)] line-clamp-1 max-w-sm">
                            {s.description}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <AvailabilityStateBadge status={s.availability_status} />
                          {capacityWarning && (
                            <PartnerBadge tone="warn">
                              {s.counters_active === 0 ? pt('No active counters') : pt('Unstaffed')}
                            </PartnerBadge>
                          )}
                        </div>
                      </td>
                      <td className="px-4 py-3 font-mono-num text-[12.5px] font-semibold text-[var(--qb-text)]">
                        {s.token_prefix || (
                          <span className="text-[var(--qb-text-muted)] font-normal">{pt('Default')}</span>
                        )}
                      </td>
                      <td className="px-4 py-3 font-mono-num text-[12px] text-[var(--qb-text-secondary)] whitespace-nowrap">
                        <div>
                          {isHi
                            ? `${s.counters_active} / ${s.counters_total} सक्रिय`
                            : `${s.counters_active} / ${s.counters_total} active`}
                        </div>
                        <div className="text-[11px] text-[var(--qb-text-muted)]">
                          {isHi ? `${staffed} स्टाफ़युक्त` : `${staffed} staffed`}
                        </div>
                      </td>
                      <td className="px-4 py-3 font-mono-num text-[12px] text-[var(--qb-text-secondary)] whitespace-nowrap">
                        {isHi
                          ? `${s.waiting_count} प्रतीक्षा में · ${s.called_count + s.in_service_count} सक्रिय`
                          : `${s.waiting_count} waiting · ${s.called_count + s.in_service_count} active`}
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center justify-end gap-1.5">
                          {isAvailable ? (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleAvailability(s, 'paused')}
                              className={partnerBtnSm}
                            >
                              {pt('Pause intake')}
                            </button>
                          ) : (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleAvailability(s, 'available')}
                              className={partnerBtnSm}
                            >
                              {pt('Resume intake')}
                            </button>
                          )}
                          <ActionMenu
                            ariaLabel={
                              isHi ? `${s.name} के लिए अधिक कार्रवाइयाँ` : `More actions for ${s.name}`
                            }
                            disabled={isBusy}
                            items={[
                              ...(summary?.facility.slug
                                ? [
                                    {
                                      id: 'qr-poster',
                                      label: pt('Printable QR poster'),
                                      description: pt('Public service link only (no credentials).'),
                                      onSelect: () =>
                                        setQrTarget({
                                          kind: 'service',
                                          facilityName: summary.facility.name,
                                          facilitySlug: summary.facility.slug,
                                          facilityCity: summary.facility.city,
                                          serviceId: s.id,
                                          serviceName: s.name,
                                          isSimulated:
                                            isSimulatedFacility ||
                                            summary.facility.data_provenance === 'simulated' ||
                                            s.data_provenance === 'simulated',
                                          isLiveQueueOpen:
                                            s.is_live_queue_eligible &&
                                            s.availability_status === 'available',
                                          isPublished:
                                            summary.facility.publication_status === 'published' &&
                                            s.publication_status === 'published',
                                          isVerified:
                                            summary.facility.verification_status === 'verified' &&
                                            s.verification_status === 'verified',
                                          partnershipStatus: summary.facility.partnership_status,
                                          publicAppBaseUrl: summary.public_app_base_url,
                                          publicAppOriginStatus: summary.public_app_origin_status,
                                          publicAppOriginWarning: summary.public_app_origin_warning,
                                        }),
                                    },
                                  ]
                                : []),
                              {
                                id: 'prefix',
                                label: isHi ? 'टोकन उपसर्ग कॉन्फ़िगर करें' : 'Configure token prefix',
                                description: isHi
                                  ? 'केवल भविष्य में जारी होने वाले टोकन पर लागू होता है।'
                                  : 'Applies strictly to future issued tokens.',
                                onSelect: () => {
                                  setPrefixTarget(s)
                                  setPrefixDraft(s.token_prefix || '')
                                },
                              },
                              ...(s.availability_status !== 'temporarily_unavailable'
                                ? [
                                    {
                                      id: 'temp-unavail',
                                      label: isHi
                                        ? 'अस्थायी रूप से अनुपलब्ध चिह्नित करें'
                                        : 'Mark temporarily unavailable',
                                      description: isHi
                                        ? 'नए चेक-इन रोकता है; मौजूदा कतार पूरी हो सकती है।'
                                        : 'Blocks new check-ins; queue can drain.',
                                      onSelect: () =>
                                        void handleAvailability(s, 'temporarily_unavailable'),
                                    },
                                  ]
                                : []),
                            ]}
                          />
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </PartnerPanel>

      <Dialog
        isOpen={Boolean(prefixTarget)}
        onClose={() => setPrefixTarget(null)}
        titleId="svc-prefix-dialog-title"
        maxWidthClass="max-w-sm"
      >
        {prefixTarget && (
          <form onSubmit={(e) => void handleSavePrefix(e)} className="p-6 space-y-4 bg-[var(--qb-surface)]">
            <h3 id="svc-prefix-dialog-title" className="text-[15px] font-semibold">
              {pt('Token prefix')} — {prefixTarget.name}
            </h3>
            <p className="text-[12.5px] text-[var(--qb-text-muted)]">
              {pt('Applies strictly to newly issued tokens. Existing active or historical token codes are never altered.')}
            </p>
            <div className="space-y-1">
              <label htmlFor="svc-prefix-input" className="block text-xs font-semibold">
                {pt('Prefix (1–8 alphanumeric characters)')}
              </label>
              <input
                id="svc-prefix-input"
                type="text"
                maxLength={8}
                pattern="[A-Za-z0-9]*"
                value={prefixDraft}
                onChange={(e) => setPrefixDraft(e.target.value.toUpperCase())}
                placeholder={pt('e.g. OPD or DL')}
                className={`${partnerInput} font-mono-num uppercase`}
              />
            </div>
            <div className="flex justify-end gap-2 pt-1">
              <button type="button" onClick={() => setPrefixTarget(null)} className={partnerBtn}>
                {pt('Cancel')}
              </button>
              <button
                type="submit"
                disabled={busyId === prefixTarget.id}
                className={partnerBtnPrimary}
              >
                {pt('Save prefix')}
              </button>
            </div>
          </form>
        )}
      </Dialog>

      {qrTarget && (
        <Suspense fallback={null}>
          <QrPosterDialog target={qrTarget} onClose={() => setQrTarget(null)} />
        </Suspense>
      )}
    </div>
  )
}

export default PartnerServicesPage
