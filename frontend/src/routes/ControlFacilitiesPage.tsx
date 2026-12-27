import type React from 'react'
import { WORKSPACE_COPY, useLanguage, usePortalText } from '../i18n'
import { useCallback, useEffect, useState } from 'react'
import { Link, useLocation, useSearchParams } from 'react-router-dom'
import { fetchAdminFacilities } from '../api/adminDirectory'
import { isDevSimulationAllowed } from '../api/directory'
import {
  CtrlIcon,
  ctrlBtnPrimary,
  ctrlBtnSm,
  ctrlSelect,
  formatLabel,
  formatShortDate,
  Panel,
  PartnershipBadge,
  ProvenanceBadgeCtrl,
  PublicationBadge,
  SectionEmpty,
  SectionError,
  SectionLoading,
  VerificationBadge,
} from '../components/control/ControlPrimitives'
import type { AdminFacility } from '../types/adminDirectory'
import type {
  DataProvenance,
  FacilityOwnership,
  LocationCategory,
  PartnershipStatus,
  PublicationStatus,
  VerificationStatus,
} from '../types/directory'

const PAGE_SIZE = 20

const CATEGORIES: LocationCategory[] = [
  'hospital',
  'government_office',
  'rto',
  'municipal_service_centre',
  'university',
  'college',
  'diagnostic_centre',
  'bank',
  'public_service_centre',
]

