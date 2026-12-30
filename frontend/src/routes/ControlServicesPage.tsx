import type React from 'react'
import { WORKSPACE_COPY, useLanguage, usePortalText } from '../i18n'
import { useCallback, useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import {
  createAdminService,
  fetchAdminFacilities,
  fetchAdminFacilityServices,
  reviewAdminService,
  setAdminServicePublication,
} from '../api/adminDirectory'
import { isDevSimulationAllowed } from '../api/directory'
import { parseExplicitFacilityParam } from '../utils/facilityParam'
import {
  CtrlBadge,
  CtrlIcon,
  ctrlBtn,
  ctrlBtnPrimary,
  ctrlBtnSm,
  ctrlInput,
  ctrlSelect,
  formatLabel,
  Panel,
  ProvenanceBadgeCtrl,
  PublicationBadge,
  SectionEmpty,
  SectionError,
  SectionLoading,
  VerificationBadge,
} from '../components/control/ControlPrimitives'
import { Dialog } from '../components/ui'
import { useControlToast } from '../context/ControlToastContext'
import type { AdminFacility, AdminService } from '../types/adminDirectory'
import type {
  PublicationStatus,
  ServiceAvailabilityStatus,
  VerificationStatus,
} from '../types/directory'

export const ControlServicesPage: React.FC = () => {
  const { language } = useLanguage()
  const { pt, isHi } = usePortalText()
  const wc = WORKSPACE_COPY[language].control.pages
  const [searchParams, setSearchParams] = useSearchParams()
  const { notify } = useControlToast()
  const devSimulationEnabled = isDevSimulationAllowed()
  const selectedFacilityId = searchParams.get('facility') || ''

  const [facilities, setFacilities] = useState<AdminFacility[]>([])
  const [facLoading, setFacLoading] = useState(true)
  const [facError, setFacError] = useState<string | null>(null)

  const [services, setServices] = useState<AdminService[]>([])
  const [svcTotal, setSvcTotal] = useState(0)
  const [svcLoading, setSvcLoading] = useState(false)
  const [svcError, setSvcError] = useState<string | null>(null)
  const [includeArchived, setIncludeArchived] = useState(true)
  const [includeSimulated, setIncludeSimulated] = useState(false)

  const [createOpen, setCreateOpen] = useState(false)
  const [newName, setNewName] = useState('')
  const [newDesc, setNewDesc] = useState('')
  const [newAvail, setNewAvail] = useState<ServiceAvailabilityStatus>('unknown')
  const [newSourceTitle, setNewSourceTitle] = useState('')
  const [newSourceUrl, setNewSourceUrl] = useState('')
  const [newNote, setNewNote] = useState('')
  const [creating, setCreating] = useState(false)
  const [createError, setCreateError] = useState<string | null>(null)

  const [actionBusyId, setActionBusyId] = useState<string | null>(null)
  const [pubTargetService, setPubTargetService] = useState<AdminService | null>(null)
  const [pubChoice, setPubChoice] = useState<PublicationStatus>('published')
  const [pubNote, setPubNote] = useState('')
  const [pubError, setPubError] = useState<string | null>(null)

  const loadFacilities = useCallback(
    (signal?: AbortSignal) => {
      setFacLoading(true)
      setFacError(null)
      fetchAdminFacilities(
        {
          include_archived: true,
          include_simulated: devSimulationEnabled && includeSimulated,
          limit: 100,
          offset: 0,
        },
        signal
      )
        .then((res) => {
          if (signal?.aborted) return
          setFacilities(res.items)
          if (!parseExplicitFacilityParam(window.location.search).present && res.items.length > 0) {
            setSearchParams({ facility: res.items[0].id }, { replace: true })
          }
        })
        .catch((err) => {
          if (!signal?.aborted) {
            setFacError(err instanceof Error ? err.message : 'Unable to load facilities')
          }
        })
        .finally(() => {
          if (!signal?.aborted) setFacLoading(false)
        })
    },
    [devSimulationEnabled, includeSimulated, searchParams, setSearchParams]
  )

  const loadServices = useCallback(
    (facilityId: string, signal?: AbortSignal) => {
      if (!facilityId) {
        setServices([])
        setSvcTotal(0)
        return
      }
      setSvcLoading(true)
      setSvcError(null)
      fetchAdminFacilityServices(facilityId, {
        includeArchived,
        includeSimulated: devSimulationEnabled && includeSimulated,
        limit: 100,
        offset: 0,
        signal,
      })
        .then((res) => {
          if (signal?.aborted) return
          setServices(res.items)
          setSvcTotal(res.total)
        })
        .catch((err) => {
          if (!signal?.aborted) {
            setServices([])
            setSvcTotal(0)
            setSvcError(err instanceof Error ? err.message : 'Unable to load facility services')
          }
        })
        .finally(() => {
          if (!signal?.aborted) setSvcLoading(false)
        })
    },
    [devSimulationEnabled, includeArchived, includeSimulated]
  )

  useEffect(() => {
    document.title = isHi
      ? 'सेवाएँ — कंट्रोल सेंटर — QueuelessBharat'
      : 'Services — Startup Control Center — QueuelessBharat'
  }, [isHi])

  useEffect(() => {
    const controller = new AbortController()
    loadFacilities(controller.signal)
    return () => controller.abort()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [devSimulationEnabled, includeSimulated])

  useEffect(() => {
    const controller = new AbortController()
    loadServices(selectedFacilityId, controller.signal)
    return () => controller.abort()
  }, [selectedFacilityId, loadServices])

  const activeFacility = facilities.find((f) => f.id === selectedFacilityId) || null

  const handleCreateService = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!selectedFacilityId || creating) return
    if (!newName.trim()) {
      setCreateError(isHi ? 'सेवा का नाम आवश्यक है।' : 'Service name is required.')
      return
    }
    setCreating(true)
    setCreateError(null)
    try {
      const created = await createAdminService(selectedFacilityId, {
        name: newName.trim(),
        description: newDesc.trim() || null,
        availability_status: newAvail,
        source_title: newSourceTitle.trim() || null,
        source_url: newSourceUrl.trim() || null,
        note: newNote.trim() || null,
      })
      notify(
        isHi
          ? `ड्राफ़्ट सेवा "${created.name}" बनाई गई।`
          : `Created draft service "${created.name}".`
      )
      setNewName('')
      setNewDesc('')
      setNewAvail('unknown')
      setNewSourceTitle('')
      setNewSourceUrl('')
      setNewNote('')
      setCreateOpen(false)
      loadServices(selectedFacilityId)
    } catch (err) {
      setCreateError(
        err instanceof Error
          ? err.message
          : isHi
            ? 'सेवा नहीं बन सकी'
            : 'Unable to create service'
      )
    } finally {
      setCreating(false)
    }
  }

  const handleQuickReview = async (svc: AdminService, status: VerificationStatus) => {
    setActionBusyId(svc.id)
    try {
      await reviewAdminService(svc.id, {
        verification_status: status,
        source_title: svc.source_title,
        source_url: svc.source_url,
        expected_updated_at: svc.updated_at,
        note: isHi
          ? `कंट्रोल सेंटर सेवाओं से अपडेट (${status})`
          : `Updated via Control Center Services (${status})`,
      })
      notify(
        isHi
          ? `"${svc.name}" को ${formatLabel(status)} चिह्नित किया गया।`
          : `Marked "${svc.name}" as ${formatLabel(status)}.`
      )
      loadServices(selectedFacilityId)
    } catch (err) {
      notify(
        err instanceof Error
          ? err.message
          : isHi
            ? 'सत्यापन अपडेट नहीं हो सका'
            : 'Unable to update verification',
        'error'
      )
    } finally {
      setActionBusyId(null)
    }
  }

  const handleSavePub = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!pubTargetService) return
    setActionBusyId(pubTargetService.id)
    setPubError(null)
    try {
      await setAdminServicePublication(pubTargetService.id, {
        publication_status: pubChoice,
        note: pubNote.trim() || null,
      })
      notify(
        isHi
          ? `"${pubTargetService.name}" को ${formatLabel(pubChoice)} पर अपडेट किया गया।`
          : `Updated "${pubTargetService.name}" to ${formatLabel(pubChoice)}.`
      )
      setPubTargetService(null)
      setPubNote('')
      loadServices(selectedFacilityId)
    } catch (err) {
      setPubError(err instanceof Error ? err.message : 'Unable to update service publication')
    } finally {
      setActionBusyId(null)
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-[22px] font-semibold tracking-[-0.025em] text-[var(--qb-text)]">
            {wc.servicesTitle}
          </h1>
          <p className="text-[13px] text-[var(--qb-text-muted)] mt-0.5">
            {wc.servicesSubtitle}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {selectedFacilityId && (
            <button type="button" onClick={() => setCreateOpen(true)} className={ctrlBtnPrimary}>
              {CtrlIcon.plus()}
              <span>{pt('Add service')}</span>
            </button>
          )}
        </div>
      </div>

      {/* Facility selector toolbar */}
      <Panel>
        <div className="px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex flex-col sm:flex-row sm:items-center gap-2 flex-1 min-w-0">
            <label
              htmlFor="svc-facility-select"
              className="text-xs font-semibold text-[var(--qb-text-muted)] whitespace-nowrap"
            >
              {pt('Facility')}
            </label>
            <select
              id="svc-facility-select"
              value={selectedFacilityId}
              disabled={facLoading || facilities.length === 0}
              onChange={(e) => setSearchParams({ facility: e.target.value })}
              className={`${ctrlSelect} flex-1 max-w-md h-[38px]`}
            >
              {facilities.length === 0 ? (
                <option value="">{pt('No facilities available')}</option>
              ) : (
                facilities.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.name} — {f.city}
                    {f.is_archived ? (isHi ? ' (संग्रहीत)' : ' (archived)') : ''}
                    {f.data_provenance === 'simulated' ? (isHi ? ' (सिम्युलेटेड)' : ' (simulated)') : ''}
                  </option>
                ))
              )}
            </select>
          </div>
          <div className="flex flex-wrap items-center gap-3 text-xs text-[var(--qb-text-secondary)]">
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={includeArchived}
                onChange={(e) => setIncludeArchived(e.target.checked)}
                className="accent-[var(--qb-accent)]"
              />
              <span>{pt('Show archived')}</span>
            </label>
            {devSimulationEnabled && (
              <label className="inline-flex items-center gap-1.5 text-[var(--qb-warn-ink)] cursor-pointer">
                <input
                  type="checkbox"
                  checked={includeSimulated}
                  onChange={(e) => setIncludeSimulated(e.target.checked)}
                  className="accent-[#B87B18]"
                />
                <span>{pt('Show simulated (dev)')}</span>
              </label>
            )}
          </div>
        </div>
      </Panel>

      {activeFacility && activeFacility.partnership_status !== 'active_partner' && (
        <div className="px-3.5 py-2.5 rounded-lg bg-[var(--qb-warn-bg)] border border-[var(--qb-warn-line)] text-[var(--qb-warn-ink)] text-[12.5px] flex items-start gap-2.5">
          <span className="mt-0.5 shrink-0">{CtrlIcon.alert('w-4 h-4')}</span>
          <span>
            {isHi ? (
              <>
                <strong>{activeFacility.name}</strong> की साझेदारी स्थिति{' '}
                {formatLabel(activeFacility.partnership_status)} होने के कारण इसकी सेवाओं के लिए
                ऑनलाइन कतार अभी बंद है।
              </>
            ) : (
              <>
                Online queue actions remain unavailable for services at{' '}
                <strong>{activeFacility.name}</strong> while its partnership status is{' '}
                {formatLabel(activeFacility.partnership_status)}.
              </>
            )}
          </span>
        </div>
      )}

      {facError ? (
        <Panel>
          <SectionError
            title={pt('Unable to load facilities')}
            message={facError}
            onRetry={() => loadFacilities()}
          />
        </Panel>
      ) : !selectedFacilityId && !facLoading ? (
        <Panel>
          <SectionEmpty
            title={isHi ? 'पहले कोई केंद्र चुनें या बनाएँ' : 'Select or create a facility first'}
            description={isHi ? 'सेवाएँ किसी मुख्य केंद्र रिकॉर्ड से जुड़ी होती हैं।' : 'Services belong to a parent facility record.'}
            action={
              <Link to="/control/directory/facilities/new" className={ctrlBtnPrimary}>
                {pt('Create facility')}
              </Link>
            }
          />
        </Panel>
      ) : (
        <Panel>
          <div className="px-4 py-3 border-b border-[var(--qb-border)] flex items-center justify-between gap-2">
            <h2 className="text-[13.5px] font-semibold">
              {activeFacility ? activeFacility.name : isHi ? 'केंद्र की सेवाएँ' : 'Facility services'}{' '}
              <span className="font-mono-num text-[var(--qb-text-muted)] font-normal">
                ({svcTotal})
              </span>
            </h2>
            {activeFacility && (
              <Link
                to={`/control/directory/facilities/${encodeURIComponent(activeFacility.id)}`}
                className="text-xs font-semibold text-[var(--qb-accent)] hover:underline"
              >
                {isHi ? 'केंद्र प्रोफ़ाइल →' : 'Facility profile →'}
              </Link>
            )}
          </div>

          {svcLoading ? (
            <SectionLoading label={pt('Loading services')} rows={4} />
          ) : svcError ? (
            <SectionError
              title={isHi ? 'सेवाएँ लोड नहीं हो सकीं' : 'Unable to load services'}
              message={svcError}
              onRetry={() => loadServices(selectedFacilityId)}
            />
          ) : services.length === 0 ? (
            <SectionEmpty
              title={pt('No services match current filters')}
              description={
                isHi
                  ? 'इस केंद्र में नई ड्राफ़्ट सेवा जोड़ें या संग्रहीत/सिमुलेटेड फ़िल्टर बदलें।'
                  : 'Add a new draft service under this facility or adjust archived/simulated visibility.'
              }
              action={
                <button type="button" onClick={() => setCreateOpen(true)} className={ctrlBtnPrimary}>
                  {pt('Add service')}
                </button>
              }
            />
          ) : (
            <>
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-[13px] border-collapse">
                  <thead>
                    <tr className="bg-[var(--qb-surface-subtle)]/50 border-b border-[var(--qb-border)] text-left text-[11.5px] font-semibold text-[var(--qb-text-muted)]">
                      <th className="px-4 py-2.5">{pt('Service')}</th>
                      <th className="px-4 py-2.5">{pt('Verification')}</th>
                      <th className="px-4 py-2.5">{pt('Publication')}</th>
                      <th className="px-4 py-2.5">{pt('Provenance')}</th>
                      <th className="px-4 py-2.5">{pt('Availability')}</th>
                      <th className="px-4 py-2.5 text-right">{pt('Actions')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--qb-border)]">
                    {services.map((s) => (
                      <tr key={s.id} className="hover:bg-[var(--qb-surface-subtle)]/35">
                        <td className="px-4 py-3 min-w-[200px]">
                          <div className="font-semibold text-[var(--qb-text)]">{s.name}</div>
                          {s.description && (
                            <div className="text-xs text-[var(--qb-text-muted)] line-clamp-1">
                              {s.description}
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-3">
                          <VerificationBadge status={s.verification_status} />
                        </td>
                        <td className="px-4 py-3">
                          <PublicationBadge
                            status={s.publication_status}
                            isArchived={s.is_archived}
                          />
                        </td>
                        <td className="px-4 py-3">
                          <ProvenanceBadgeCtrl status={s.data_provenance} />
                        </td>
                        <td className="px-4 py-3">
                          <CtrlBadge>{formatLabel(s.availability_status)}</CtrlBadge>
                        </td>
                        <td className="px-4 py-3 text-right whitespace-nowrap space-x-1.5">
                          {s.verification_status !== 'verified' && (
                            <button
                              type="button"
                              disabled={actionBusyId === s.id}
                              onClick={() => void handleQuickReview(s, 'in_review')}
                              className={ctrlBtnSm}
                            >
                              {isHi ? 'समीक्षा में डालें' : 'Mark in review'}
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={actionBusyId === s.id}
                            onClick={() => {
                              setPubTargetService(s)
                              setPubChoice(
                                s.publication_status === 'published' ? 'draft' : 'published'
                              )
                              setPubNote('')
                              setPubError(null)
                            }}
                            className={ctrlBtnSm}
                          >
                            {pt('Publication')}
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="md:hidden divide-y divide-[var(--qb-border)]">
                {services.map((s) => (
                  <div key={s.id} className="p-4 space-y-2">
                    <div className="font-semibold text-[13.5px]">{s.name}</div>
                    <div className="flex flex-wrap gap-1.5">
                      <VerificationBadge status={s.verification_status} />
                      <PublicationBadge status={s.publication_status} isArchived={s.is_archived} />
                      <ProvenanceBadgeCtrl status={s.data_provenance} />
                    </div>
                    <div className="flex justify-end gap-2 pt-1">
                      <button
                        type="button"
                        disabled={actionBusyId === s.id}
                        onClick={() => {
                          setPubTargetService(s)
                          setPubChoice(
                            s.publication_status === 'published' ? 'draft' : 'published'
                          )
                          setPubNote('')
                          setPubError(null)
                        }}
                        className={ctrlBtnSm}
                      >
                        {pt('Publication')}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}
        </Panel>
      )}

      {/* Create Service Dialog */}
      <Dialog
        isOpen={createOpen}
        onClose={() => setCreateOpen(false)}
        titleId="create-svc-title"
        maxWidthClass="max-w-lg"
      >
        <form onSubmit={(e) => void handleCreateService(e)}>
          <div className="px-5 py-3.5 border-b border-[var(--qb-border)] flex items-center justify-between gap-2 bg-[var(--qb-surface)]">
            <h2 id="create-svc-title" className="text-[15px] font-semibold text-[var(--qb-text)]">
              {isHi
                ? `${activeFacility?.name} में सेवा जोड़ें`
                : `Add service to ${activeFacility?.name}`}
            </h2>
            <button
              type="button"
              onClick={() => setCreateOpen(false)}
              aria-label={pt('Close dialog')}
              className="w-8 h-8 rounded-md border border-[var(--qb-border)] grid place-items-center text-[var(--qb-text-secondary)] cursor-pointer"
            >
              {CtrlIcon.x('w-4 h-4')}
            </button>
          </div>
          <div className="p-5 space-y-3.5 bg-[var(--qb-surface)] text-[13px]">
            {createError && (
              <div
                role="alert"
                className="p-3 rounded-lg bg-[var(--qb-err-bg)] border border-[var(--qb-err-line)] text-[var(--qb-err-ink)] text-xs"
              >
                {createError}
              </div>
            )}
            <div className="space-y-1">
              <label htmlFor="ns-name" className="block text-xs font-semibold">
                {isHi ? 'सेवा का नाम *' : 'Service name *'}
              </label>
              <input
                id="ns-name"
                required
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder={isHi ? 'उदा. ड्राइविंग लाइसेंस नवीनीकरण' : 'e.g. Driving licence renewal'}
                className={ctrlInput}
              />
            </div>
            <div className="space-y-1">
              <label htmlFor="ns-desc" className="block text-xs font-semibold">
                {isHi ? 'विवरण' : 'Description'}
              </label>
              <input
                id="ns-desc"
                value={newDesc}
                onChange={(e) => setNewDesc(e.target.value)}
                placeholder={isHi ? 'सरल भाषा में संक्षिप्त जानकारी' : 'Short plain-language summary'}
                className={ctrlInput}
              />
            </div>
            <div className="space-y-1">
              <label htmlFor="ns-avail" className="block text-xs font-semibold">
                {isHi ? 'उपलब्धता स्थिति' : 'Availability status'}
              </label>
              <select
                id="ns-avail"
                value={newAvail}
                onChange={(e) => setNewAvail(e.target.value as ServiceAvailabilityStatus)}
                className={`${ctrlSelect} w-full h-[38px]`}
              >
                <option value="unknown">{pt('Unknown')}</option>
                <option value="available">{pt('Available')}</option>
                <option value="temporarily_unavailable">{pt('Temporarily unavailable')}</option>
                <option value="discontinued">{pt('Discontinued')}</option>
              </select>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <label htmlFor="ns-src-title" className="block text-xs font-semibold">
                  {isHi ? 'स्रोत शीर्षक' : 'Source title'}
                </label>
                <input
                  id="ns-src-title"
                  value={newSourceTitle}
                  onChange={(e) => setNewSourceTitle(e.target.value)}
                  className={ctrlInput}
                />
              </div>
              <div className="space-y-1">
                <label htmlFor="ns-src-url" className="block text-xs font-semibold">
                  {isHi ? 'स्रोत URL' : 'Source URL'}
                </label>
                <input
                  id="ns-src-url"
                  type="url"
                  value={newSourceUrl}
                  onChange={(e) => setNewSourceUrl(e.target.value)}
                  placeholder="https://"
                  className={ctrlInput}
                />
              </div>
            </div>
            <div className="space-y-1">
              <label htmlFor="ns-note" className="block text-xs font-semibold">
                {isHi ? 'ऑडिट टिप्पणी' : 'Audit note'}
              </label>
              <input
                id="ns-note"
                value={newNote}
                onChange={(e) => setNewNote(e.target.value)}
                className={ctrlInput}
              />
            </div>
          </div>
          <div className="px-5 py-3 border-t border-[var(--qb-border)] bg-[var(--qb-surface-subtle)]/50 flex justify-end gap-2">
            <button type="button" onClick={() => setCreateOpen(false)} className={ctrlBtn}>
              {pt('Cancel')}
            </button>
            <button type="submit" disabled={creating} className={ctrlBtnPrimary}>
              {creating
                ? isHi ? 'बन रहा है…' : 'Creating…'
                : isHi ? 'ड्राफ़्ट सेवा बनाएँ' : 'Create draft service'}
            </button>
          </div>
        </form>
      </Dialog>

      {/* Service Publication Dialog */}
      <Dialog
        isOpen={Boolean(pubTargetService)}
        onClose={() => setPubTargetService(null)}
        titleId="svc-pub-title"
        maxWidthClass="max-w-md"
      >
        {pubTargetService && (
          <form onSubmit={(e) => void handleSavePub(e)}>
            <div className="px-5 py-3.5 border-b border-[var(--qb-border)] flex items-center justify-between gap-2 bg-[var(--qb-surface)]">
              <h2 id="svc-pub-title" className="text-[15px] font-semibold truncate">
                {pt('Publication')} — {pubTargetService.name}
              </h2>
              <button
                type="button"
                onClick={() => setPubTargetService(null)}
                aria-label={pt('Close dialog')}
                className="w-8 h-8 rounded-md border border-[var(--qb-border)] grid place-items-center text-[var(--qb-text-secondary)] cursor-pointer"
              >
                {CtrlIcon.x('w-4 h-4')}
              </button>
            </div>
            <div className="p-5 space-y-3.5 bg-[var(--qb-surface)] text-[13px]">
              {pubError && (
                <div
                  role="alert"
                  className="p-3 rounded-lg bg-[var(--qb-err-bg)] border border-[var(--qb-err-line)] text-[var(--qb-err-ink)] text-xs"
                >
                  {pubError}
                </div>
              )}
              <div className="space-y-1">
                <label htmlFor="svc-pub-select" className="block text-xs font-semibold">
                  {isHi ? 'नई दृश्यता स्थिति' : 'New visibility'}
                </label>
                <select
                  id="svc-pub-select"
                  value={pubChoice}
                  onChange={(e) => setPubChoice(e.target.value as PublicationStatus)}
                  className={`${ctrlSelect} w-full h-[38px]`}
                >
                  <option value="draft">{pt('Draft')}</option>
                  <option value="published">{pt('Published')}</option>
                  <option value="archived">{pt('Archived')}</option>
                </select>
              </div>
              <div className="space-y-1">
                <label htmlFor="svc-pub-note" className="block text-xs font-semibold">
                  {isHi ? 'ऑडिट टिप्पणी' : 'Audit note'}
                </label>
                <input
                  id="svc-pub-note"
                  value={pubNote}
                  onChange={(e) => setPubNote(e.target.value)}
                  className={ctrlInput}
                />
              </div>
            </div>
            <div className="px-5 py-3 border-t border-[var(--qb-border)] bg-[var(--qb-surface-subtle)]/50 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setPubTargetService(null)}
                className={ctrlBtn}
              >
                {pt('Cancel')}
              </button>
              <button
                type="submit"
                disabled={actionBusyId === pubTargetService.id}
                className={ctrlBtnPrimary}
              >
                {isHi ? 'बदलाव की पुष्टि करें' : 'Confirm update'}
              </button>
            </div>
          </form>
        )}
      </Dialog>
    </div>
  )
}

export default ControlServicesPage
