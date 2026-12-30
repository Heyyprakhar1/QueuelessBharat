import type React from 'react'
import { useCallback, useEffect, useState } from 'react'
import { Link, useLocation, useParams } from 'react-router-dom'
import {
  fetchAdminAuditLogs,
  fetchAdminFacility,
  fetchAdminFacilityServices,
  updateAdminFacility,
} from '../api/adminDirectory'
import {
  ControlDrawer,
  CtrlBadge,
  CtrlIcon,
  ctrlBtn,
  ctrlBtnPrimary,
  ctrlBtnSm,
  ctrlInput,
  ctrlSelect,
  formatLabel,
  formatShortDate,
  formatUtcDateTime,
  isSafeHttpUrl,
  Panel,
  PartnershipBadge,
  ProvenanceBadgeCtrl,
  PublicationBadge,
  SectionEmpty,
  SectionError,
  SectionLoading,
  VerificationBadge,
} from '../components/control/ControlPrimitives'
import { PublicationModal } from '../components/control/PublicationModal'
import { Dialog } from '../components/ui'
import { useControlToast } from '../context/ControlToastContext'
import { usePortalText } from '../i18n'
import type {
  AdminFacility,
  AdminService,
  DirectoryAuditLog,
} from '../types/adminDirectory'
import type { FacilityOwnership, LocationCategory } from '../types/directory'