export const ControlFacilitiesPage: React.FC = () => {
  const { language } = useLanguage()
  const { pt } = usePortalText()
  const wc = WORKSPACE_COPY[language].control.pages
  const [searchParams, setSearchParams] = useSearchParams()
  const location = useLocation()
  const devSimulationEnabled = isDevSimulationAllowed()

  const urlQ = searchParams.get('q') || ''
  const urlCity = searchParams.get('city') || ''
  const urlCat = (searchParams.get('category') || '') as LocationCategory | ''
  const urlOwn = (searchParams.get('ownership') || '') as FacilityOwnership | ''
  const urlVerif = (searchParams.get('verification') || '') as VerificationStatus | ''
  const urlPub = (searchParams.get('publication') || '') as PublicationStatus | ''
  const urlPartner = (searchParams.get('partnership') || '') as PartnershipStatus | ''
  const rawUrlProv = (searchParams.get('provenance') || '') as DataProvenance | ''
  const urlProv = rawUrlProv === 'simulated' && !devSimulationEnabled ? '' : rawUrlProv
  const urlSimulated = devSimulationEnabled && (searchParams.get('simulated') === '1' || urlProv === 'simulated')
  const urlArchived = searchParams.get('archived') === '1'
  const urlOffset = Math.max(0, Number.parseInt(searchParams.get('offset') || '0', 10) || 0)

  const [qInput, setQInput] = useState(urlQ)
  const [cityInput, setCityInput] = useState(urlCity)
  const [showMoreFilters, setShowMoreFilters] = useState(
    Boolean(urlCat || urlOwn || urlPub || urlPartner || urlProv || urlArchived || urlSimulated)
  )

  const [items, setItems] = useState<AdminFacility[]>([])
  const [total, setTotal] = useState(0)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [nonce, setNonce] = useState(0)

  useEffect(() => {
    document.title = 'Facilities — Startup Control Center — QueuelessBharat'
  }, [])

  useEffect(() => {
    setQInput(urlQ)
  }, [urlQ])

  useEffect(() => {
    setCityInput(urlCity)
  }, [urlCity])

  const updateParams = useCallback(
    (patch: Record<string, string | null>) => {
      const next = new URLSearchParams(searchParams)
      for (const [k, v] of Object.entries(patch)) {
        if (!v) next.delete(k)
        else next.set(k, v)
      }
      if (!('offset' in patch)) {
        next.delete('offset')
      }
      setSearchParams(next, { replace: false })
    },
    [searchParams, setSearchParams]
  )

  // Debounce free-text search cleanly
  useEffect(() => {
    if (qInput === urlQ) return
    const t = setTimeout(() => updateParams({ q: qInput.trim() || null }), 260)
    return () => clearTimeout(t)
  }, [qInput, urlQ, updateParams])

  // Fetch with AbortController to prevent stale async responses overwriting newer results
  useEffect(() => {
    const controller = new AbortController()
    setLoading(true)
    setError(null)
    fetchAdminFacilities(
      {
        q: urlQ || undefined,
        city: urlCity || undefined,
        category: urlCat || undefined,
        ownership_type: urlOwn || undefined,
        verification_status: urlVerif || undefined,
        publication_status: urlPub || undefined,
        partnership_status: urlPartner || undefined,
        data_provenance: urlProv || undefined,
        include_archived: urlArchived,
        include_simulated: urlSimulated,
        limit: PAGE_SIZE,
        offset: urlOffset,
      },
      controller.signal
    )
      .then((resp) => {
        setItems(resp.items)
        setTotal(resp.total)
        setLoading(false)
      })
      .catch((err) => {
        if (controller.signal.aborted) return
        setItems([])
        setTotal(0)
        setError(err instanceof Error ? err.message : 'Unable to load facilities')
        setLoading(false)
      })
    return () => controller.abort()
  }, [urlQ, urlCity, urlCat, urlOwn, urlVerif, urlPub, urlPartner, urlProv, urlArchived, urlSimulated, urlOffset, nonce])

  const chips: Array<[string, string]> = []
  if (urlQ) chips.push(['q', `Search: "${urlQ}"`])
  if (urlCity) chips.push(['city', `City: ${urlCity}`])
  if (urlVerif) chips.push(['verification', `Verification: ${formatLabel(urlVerif)}`])
  if (urlCat) chips.push(['category', `Category: ${formatLabel(urlCat)}`])
  if (urlOwn) chips.push(['ownership', `Ownership: ${formatLabel(urlOwn)}`])
  if (urlPub) chips.push(['publication', `Publication: ${formatLabel(urlPub)}`])
  if (urlPartner) chips.push(['partnership', `Partnership: ${formatLabel(urlPartner)}`])
  if (urlProv) chips.push(['provenance', `Source: ${formatLabel(urlProv)}`])
  if (urlArchived) chips.push(['archived', 'Including archived'])
  if (urlSimulated && urlProv !== 'simulated') chips.push(['simulated', 'Including simulated (dev)'])

  const resetAll = () => {
    setQInput('')
    setCityInput('')
    setSearchParams(new URLSearchParams())
  }

  const startIdx = total === 0 ? 0 : urlOffset + 1
  const endIdx = Math.min(urlOffset + items.length, total)
  const hasPrev = urlOffset > 0
  const hasNext = urlOffset + PAGE_SIZE < total

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-[22px] font-semibold tracking-[-0.025em] text-[var(--qb-text)]">
            {wc.facilitiesTitle}
          </h1>
          <p className="text-[13px] text-[var(--qb-text-muted)] mt-1">
            {wc.facilitiesSubtitle}
          </p>
        </div>
        <Link to="/control/directory/facilities/new" className={ctrlBtnPrimary}>
          {CtrlIcon.plus()}
          <span>{pt('Create facility')}</span>
        </Link>
      </div>

      {urlSimulated && (
        <div
          role="status"
          className="px-3.5 py-2.5 rounded-lg bg-[var(--qb-warn-bg)] border border-[var(--qb-warn-line)] text-[var(--qb-warn-ink)] text-[12.5px] flex items-start gap-2.5"
        >
          <span className="mt-0.5 shrink-0">{CtrlIcon.alert('w-4 h-4')}</span>
          <span>
            <strong>Development-only view:</strong> Simulated fixtures are included in this list.
            They remain excluded from real KPIs, public discovery, and live queues.
          </span>
        </div>
      )}

      <Panel>
        {/* Prominent search + primary filters */}
        <div className="border-b border-[var(--qb-border)]">
          <div className="p-3 sm:p-3.5 flex flex-wrap items-center gap-2">
            <div className="relative flex-1 min-w-[200px]">
              <span className="absolute left-3 top-1/2 -translate-y-1/2 text-[var(--qb-text-muted)] pointer-events-none">
                {CtrlIcon.search()}
              </span>
              <label htmlFor="admin-fac-search" className="sr-only">
                {pt('Search facilities by name, city, or address')}
              </label>
              <input
                id="admin-fac-search"
                type="search"
                value={qInput}
                onChange={(e) => setQInput(e.target.value)}
                placeholder={pt('Search name, city, or address')}
                className="w-full h-[38px] pl-9 pr-3 rounded-[7px] border border-[var(--qb-border-strong)] bg-[var(--qb-surface)] text-[13px] text-[var(--qb-text)] placeholder:text-[var(--qb-text-muted)] focus:border-[var(--qb-accent)] focus:outline-none focus:ring-2 focus:ring-[var(--qb-accent-soft)]"
              />
            </div>

            <select
              aria-label="Filter by verification status"
              value={urlVerif}
              onChange={(e) => updateParams({ verification: e.target.value || null })}
              className={ctrlSelect}
            >
              <option value="">{pt('Any verification')}</option>
              <option value="unverified">{pt('Unverified')}</option>
              <option value="in_review">{pt('In review')}</option>
              <option value="verified">{pt('Verified source')}</option>
              <option value="needs_reverification">{pt('Needs re-review')}</option>
              <option value="rejected">{pt('Rejected')}</option>
            </select>

            <button
              type="button"
              aria-expanded={showMoreFilters}
              onClick={() => setShowMoreFilters((v) => !v)}
              className={ctrlBtnSm}
            >
              {CtrlIcon.filter()}
              <span>{pt('Filters')}</span>
            </button>
          </div>

          {showMoreFilters && (
            <div className="px-3 sm:px-3.5 py-2.5 border-t border-[var(--qb-border)] bg-[var(--qb-surface-subtle)]/40 flex flex-wrap items-center gap-2">
              <form
                onSubmit={(e) => {
                  e.preventDefault()
                  updateParams({ city: cityInput.trim() || null })
                }}
                className="flex items-center gap-1.5"
              >
                <label htmlFor="admin-fac-city" className="sr-only">
                  Filter by city name
                </label>
                <input
                  id="admin-fac-city"
                  type="text"
                  value={cityInput}
                  onChange={(e) => setCityInput(e.target.value)}
                  onBlur={() => {
                    if (cityInput.trim() !== urlCity) updateParams({ city: cityInput.trim() || null })
                  }}
                  placeholder="City filter"
                  className="h-[36px] w-[140px] px-2.5 rounded-[7px] border border-[var(--qb-border-strong)] bg-[var(--qb-surface)] text-[12.5px]"
                />
              </form>

              <select
                aria-label="Filter by category"
                value={urlCat}
                onChange={(e) => updateParams({ category: e.target.value || null })}
                className={ctrlSelect}
              >
                <option value="">Any category</option>
                {CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {formatLabel(c)}
                  </option>
                ))}
              </select>

              <select
                aria-label="Filter by ownership"
                value={urlOwn}
                onChange={(e) => updateParams({ ownership: e.target.value || null })}
                className={ctrlSelect}
              >
                <option value="">Any ownership</option>
                <option value="government">Government</option>
                <option value="private">Private</option>
                <option value="ppp">PPP</option>
                <option value="unknown">Unknown</option>
              </select>

              <select
                aria-label="Filter by publication"
                value={urlPub}
                onChange={(e) => updateParams({ publication: e.target.value || null })}
                className={ctrlSelect}
              >
                <option value="">Any publication</option>
                <option value="draft">Draft</option>
                <option value="published">Published</option>
                <option value="archived">Archived</option>
              </select>

              <select
                aria-label="Filter by partnership"
                value={urlPartner}
                onChange={(e) => updateParams({ partnership: e.target.value || null })}
                className={ctrlSelect}
              >
                <option value="">Any partnership</option>
                <option value="unpartnered">Unpartnered</option>
                <option value="partner_requested">Partner requested</option>
                <option value="onboarding">Onboarding</option>
                <option value="active_partner">Active partner</option>
                <option value="suspended">Suspended</option>
              </select>

              <select
                aria-label="Filter by source provenance"
                value={urlProv}
                onChange={(e) => updateParams({ provenance: e.target.value || null })}
                className={ctrlSelect}
              >
                <option value="">Any provenance</option>
                <option value="verified_source">Verified source</option>
                <option value="manually_maintained">Maintained</option>
                <option value="unverified">Unverified</option>
                {devSimulationEnabled && <option value="simulated">Simulated (dev)</option>}
              </select>

              <label className="inline-flex items-center gap-1.5 text-[12.5px] text-[var(--qb-text-secondary)] cursor-pointer px-1">
                <input
                  type="checkbox"
                  checked={urlArchived}
                  onChange={(e) => updateParams({ archived: e.target.checked ? '1' : null })}
                  className="accent-[#0A5749] dark:accent-[#47C5AD]"
                />
                <span>Include archived</span>
              </label>

              {devSimulationEnabled && (
                <label className="inline-flex items-center gap-1.5 text-[12.5px] text-[var(--qb-warn-ink)] cursor-pointer px-1">
                  <input
                    type="checkbox"
                    checked={urlSimulated}
                    disabled={urlProv === 'simulated'}
                    onChange={(e) => updateParams({ simulated: e.target.checked ? '1' : null })}
                    className="accent-[#B87B18]"
                  />
                  <span>Include simulated (dev)</span>
                </label>
              )}
            </div>
          )}

          {chips.length > 0 && (
            <div className="px-3 sm:px-3.5 pb-3 pt-1 flex flex-wrap items-center gap-1.5">
              {chips.map(([key, label]) => (
                <span
                  key={key}
                  className="inline-flex items-center gap-1.5 h-6 px-2 rounded-full bg-[var(--qb-accent-soft)] text-[var(--qb-accent-soft-ink)] text-[11.5px] font-medium"
                >
                  <span>{label}</span>
                  <button
                    type="button"
                    aria-label={`Remove filter ${label}`}
                    onClick={() => updateParams({ [key]: null })}
                    className="font-bold cursor-pointer leading-none"
                  >
                    &times;
                  </button>
                </span>
              ))}
              <button
                type="button"
                onClick={resetAll}
                className="text-xs font-semibold text-[var(--qb-accent)] hover:underline ml-1 cursor-pointer"
              >
                Reset all
              </button>
            </div>
          )}
        </div>

        {loading ? (
          <SectionLoading label="Loading facilities" rows={5} />
        ) : error ? (
          <SectionError
            title="Unable to load facilities"
            message={error}
            onRetry={() => setNonce((n) => n + 1)}
          />
        ) : items.length === 0 ? (
          <SectionEmpty
            title={chips.length > 0 ? 'No matching facilities' : 'No facilities added yet'}
            description={
              chips.length > 0
                ? 'Adjust your search query or reset active filters.'
                : 'Create a draft facility to start source verification and directory setup.'
            }
            action={
              chips.length > 0 ? (
                <button type="button" onClick={resetAll} className={ctrlBtnSm}>
                  Reset filters
                </button>
              ) : (
                <Link to="/control/directory/facilities/new" className={ctrlBtnPrimary}>
                  {CtrlIcon.plus()}
                  <span>Create facility</span>
                </Link>
              )
            }
          />
        ) : (
          <>
            {/* Desktop table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full border-collapse text-[13px]">
                <thead>
                  <tr className="bg-[var(--qb-surface-subtle)]/50 border-b border-[var(--qb-border)] text-left text-[11.5px] font-semibold text-[var(--qb-text-muted)]">
                    <th className="px-4 py-2.5">{pt('Facility')}</th>
                    <th className="px-4 py-2.5">{pt('Ownership')}</th>
                    <th className="px-4 py-2.5">{pt('Verification')}</th>
                    <th className="px-4 py-2.5">{pt('Publication')}</th>
                    <th className="px-4 py-2.5">{pt('Partnership')}</th>
                    <th className="px-4 py-2.5 whitespace-nowrap">{pt('Last reviewed')}</th>
                    <th className="px-4 py-2.5 text-right">{pt('Action')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--qb-border)]">
                  {items.map((fac) => (
                    <tr
                      key={fac.id}
                      className="hover:bg-[var(--qb-surface-subtle)]/35 transition-colors"
                    >
                      <td className="px-4 py-3 min-w-[220px]">
                        <Link
                          to={`/control/directory/facilities/${encodeURIComponent(fac.id)}`}
                          state={{ fromSearch: location.search }}
                          className="font-semibold text-[var(--qb-text)] hover:text-[var(--qb-accent)] block leading-snug"
                        >
                          {fac.name}
                        </Link>
                        <div className="flex flex-wrap items-center gap-1.5 mt-0.5">
                          <span className="text-xs text-[var(--qb-text-muted)]">
                            {fac.city}, {fac.state}
                          </span>
                          {fac.data_provenance === 'simulated' && (
                            <ProvenanceBadgeCtrl status={fac.data_provenance} />
                          )}
                        </div>
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap text-[var(--qb-text-secondary)]">
                        {formatLabel(fac.ownership_type)}
                      </td>
                      <td className="px-4 py-3">
                        <VerificationBadge status={fac.verification_status} />
                      </td>
                      <td className="px-4 py-3">
                        <PublicationBadge
                          status={fac.publication_status}
                          isArchived={fac.is_archived}
                        />
                      </td>
                      <td className="px-4 py-3">
                        <PartnershipBadge status={fac.partnership_status} />
                      </td>
                      <td className="px-4 py-3 font-mono-num text-xs text-[var(--qb-text-muted)] whitespace-nowrap">
                        {formatShortDate(fac.last_verified_at)}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <Link
                          to={`/control/directory/facilities/${encodeURIComponent(fac.id)}`}
                          state={{ fromSearch: location.search }}
                          className={ctrlBtnSm}
                        >
                          Manage &rarr;
                        </Link>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Compact mobile record cards */}
            <div className="md:hidden divide-y divide-[var(--qb-border)]">
              {items.map((fac) => (
                <div key={fac.id} className="p-4 space-y-2.5">
                  <div className="flex items-start justify-between gap-2.5">
                    <div className="min-w-0">
                      <div className="text-[13.5px] font-semibold text-[var(--qb-text)] leading-snug break-words">
                        {fac.name}
                      </div>
                      <div className="text-xs text-[var(--qb-text-muted)] mt-0.5">
                        {fac.city}, {fac.state} · {formatLabel(fac.ownership_type)}
                      </div>
                    </div>
                    <Link
                      to={`/control/directory/facilities/${encodeURIComponent(fac.id)}`}
                      state={{ fromSearch: location.search }}
                      className={ctrlBtnSm}
                    >
                      Open
                    </Link>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    <VerificationBadge status={fac.verification_status} />
                    <PublicationBadge
                      status={fac.publication_status}
                      isArchived={fac.is_archived}
                    />
                    <PartnershipBadge status={fac.partnership_status} />
                    {fac.data_provenance === 'simulated' && (
                      <ProvenanceBadgeCtrl status={fac.data_provenance} />
                    )}
                  </div>
                  <div className="text-[11.5px] text-[var(--qb-text-muted)] font-mono-num">
                    Last reviewed: {formatShortDate(fac.last_verified_at)}
                  </div>
                </div>
              ))}
            </div>

            {/* Pagination */}
            <div className="px-4 py-2.5 border-t border-[var(--qb-border)] flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--qb-text-muted)]">
              <span className="tabular-nums">
                Showing {startIdx}–{endIdx} of {total}
              </span>
              <div className="flex gap-1.5">
                <button
                  type="button"
                  disabled={!hasPrev}
                  onClick={() =>
                    updateParams({ offset: hasPrev ? String(Math.max(0, urlOffset - PAGE_SIZE)) : null })
                  }
                  className={ctrlBtnSm}
                >
                  Previous
                </button>
                <button
                  type="button"
                  disabled={!hasNext}
                  onClick={() => updateParams({ offset: String(urlOffset + PAGE_SIZE) })}
                  className={ctrlBtnSm}
                >
                  Next
                </button>
              </div>
            </div>
          </>
        )}
      </Panel>
    </div>
  )
}

export default ControlFacilitiesPage
