import type React from 'react'
import { WORKSPACE_COPY, useLanguage, usePortalText } from '../i18n'
import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { fetchAdminFacilities } from '../api/adminDirectory'
import { isDevSimulationAllowed } from '../api/directory'
import {
  CtrlIcon,
  ctrlBtn,
  ctrlBtnSm,
  ctrlInput,
  ctrlSelect,
  formatLabel,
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
import type { AdminFacility } from '../types/adminDirectory'
import type { PublicationStatus } from '../types/directory'

export const ControlPublicationPage: React.FC = () => {
  const { language } = useLanguage()
  const { pt, isHi } = usePortalText()
  const wc = WORKSPACE_COPY[language].control.pages
  const devSimulationEnabled = isDevSimulationAllowed()
  const [items, setItems] = useState<AdminFacility[]>([])
  const [total, setTotal] = useState(0)
  const [searchInput, setSearchInput] = useState('')
  const [query, setQuery] = useState('')
  const [pubFilter, setPubFilter] = useState<PublicationStatus | ''>('')
  const [includeArchived, setIncludeArchived] = useState(true)
  const [includeSimulated, setIncludeSimulated] = useState(false)
  const [offset, setOffset] = useState(0)
  const limit = 20

  useEffect(() => {
    const t = window.setTimeout(() => {
      setQuery(searchInput.trim())
      setOffset(0)
    }, 250)
    return () => window.clearTimeout(t)
  }, [searchInput])

  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [modalFacility, setModalFacility] = useState<AdminFacility | null>(null)

  const load = useCallback(
    (signal?: AbortSignal) => {
      setLoading(true)
      setError(null)
      fetchAdminFacilities(
        {
          q: query || undefined,
          publication_status: pubFilter,
          include_archived: includeArchived || pubFilter === 'archived',
          include_simulated: devSimulationEnabled && includeSimulated,
          limit,
          offset,
        },
        signal
      )
        .then((res) => {
          if (signal?.aborted) return
          setItems(res.items)
          setTotal(res.total)
        })
        .catch((err) => {
          if (signal?.aborted) return
          setError(err instanceof Error ? err.message : 'Unable to load publication list')
        })
        .finally(() => {
          if (!signal?.aborted) setLoading(false)
        })
    },
    [query, pubFilter, includeArchived, devSimulationEnabled, includeSimulated, offset]
  )

  useEffect(() => {
    document.title = 'Publication — Startup Control Center — QueuelessBharat'
    const controller = new AbortController()
    load(controller.signal)
    return () => controller.abort()
  }, [load])

  const startRow = total === 0 ? 0 : offset + 1
  const endRow = Math.min(offset + limit, total)

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-[22px] font-semibold tracking-[-0.025em] text-[var(--qb-text)]">
            {wc.publicationTitle}
          </h1>
          <p className="text-[13px] text-[var(--qb-text-muted)] mt-0.5">
            {wc.publicationSubtitle}
          </p>
        </div>
        <button type="button" onClick={() => load()} className={ctrlBtn}>
          {pt('Refresh')}
        </button>
      </div>

      <div className="px-3.5 py-2.5 rounded-lg bg-[var(--ctrl-info-bg)] border border-[var(--ctrl-info-line)] text-[var(--ctrl-info-ink)] text-[12.5px] flex items-start gap-2.5">
        <span className="mt-0.5 shrink-0">{CtrlIcon.info('w-4 h-4')}</span>
        <span>
          <strong>{pt('Visibility vs. Partnership:')}</strong>{' '}
          {isHi
            ? 'नागरिकों को अनुमत शहर नीतियों के अंतर्गत प्रकाशित, गैर-संग्रहीत और गैर-सिम्युलेटेड केंद्र दिखाई देते हैं। गैर-भागीदार केंद्र केवल सूचनात्मक रहते हैं।'
            : 'Citizens see published, non-archived, non-simulated facilities within permitted city policies. Unpartnered facilities remain informational only.'}
        </span>
      </div>

      <Panel>
        <div className="px-4 py-3 border-b border-[var(--qb-border)] flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5 flex-1 min-w-0">
            <label htmlFor="pub-search-input" className="sr-only">
              {pt('Search facilities')}
            </label>
            <input
              id="pub-search-input"
              type="search"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder={pt('Search name, city, or address')}
              className={`${ctrlInput} h-[36px] max-w-xs`}
            />
            <label htmlFor="pub-filter-select" className="sr-only">
              {pt('Publication state')}
            </label>
            <select
              id="pub-filter-select"
              value={pubFilter}
              onChange={(e) => {
                setPubFilter(e.target.value as PublicationStatus | '')
                setOffset(0)
              }}
              className={ctrlSelect}
            >
              <option value="">{pt('All states')}</option>
              <option value="draft">{pt('Draft')}</option>
              <option value="published">{pt('Published')}</option>
              <option value="archived">{pt('Archived')}</option>
            </select>
            <label className="inline-flex items-center gap-1.5 text-xs text-[var(--qb-text-secondary)] cursor-pointer">
              <input
                type="checkbox"
                checked={includeArchived || pubFilter === 'archived'}
                disabled={pubFilter === 'archived'}
                onChange={(e) => {
                  setIncludeArchived(e.target.checked)
                  setOffset(0)
                }}
                className="accent-[var(--qb-accent)]"
              />
              <span>{pt('Include archived')}</span>
            </label>
            {devSimulationEnabled && (
              <label className="inline-flex items-center gap-1.5 text-xs text-[var(--qb-warn-ink)] cursor-pointer">
                <input
                  type="checkbox"
                  checked={includeSimulated}
                  onChange={(e) => {
                    setIncludeSimulated(e.target.checked)
                    setOffset(0)
                  }}
                  className="accent-[#B87B18]"
                />
                <span>{pt('Include simulated (dev)')}</span>
              </label>
            )}
          </div>
          <span className="font-mono-num text-xs text-[var(--qb-text-muted)]">
            {total} {isHi ? 'रिकॉर्ड' : total === 1 ? 'record' : 'records'}
          </span>
        </div>

        {loading ? (
          <SectionLoading label="Loading publication records" rows={5} />
        ) : error ? (
          <SectionError title="Unable to load facilities" message={error} onRetry={() => load()} />
        ) : items.length === 0 ? (
          <SectionEmpty
            title="No facilities match this publication filter"
            description="Adjust the publication state filter or create a new draft facility."
            action={
              pubFilter ? (
                <button
                  type="button"
                  onClick={() => {
                    setPubFilter('')
                    setOffset(0)
                  }}
                  className={ctrlBtnSm}
                >
                  {pt('Clear filter')}
                </button>
              ) : (
                <Link to="/control/directory/facilities/new" className={ctrlBtnSm}>
                  {pt('Create facility')}
                </Link>
              )
            }
          />
        ) : (
          <>
            {/* Desktop table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-[13px] border-collapse">
                <thead>
                  <tr className="bg-[var(--qb-surface-subtle)]/50 border-b border-[var(--qb-border)] text-left text-[11.5px] font-semibold text-[var(--qb-text-muted)]">
                    <th className="px-4 py-2.5">{pt('Facility')}</th>
                    <th className="px-4 py-2.5">{pt('Verification')}</th>
                    <th className="px-4 py-2.5">{pt('Publication')}</th>
                    <th className="px-4 py-2.5">{pt('Partnership')}</th>
                    <th className="px-4 py-2.5">{pt('Source')}</th>
                    <th className="px-4 py-2.5 text-right">{pt('Action')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--qb-border)]">
                  {items.map((f) => (
                    <tr
                      key={f.id}
                      className="hover:bg-[var(--qb-surface-subtle)]/35 transition-colors"
                    >
                      <td className="px-4 py-3 min-w-[200px]">
                        <Link
                          to={`/control/directory/facilities/${encodeURIComponent(f.id)}`}
                          className="font-semibold text-[var(--qb-text)] hover:text-[var(--qb-accent)] hover:underline"
                        >
                          {f.name}
                        </Link>
                        <div className="text-xs text-[var(--qb-text-muted)]">
                          {f.city}, {f.state} · {formatLabel(f.category)}
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <VerificationBadge status={f.verification_status} />
                      </td>
                      <td className="px-4 py-3">
                        <PublicationBadge status={f.publication_status} isArchived={f.is_archived} />
                      </td>
                      <td className="px-4 py-3">
                        <PartnershipBadge status={f.partnership_status} />
                      </td>
                      <td className="px-4 py-3">
                        <ProvenanceBadgeCtrl status={f.data_provenance} />
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => setModalFacility(f)}
                          className={ctrlBtnSm}
                        >
                          {f.publication_status === 'published'
                            ? 'Manage'
                            : f.is_archived
                              ? 'Restore / Update'
                              : 'Publish'}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Mobile cards */}
            <div className="md:hidden divide-y divide-[var(--qb-border)]">
              {items.map((f) => (
                <div key={f.id} className="p-4 space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <Link
                        to={`/control/directory/facilities/${encodeURIComponent(f.id)}`}
                        className="font-semibold text-[13.5px] text-[var(--qb-text)] hover:underline"
                      >
                        {f.name}
                      </Link>
                      <div className="text-xs text-[var(--qb-text-muted)]">
                        {f.city}, {f.state}
                      </div>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    <PublicationBadge status={f.publication_status} isArchived={f.is_archived} />
                    <VerificationBadge status={f.verification_status} />
                    <PartnershipBadge status={f.partnership_status} />
                  </div>
                  <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={() => setModalFacility(f)}
                      className={ctrlBtnSm}
                    >
                      Change visibility
                    </button>
                  </div>
                </div>
              ))}
            </div>

            {/* Pagination */}
            <div className="px-4 py-3 border-t border-[var(--qb-border)] flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--qb-text-muted)]">
              <span className="font-mono-num">
                Showing {startRow}–{endRow} of {total}
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={offset === 0}
                  onClick={() => setOffset(Math.max(0, offset - limit))}
                  className={ctrlBtnSm}
                >
                  Previous
                </button>
                <button
                  type="button"
                  disabled={offset + limit >= total}
                  onClick={() => setOffset(offset + limit)}
                  className={ctrlBtnSm}
                >
                  Next
                </button>
              </div>
            </div>
          </>
        )}
      </Panel>

      <PublicationModal
        facility={modalFacility}
        onClose={() => setModalFacility(null)}
        onUpdated={() => load()}
      />
    </div>
  )
}

export default ControlPublicationPage