export const ControlFacilityDetailPage: React.FC = () => {
  const { id = '' } = useParams()
  const location = useLocation()
  const { notify } = useControlToast()
  const { pt, isHi } = usePortalText()
  const fromSearch = (location.state as { fromSearch?: string } | null)?.fromSearch ?? ''
  const justCreated = Boolean((location.state as { justCreated?: boolean } | null)?.justCreated)

  const [tab, setTab] = useState<'profile' | 'services' | 'audit'>('profile')
  const [facility, setFacility] = useState<AdminFacility | null>(null)
  const [services, setServices] = useState<AdminService[]>([])
  const [logs, setLogs] = useState<DirectoryAuditLog[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const [editing, setEditing] = useState(false)
  const [saving, setSaving] = useState(false)
  const [editError, setEditError] = useState<string | null>(null)
  const [editBaseline, setEditBaseline] = useState('')
  const [pendingAction, setPendingAction] = useState<(() => void) | null>(null)
  const [draft, setDraft] = useState({
    name: '',
    category: 'government_office' as LocationCategory,
    ownership_type: 'unknown' as FacilityOwnership,
    address: '',
    city: '',
    state: '',
    source_title: '',
    source_url: '',
    website_url: '',
    contact_phone: '',
    contact_email: '',
    note: '',
  })

  const [pubModalOpen, setPubModalOpen] = useState(false)
  const [selectedAudit, setSelectedAudit] = useState<DirectoryAuditLog | null>(null)

  const loadAll = useCallback(
    (signal?: AbortSignal) => {
      if (!id) return
      setLoading(true)
      setError(null)
      Promise.all([
        fetchAdminFacility(id, signal),
        fetchAdminFacilityServices(id, { includeArchived: true, includeSimulated: true, limit: 100, signal }),
        fetchAdminAuditLogs({ entityType: 'facility', entityId: id, limit: 50, signal }),
      ])
        .then(([fac, svcResp, logResp]) => {
          if (signal?.aborted) return
          setFacility(fac)
          setServices(svcResp.items)
          setLogs(logResp.items)
          document.title = isHi
            ? `${fac.name} — कंट्रोल सेंटर — QueuelessBharat`
            : `${fac.name} — Control Center — QueuelessBharat`
          setLoading(false)
        })
        .catch((err) => {
          if (signal?.aborted) return
          setError(
            err instanceof Error
              ? err.message
              : isHi
                ? 'केंद्र लोड नहीं हो सका'
                : 'Unable to load facility'
          )
          setLoading(false)
        })
    },
    [id, isHi]
  )

  useEffect(() => {
    const controller = new AbortController()
    loadAll(controller.signal)
    return () => controller.abort()
  }, [loadAll])

  const editDirty = editing && JSON.stringify(draft) !== editBaseline

  useEffect(() => {
    if (!editDirty) return
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault()
      e.returnValue = ''
    }
    window.addEventListener('beforeunload', onBeforeUnload)
    return () => window.removeEventListener('beforeunload', onBeforeUnload)
  }, [editDirty])

  const requestDiscard = (action: () => void) => {
    if (editDirty) {
      setPendingAction(() => action)
    } else {
      action()
    }
  }

  const startEdit = () => {
    if (!facility) return
    const nextDraft = {
      name: facility.name,
      category: facility.category as LocationCategory,
      ownership_type: facility.ownership_type as FacilityOwnership,
      address: facility.address,
      city: facility.city,
      state: facility.state,
      source_title: facility.source_title || '',
      source_url: facility.source_url || '',
      website_url: facility.website_url || '',
      contact_phone: facility.contact_phone || '',
      contact_email: facility.contact_email || '',
      note: '',
    }
    setDraft(nextDraft)
    setEditBaseline(JSON.stringify(nextDraft))
    setEditError(null)
    setEditing(true)
  }

  const saveEdit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!facility || saving) return
    if (!draft.name.trim() || !draft.address.trim() || !draft.city.trim() || !draft.state.trim()) {
      setEditError(
        isHi
          ? 'नाम, पता, शहर और राज्य आवश्यक हैं।'
          : 'Name, address, city, and state are required.'
      )
      return
    }
    setSaving(true)
    setEditError(null)
    try {
      const updated = await updateAdminFacility(facility.id, {
        name: draft.name.trim(),
        category: draft.category,
        ownership_type: draft.ownership_type,
        address: draft.address.trim(),
        city: draft.city.trim(),
        state: draft.state.trim(),
        source_title: draft.source_title.trim() || null,
        source_url: draft.source_url.trim() || null,
        website_url: draft.website_url.trim() || null,
        contact_phone: draft.contact_phone.trim() || null,
        contact_email: draft.contact_email.trim() || null,
        note: draft.note.trim() || null,
      })
      setFacility(updated)
      setEditing(false)
      notify(
        isHi
          ? `"${updated.name}" में बदलाव सहेजे गए।`
          : `Saved changes to "${updated.name}".`
      )
      // Refresh audit log cleanly
      const logResp = await fetchAdminAuditLogs({ entityType: 'facility', entityId: updated.id, limit: 50 })
      setLogs(logResp.items)
    } catch (err) {
      setEditError(
        err instanceof Error
          ? err.message
          : isHi
            ? 'केंद्र के बदलाव सहेजे नहीं जा सके'
            : 'Unable to save facility changes'
      )
    } finally {
      setSaving(false)
    }
  }

  if (loading) {
    return (
      <Panel>
        <SectionLoading label={isHi ? 'केंद्र विवरण लोड हो रहा है' : 'Loading facility details'} rows={6} />
      </Panel>
    )
  }

  if (error || !facility) {
    return (
      <Panel>
        <SectionError
          title={isHi ? 'केंद्र उपलब्ध नहीं है' : 'Facility unavailable'}
          message={
            error ||
            (isHi ? 'अनुरोधित केंद्र नहीं मिला।' : 'The requested facility could not be found.')
          }
          onRetry={() => loadAll()}
        />
      </Panel>
    )
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <h1 className="font-display text-[22px] font-semibold tracking-[-0.025em] text-[var(--qb-text)] break-words">
            {facility.name}
          </h1>
          <p className="text-[13px] text-[var(--qb-text-muted)] mt-0.5">
            {facility.city}, {facility.state} · {formatLabel(facility.category)}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link to={`/control/directory/facilities${fromSearch}`} className={ctrlBtn}>
            {pt('← Directory')}
          </Link>
          <Link
            to={`/control/directory/reviews?facility=${encodeURIComponent(facility.id)}${facility.data_provenance === 'simulated' ? '&scope=simulated' : ''}`}
            className={ctrlBtn}
          >
            {isHi ? 'स्रोत की समीक्षा' : 'Review source'}
          </Link>
          {facility.data_provenance !== 'simulated' && (
            <Link
              to={`/control/partnerships?facility=${encodeURIComponent(facility.id)}`}
              className={ctrlBtn}
            >
              {pt('Partnership')}
            </Link>
          )}
          <button type="button" onClick={() => setPubModalOpen(true)} className={ctrlBtnPrimary}>
            {facility.publication_status === 'published'
              ? pt('Publication')
              : isHi ? 'प्रकाशित करें' : 'Publish'}
          </button>
        </div>
      </div>

      {justCreated && (
        <div
          role="status"
          className="px-4 py-3 rounded-lg bg-[var(--qb-ok-bg)] border border-[var(--qb-ok-line)] text-[var(--qb-ok-ink)] text-[13px] flex flex-wrap items-center justify-between gap-2"
        >
          <span>
            <strong>{isHi ? 'ड्राफ़्ट सहेजा गया।' : 'Draft saved.'}</strong>{' '}
            {isHi
              ? 'नागरिकों को प्रकाशित करने से पहले इसके स्रोत की समीक्षा करें या सेवाएँ जोड़ें।'
              : 'Review its source or add services before publishing to citizens.'}
          </span>
          <span className="flex flex-wrap gap-3 font-semibold text-xs">
            <Link
              to={`/control/directory/reviews?facility=${encodeURIComponent(facility.id)}${facility.data_provenance === 'simulated' ? '&scope=simulated' : ''}`}
              className="underline underline-offset-2"
            >
              {isHi ? 'स्रोत की समीक्षा करें →' : 'Review source →'}
            </Link>
            <Link
              to={`/control/directory/services?facility=${encodeURIComponent(facility.id)}`}
              className="underline underline-offset-2"
            >
              {isHi ? 'सेवा जोड़ें →' : 'Add service →'}
            </Link>
          </span>
        </div>
      )}

      {/* Tabs */}
      <div role="tablist" className="flex items-center gap-1 border-b border-[var(--qb-border)] overflow-x-auto">
        {(
          [
            ['profile', isHi ? 'प्रोफ़ाइल व स्रोत' : 'Profile & Source'],
            ['services', isHi ? `सेवाएँ (${services.length})` : `Services (${services.length})`],
            ['audit', isHi ? `ऑडिट इतिहास (${logs.length})` : `Audit History (${logs.length})`],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            role="tab"
            type="button"
            aria-selected={tab === key}
            onClick={() => {
              if (tab === key) return
              requestDiscard(() => {
                setTab(key)
                setEditing(false)
              })
            }}
            className={`px-3.5 py-2.5 text-[13px] font-medium border-b-2 -mb-px whitespace-nowrap cursor-pointer ${
              tab === key
                ? 'border-[var(--qb-accent)] text-[var(--qb-text)] font-semibold'
                : 'border-transparent text-[var(--qb-text-muted)] hover:text-[var(--qb-text)]'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1.65fr)_minmax(290px,0.85fr)] gap-4 items-start">
        <div className="min-w-0">
          {tab === 'profile' && editing ? (
            <form onSubmit={(e) => void saveEdit(e)}>
              <Panel>
                <div className="px-4 py-3 border-b border-[var(--qb-border)] flex items-center justify-between gap-2">
                  <h2 className="text-[13.5px] font-semibold">
                    {isHi ? 'केंद्र विवरण संपादित करें' : 'Edit Facility Details'}
                  </h2>
                  <CtrlBadge tone="neutral">
                    {isHi ? 'विश्वास स्थिति अलग से अपडेट होती है' : 'Trust states updated separately'}
                  </CtrlBadge>
                </div>
                <div className="p-4 space-y-3.5">
                  {editError && (
                    <div
                      role="alert"
                      className="p-3 rounded-lg bg-[var(--qb-err-bg)] border border-[var(--qb-err-line)] text-[var(--qb-err-ink)] text-xs"
                    >
                      {editError}
                    </div>
                  )}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                    <div className="md:col-span-2 space-y-1">
                      <label htmlFor="ef-name" className="block text-xs font-semibold">
                        {isHi ? 'केंद्र का नाम *' : 'Facility name *'}
                      </label>
                      <input
                        id="ef-name"
                        value={draft.name}
                        onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                        className={ctrlInput}
                      />
                    </div>
                    <div className="md:col-span-2 space-y-1">
                      <label htmlFor="ef-addr" className="block text-xs font-semibold">
                        {isHi ? 'सड़क पता *' : 'Street address *'}
                      </label>
                      <input
                        id="ef-addr"
                        value={draft.address}
                        onChange={(e) => setDraft({ ...draft, address: e.target.value })}
                        className={ctrlInput}
                      />
                    </div>
                    <div className="space-y-1">
                      <label htmlFor="ef-city" className="block text-xs font-semibold">
                        {isHi ? 'शहर *' : 'City *'}
                      </label>
                      <input
                        id="ef-city"
                        value={draft.city}
                        onChange={(e) => setDraft({ ...draft, city: e.target.value })}
                        className={ctrlInput}
                      />
                    </div>
                    <div className="space-y-1">
                      <label htmlFor="ef-state" className="block text-xs font-semibold">
                        {isHi ? 'राज्य *' : 'State *'}
                      </label>
                      <input
                        id="ef-state"
                        value={draft.state}
                        onChange={(e) => setDraft({ ...draft, state: e.target.value })}
                        className={ctrlInput}
                      />
                    </div>
                    <div className="space-y-1">
                      <label htmlFor="ef-own" className="block text-xs font-semibold">
                        {pt('Ownership')}
                      </label>
                      <select
                        id="ef-own"
                        value={draft.ownership_type}
                        onChange={(e) =>
                          setDraft({ ...draft, ownership_type: e.target.value as FacilityOwnership })
                        }
                        className={`${ctrlSelect} w-full h-[38px]`}
                      >
                        <option value="unknown">{pt('Unknown')}</option>
                        <option value="government">{pt('Government')}</option>
                        <option value="private">{pt('Private')}</option>
                        <option value="ppp">PPP</option>
                      </select>
                    </div>
                    <div className="space-y-1">
                      <label htmlFor="ef-phone" className="block text-xs font-semibold">
                        {isHi ? 'संपर्क फ़ोन' : 'Contact phone'}
                      </label>
                      <input
                        id="ef-phone"
                        value={draft.contact_phone}
                        onChange={(e) => setDraft({ ...draft, contact_phone: e.target.value })}
                        className={ctrlInput}
                      />
                    </div>
                    <div className="space-y-1">
                      <label htmlFor="ef-email" className="block text-xs font-semibold">
                        {isHi ? 'संपर्क ईमेल' : 'Contact email'}
                      </label>
                      <input
                        id="ef-email"
                        value={draft.contact_email}
                        onChange={(e) => setDraft({ ...draft, contact_email: e.target.value })}
                        className={ctrlInput}
                      />
                    </div>
                    <div className="space-y-1">
                      <label htmlFor="ef-web" className="block text-xs font-semibold">
                        {isHi ? 'आधिकारिक वेबसाइट' : 'Official website'}
                      </label>
                      <input
                        id="ef-web"
                        value={draft.website_url}
                        onChange={(e) => setDraft({ ...draft, website_url: e.target.value })}
                        className={ctrlInput}
                      />
                    </div>
                    <div className="md:col-span-2 space-y-1">
                      <label htmlFor="ef-note" className="block text-xs font-semibold">
                        {isHi ? 'ऑडिट टिप्पणी' : 'Audit note'}
                      </label>
                      <input
                        id="ef-note"
                        value={draft.note}
                        onChange={(e) => setDraft({ ...draft, note: e.target.value })}
                        placeholder={isHi ? 'किए गए बदलावों का संक्षेप लिखें' : 'Summarize changes made'}
                        className={ctrlInput}
                      />
                    </div>
                  </div>
                </div>
                <div className="px-4 py-3 border-t border-[var(--qb-border)] bg-[var(--qb-surface-subtle)]/40 flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => requestDiscard(() => setEditing(false))}
                    className={ctrlBtn}
                  >
                    {pt('Cancel')}
                  </button>
                  <button type="submit" disabled={saving} className={ctrlBtnPrimary}>
                    {saving ? (isHi ? 'सहेजा जा रहा है…' : 'Saving…') : pt('Save changes')}
                  </button>
                </div>
              </Panel>
            </form>
          ) : tab === 'profile' ? (
            <Panel>
              <div className="px-4 py-3 border-b border-[var(--qb-border)] flex items-center justify-between gap-2">
                <h2 className="text-[13.5px] font-semibold">
                  {isHi ? 'प्रोफ़ाइल व स्रोत' : 'Profile & Source'}
                </h2>
                <button type="button" onClick={startEdit} className={ctrlBtnSm}>
                  {CtrlIcon.edit()}
                  <span>{isHi ? 'विवरण संपादित करें' : 'Edit details'}</span>
                </button>
              </div>
              <dl className="p-4 grid grid-cols-1 sm:grid-cols-[150px_1fr] gap-y-2.5 gap-x-4 text-[13px]">
                <dt className="text-[var(--qb-text-muted)]">{isHi ? 'नाम' : 'Name'}</dt>
                <dd className="break-words">{facility.name}</dd>
                <dt className="text-[var(--qb-text-muted)]">{isHi ? 'श्रेणी' : 'Category'}</dt>
                <dd>{formatLabel(facility.category)}</dd>
                <dt className="text-[var(--qb-text-muted)]">{pt('Ownership')}</dt>
                <dd>{formatLabel(facility.ownership_type)}</dd>
                <dt className="text-[var(--qb-text-muted)]">{isHi ? 'पता' : 'Address'}</dt>
                <dd className="break-words">
                  {facility.address}, {facility.city}, {facility.state}
                </dd>
                <dt className="text-[var(--qb-text-muted)]">{isHi ? 'URL स्लग' : 'URL slug'}</dt>
                <dd className="font-mono-num text-xs text-[var(--qb-text-muted)] break-all">
                  {facility.slug}
                </dd>
                <dt className="text-[var(--qb-text-muted)]">{isHi ? 'रिकॉर्ड ID' : 'Record ID'}</dt>
                <dd className="font-mono-num text-xs text-[var(--qb-text-muted)] break-all">
                  {facility.id}
                </dd>
                <dt className="text-[var(--qb-text-muted)]">{isHi ? 'वेबसाइट' : 'Website'}</dt>
                <dd className="break-all">
                  {isSafeHttpUrl(facility.website_url) ? (
                    <a
                      href={facility.website_url!}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-[var(--qb-accent)] hover:underline inline-flex items-center gap-1"
                    >
                      <span>{facility.website_url}</span>
                      {CtrlIcon.ext()}
                    </a>
                  ) : (
                    <span className="text-[var(--qb-text-muted)]">{pt('Not provided')}</span>
                  )}
                </dd>
                <dt className="text-[var(--qb-text-muted)]">{isHi ? 'फ़ोन' : 'Phone'}</dt>
                <dd className="font-mono-num">{facility.contact_phone || pt('Not provided')}</dd>
                <dt className="text-[var(--qb-text-muted)]">{pt('Email')}</dt>
                <dd className="font-mono-num break-all">
                  {facility.contact_email || pt('Not provided')}
                </dd>
                <dt className="text-[var(--qb-text-muted)]">{pt('Source')}</dt>
                <dd className="break-words">
                  {facility.source_title || pt('Not provided')}
                  {isSafeHttpUrl(facility.source_url) && (
                    <>
                      {' · '}
                      <a
                        href={facility.source_url!}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-[var(--qb-accent)] hover:underline inline-flex items-center gap-1"
                      >
                        <span>{isHi ? 'स्रोत खोलें' : 'Open source'}</span>
                        {CtrlIcon.ext()}
                      </a>
                    </>
                  )}
                </dd>
              </dl>
            </Panel>
          ) : tab === 'services' ? (
            <Panel>
              <div className="px-4 py-3 border-b border-[var(--qb-border)] flex items-center justify-between gap-2">
                <div>
                  <h2 className="text-[13.5px] font-semibold">
                    {pt('Services')} ({services.length})
                  </h2>
                  <p className="text-xs text-[var(--qb-text-muted)]">
                    {isHi
                      ? 'इस केंद्र की ड्राफ़्ट, प्रकाशित और संग्रहीत सेवाएँ शामिल हैं।'
                      : 'Includes draft, published, and archived services for this facility.'}
                  </p>
                </div>
                <Link
                  to={`/control/directory/services?facility=${encodeURIComponent(facility.id)}`}
                  className={ctrlBtnPrimary}
                >
                  {isHi ? 'सेवाएँ प्रबंधित करें' : 'Manage services'}
                </Link>
              </div>
              {services.length === 0 ? (
                <SectionEmpty
                  title={isHi ? 'कोई सेवा दर्ज नहीं है' : 'No services registered'}
                  description={
                    isHi
                      ? 'सेवाएँ स्क्रीन से इस केंद्र में सेवाएँ जोड़ें।'
                      : 'Add services under this facility from the Services screen.'
                  }
                />
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-[13px] border-collapse">
                    <thead>
                      <tr className="bg-[var(--qb-surface-subtle)]/50 border-b border-[var(--qb-border)] text-left text-[11.5px] font-semibold text-[var(--qb-text-muted)]">
                        <th className="px-4 py-2.5">{pt('Service')}</th>
                        <th className="px-4 py-2.5">{pt('Verification')}</th>
                        <th className="px-4 py-2.5">{pt('Publication')}</th>
                        <th className="px-4 py-2.5">{pt('Availability')}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--qb-border)]">
                      {services.map((s) => (
                        <tr key={s.id}>
                          <td className="px-4 py-2.5 font-medium">{s.name}</td>
                          <td className="px-4 py-2.5">
                            <VerificationBadge status={s.verification_status} />
                          </td>
                          <td className="px-4 py-2.5">
                            <PublicationBadge
                              status={s.publication_status}
                              isArchived={s.is_archived}
                            />
                          </td>
                          <td className="px-4 py-2.5">
                            <CtrlBadge>{formatLabel(s.availability_status)}</CtrlBadge>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Panel>
          ) : (
            <Panel>
              <div className="px-4 py-3 border-b border-[var(--qb-border)]">
                <h2 className="text-[13.5px] font-semibold">
                  {isHi ? `ऑडिट इतिहास (${logs.length})` : `Audit History (${logs.length})`}
                </h2>
              </div>
              {logs.length === 0 ? (
                <SectionEmpty
                  title={isHi ? 'कोई ऑडिट घटना दर्ज नहीं है' : 'No audit events recorded'}
                  description={
                    isHi
                      ? 'इस केंद्र में किए गए सभी बदलाव यहाँ स्थायी रूप से दर्ज होते हैं।'
                      : 'Mutations to this facility are logged immutably here.'
                  }
                />
              ) : (
                <div className="divide-y divide-[var(--qb-border)]">
                  {logs.map((a) => (
                    <button
                      key={a.id}
                      type="button"
                      onClick={() => setSelectedAudit(a)}
                      className="w-full text-left px-4 py-3 flex items-start justify-between gap-3 hover:bg-[var(--qb-surface-subtle)]/40 cursor-pointer"
                    >
                      <div className="min-w-0">
                        <div className="text-[13px] font-semibold">
                          {formatLabel(a.action.replace('.', ' — '))}
                        </div>
                        <div className="text-xs text-[var(--qb-text-muted)] truncate">
                          {a.note || '—'}
                        </div>
                      </div>
                      <span className="font-mono-num text-[11.5px] text-[var(--qb-text-muted)] whitespace-nowrap">
                        {formatUtcDateTime(a.created_at)}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </Panel>
          )}
        </div>

        {/* Sticky separated trust states */}
        <aside className="xl:sticky xl:top-20">
          <Panel>
            <div className="px-4 py-3 border-b border-[var(--qb-border)]">
              <h2 className="text-[13.5px] font-semibold">
                {isHi ? 'विश्वास व स्थिति' : 'Trust & Status'}
              </h2>
            </div>
            <div className="p-4 space-y-3.5 text-[13px]">
              <div>
                <div className="text-xs text-[var(--qb-text-muted)] mb-1">
                  {isHi ? 'जानकारी सत्यापन' : 'Information verification'}
                </div>
                <VerificationBadge status={facility.verification_status} />
                <div className="text-xs text-[var(--qb-text-muted)] mt-1">
                  {pt('Last reviewed')}: {formatShortDate(facility.last_verified_at)}
                </div>
              </div>
              <div className="pt-3 border-t border-[var(--qb-border)]">
                <div className="text-xs text-[var(--qb-text-muted)] mb-1">
                  {isHi ? 'सार्वजनिक निर्देशिका दृश्यता' : 'Public directory visibility'}
                </div>
                <PublicationBadge
                  status={facility.publication_status}
                  isArchived={facility.is_archived}
                />
                <div className="text-xs text-[var(--qb-text-muted)] mt-1">
                  {facility.publication_status === 'published' && !facility.is_archived
                    ? isHi
                      ? 'शहर नीति की अनुमति पर नागरिकों को दिखाई देता है'
                      : 'Visible to citizens when city policy permits'
                    : isHi
                      ? 'नागरिकों से छिपा हुआ'
                      : 'Hidden from citizens'}
                </div>
              </div>
              <div className="pt-3 border-t border-[var(--qb-border)]">
                <div className="text-xs text-[var(--qb-text-muted)] mb-1">
                  {isHi ? 'संचालन साझेदारी' : 'Operational partnership'}
                </div>
                <PartnershipBadge status={facility.partnership_status} />
                <div className="text-xs text-[var(--qb-text-muted)] mt-1">
                  {isHi
                    ? 'साझेदारी सक्रिय होने तक लाइव कतारें बंद रहेंगी।'
                    : 'Live queues remain unavailable until partnered.'}
                </div>
              </div>
              <div className="pt-3 border-t border-[var(--qb-border)]">
                <div className="text-xs text-[var(--qb-text-muted)] mb-1">
                  {isHi ? 'स्रोत विवरण' : 'Source provenance'}
                </div>
                <ProvenanceBadgeCtrl status={facility.data_provenance} />
              </div>
            </div>
          </Panel>
        </aside>
      </div>

      <PublicationModal
        facility={pubModalOpen ? facility : null}
        onClose={() => setPubModalOpen(false)}
        onUpdated={(updated) => {
          setFacility(updated)
          void fetchAdminAuditLogs({ entityType: 'facility', entityId: updated.id, limit: 50 }).then(
            (r) => setLogs(r.items)
          )
        }}
      />

      <ControlDrawer
        isOpen={Boolean(selectedAudit)}
        title={
          selectedAudit
            ? isHi
              ? `ऑडिट घटना — ${selectedAudit.id.slice(0, 8)}`
              : `Audit Event — ${selectedAudit.id.slice(0, 8)}`
            : isHi
              ? 'ऑडिट घटना'
              : 'Audit Event'
        }
        onClose={() => setSelectedAudit(null)}
      >
        {selectedAudit && (
          <pre className="p-3 rounded-lg bg-[var(--qb-surface-subtle)] border border-[var(--qb-border)] font-mono-num text-xs overflow-x-auto whitespace-pre-wrap break-words">
            {JSON.stringify(selectedAudit.changes, null, 2)}
          </pre>
        )}
      </ControlDrawer>

      <Dialog
        isOpen={Boolean(pendingAction)}
        onClose={() => setPendingAction(null)}
        titleId="discard-edit-title"
        maxWidthClass="max-w-md"
      >
        <div className="p-5 space-y-4 bg-[var(--qb-surface)] text-[var(--qb-text)]">
          <h2 id="discard-edit-title" className="text-[15px] font-semibold">
            {isHi ? 'असहेजे गए बदलाव छोड़ दें?' : 'Discard unsaved changes?'}
          </h2>
          <p className="text-[13px] text-[var(--qb-text-secondary)]">
            {isHi
              ? 'इस केंद्र रिकॉर्ड में आपके असहेजे गए बदलाव हैं। संपादन मोड छोड़ने पर वे हट जाएँगे।'
              : 'You have unsaved edits to this facility record. Leaving edit mode will discard them.'}
          </p>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setPendingAction(null)} className={ctrlBtn}>
              {isHi ? 'संपादन जारी रखें' : 'Keep editing'}
            </button>
            <button
              type="button"
              onClick={() => {
                const fn = pendingAction
                setPendingAction(null)
                fn?.()
              }}
              className={ctrlBtnPrimary}
            >
              {isHi ? 'बदलाव छोड़ें' : 'Discard edits'}
            </button>
          </div>
        </div>
      </Dialog>
    </div>
  )
}

export default ControlFacilityDetailPage
