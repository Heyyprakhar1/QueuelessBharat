import type React from 'react'
import { WORKSPACE_COPY, useLanguage, usePortalText } from '../i18n'
import { useCallback, useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { fetchAdminFacilities, reviewAdminFacility } from '../api/adminDirectory'
import { isDevSimulationAllowed } from '../api/directory'
import {
  CtrlIcon,
  ctrlBtnPrimary,
  ctrlInput,
  ctrlSelect,
  formatLabel,
  formatShortDate,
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
import { useControlToast } from '../context/ControlToastContext'
import type { AdminFacility } from '../types/adminDirectory'
import type { VerificationStatus } from '../types/directory'

export const ControlReviewsPage: React.FC = () => {
  const { language } = useLanguage()
  const { pt, isHi } = usePortalText()
  const wc = WORKSPACE_COPY[language].control.pages
  const [searchParams, setSearchParams] = useSearchParams()
  const { notify } = useControlToast()
  const devSimulationEnabled = isDevSimulationAllowed()
  const isSimulatedScope = devSimulationEnabled && searchParams.get('scope') === 'simulated'

  const [items, setItems] = useState<AdminFacility[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const selectedId = searchParams.get('facility') || items[0]?.id || ''
  const selected = items.find((f) => f.id === selectedId) || items[0] || null

  const [decision, setDecision] = useState<VerificationStatus>('in_review')
  const [srcTitle, setSrcTitle] = useState('')
  const [srcUrl, setSrcUrl] = useState('')
  const [note, setNote] = useState('')
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)

  const loadQueue = useCallback(
    (signal?: AbortSignal) => {
      setLoading(true)
      setError(null)
      fetchAdminFacilities(
        isSimulatedScope
          ? {
              include_archived: false,
              include_simulated: true,
              data_provenance: 'simulated',
              limit: 100,
              offset: 0,
            }
          : {
              include_archived: false,
              include_simulated: false,
              limit: 100,
              offset: 0,
            },
        signal
      )
        .then((res) => {
          if (!signal?.aborted) setItems(res.items)
        })
        .catch((err) => {
          if (!signal?.aborted) setError(err instanceof Error ? err.message : 'Unable to load queue')
        })
        .finally(() => {
          if (!signal?.aborted) setLoading(false)
        })
    },
    [isSimulatedScope]
  )

  useEffect(() => {
    document.title = 'Verification Queue — Startup Control Center — QueuelessBharat'
    const controller = new AbortController()
    loadQueue(controller.signal)
    return () => controller.abort()
  }, [loadQueue])

  useEffect(() => {
    if (selected) {
      setDecision(selected.verification_status as VerificationStatus)
      setSrcTitle(selected.source_title || '')
      setSrcUrl(selected.source_url || '')
      setNote('')
      setSaveError(null)
    }
  }, [selected])

  const switchScope = (scope: 'real' | 'simulated') => {
    const next = new URLSearchParams()
    if (scope === 'simulated' && devSimulationEnabled) {
      next.set('scope', 'simulated')
    }
    setSearchParams(next)
  }

  const selectFacility = (id: string) => {
    const next = new URLSearchParams(searchParams)
    next.set('facility', id)
    if (!devSimulationEnabled) next.delete('scope')
    setSearchParams(next)
  }

  const submitReview = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!selected || saving) return
    setSaving(true)
    setSaveError(null)
    try {
      const updated = await reviewAdminFacility(selected.id, {
        verification_status: decision,
        source_title: srcTitle.trim() || null,
        source_url: srcUrl.trim() || null,
        note: note.trim() || null,
      })
      setItems((prev) => prev.map((f) => (f.id === updated.id ? updated : f)))
      setNote('')
      notify(`Recorded review (${formatLabel(updated.verification_status)}) for "${updated.name}".`)
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'Unable to record review decision')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-[22px] font-semibold tracking-[-0.025em] text-[var(--qb-text)]">
            {wc.reviewsTitle}
          </h1>
          <p className="text-[13px] text-[var(--qb-text-muted)] mt-1">
            {wc.reviewsSubtitle}
          </p>
        </div>

        {devSimulationEnabled && (
          <div
            role="tablist"
            aria-label="Review queue dataset scope"
            className="inline-flex p-0.5 rounded-[8px] border border-[var(--qb-border-strong)] bg-[var(--qb-surface-subtle)]"
          >
            <button
              type="button"
              role="tab"
              aria-selected={!isSimulatedScope}
              onClick={() => switchScope('real')}
              className={`px-3 h-7 rounded-[6px] text-xs font-medium cursor-pointer transition-colors ${
                !isSimulatedScope
                  ? 'bg-[var(--qb-surface)] text-[var(--qb-text)] shadow-xs font-semibold'
                  : 'text-[var(--qb-text-secondary)] hover:text-[var(--qb-text)]'
              }`}
            >
              {pt('Real queue')}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={isSimulatedScope}
              onClick={() => switchScope('simulated')}
              className={`px-3 h-7 rounded-[6px] text-xs font-medium cursor-pointer transition-colors ${
                isSimulatedScope
                  ? 'bg-[var(--qb-warn-bg)] text-[var(--qb-warn-ink)] border border-[var(--qb-warn-line)] font-semibold'
                  : 'text-[var(--qb-text-secondary)] hover:text-[var(--qb-text)]'
              }`}
            >
              {pt('Simulated fixtures (dev)')}
            </button>
          </div>
        )}
      </div>

      {isSimulatedScope && (
        <div
          role="status"
          className="px-3.5 py-2.5 rounded-lg bg-[var(--qb-warn-bg)] border border-[var(--qb-warn-line)] text-[var(--qb-warn-ink)] text-[12.5px] flex items-start gap-2.5"
        >
          <span className="mt-0.5 shrink-0">{CtrlIcon.alert('w-4 h-4')}</span>
          <span>
            <strong>{pt('Development-only preview:')}</strong>{' '}
            {isHi
              ? 'वास्तविक आँकड़ों से अलग रखे गए सिम्युलेटेड रिकॉर्ड देखे जा रहे हैं। इन्हें सत्यापित वास्तविक सूची या लाइव कतार में नहीं बदला जा सकता।'
              : 'Viewing simulated fixtures isolated from real operational metrics. Simulated records cannot be marked as verified real-world listings or enabled for live queues.'}
          </span>
        </div>
      )}

      {loading ? (
        <Panel>
          <SectionLoading label="Loading review queue" rows={5} />
        </Panel>
      ) : error ? (
        <Panel>
          <SectionError title="Unable to load review queue" message={error} onRetry={() => loadQueue()} />
        </Panel>
      ) : items.length === 0 ? (
        <Panel>
          <SectionEmpty
            title={
              isSimulatedScope
                ? 'No simulated fixtures found'
                : 'No real facilities in verification queue'
            }
            description={
              isSimulatedScope
                ? 'Create or seed simulated fixtures in development to inspect them here.'
                : 'Create a real draft facility to populate the verification queue.'
            }
          />
        </Panel>
      ) : (
        <div className="grid grid-cols-1 xl:grid-cols-[330px_minmax(0,1fr)] gap-4 items-start">
          <Panel className="overflow-hidden">
            <div className="px-4 py-3 border-b border-[var(--qb-border)]">
              <h2 className="text-[13.5px] font-semibold">
                {isSimulatedScope ? 'Simulated fixtures' : 'Real facilities'} ({items.length})
              </h2>
            </div>
            <div className="max-h-[600px] overflow-y-auto divide-y divide-[var(--qb-border)]">
              {items.map((f) => {
                const active = selected?.id === f.id
                return (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => selectFacility(f.id)}
                    className={`w-full text-left px-4 py-3 space-y-1.5 cursor-pointer transition-colors ${
                      active
                        ? 'bg-[var(--qb-accent-soft)] shadow-[inset_3px_0_0_var(--qb-accent)]'
                        : 'hover:bg-[var(--qb-surface-subtle)]/40'
                    }`}
                  >
                    <div className="text-[13px] font-semibold text-[var(--qb-text)] leading-snug">
                      {f.name}
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      <VerificationBadge status={f.verification_status} />
                      <PublicationBadge status={f.publication_status} isArchived={f.is_archived} />
                      {f.data_provenance === 'simulated' && (
                        <ProvenanceBadgeCtrl status={f.data_provenance} />
                      )}
                    </div>
                  </button>
                )
              })}
            </div>
          </Panel>

          {selected && (
            <Panel>
              <div className="px-5 py-3.5 border-b border-[var(--qb-border)] flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <h2 className="text-[15px] font-semibold text-[var(--qb-text)] truncate">
                    {selected.name}
                  </h2>
                  <p className="text-xs text-[var(--qb-text-muted)]">
                    {selected.city}, {selected.state}
                  </p>
                </div>
                <ProvenanceBadgeCtrl status={selected.data_provenance} />
              </div>

              <div className="p-5 space-y-5">
                <dl className="grid grid-cols-1 sm:grid-cols-[140px_1fr] gap-y-2.5 gap-x-4 text-[13px]">
                  <dt className="text-[var(--qb-text-muted)]">Source title</dt>
                  <dd>{selected.source_title || 'Missing'}</dd>
                  <dt className="text-[var(--qb-text-muted)]">Source link</dt>
                  <dd className="break-all">
                    {isSafeHttpUrl(selected.source_url) ? (
                      <a
                        href={selected.source_url!}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-[var(--qb-accent)] hover:underline inline-flex items-center gap-1"
                      >
                        <span>{selected.source_url}</span>
                        {CtrlIcon.ext()}
                      </a>
                    ) : (
                      <span className="text-[var(--qb-text-muted)]">Not provided</span>
                    )}
                  </dd>
                  <dt className="text-[var(--qb-text-muted)]">Current status</dt>
                  <dd>
                    <VerificationBadge status={selected.verification_status} />
                  </dd>
                  <dt className="text-[var(--qb-text-muted)]">Partnership</dt>
                  <dd>
                    <PartnershipBadge status={selected.partnership_status} />
                  </dd>
                  <dt className="text-[var(--qb-text-muted)]">Last reviewed</dt>
                  <dd className="font-mono-num">{formatShortDate(selected.last_verified_at)}</dd>
                </dl>

                <form
                  onSubmit={(e) => void submitReview(e)}
                  className="pt-4 border-t border-[var(--qb-border)] space-y-3.5"
                >
                  {saveError && (
                    <div
                      role="alert"
                      className="p-3 rounded-lg bg-[var(--qb-err-bg)] border border-[var(--qb-err-line)] text-[var(--qb-err-ink)] text-xs"
                    >
                      {saveError}
                    </div>
                  )}

                  {selected.data_provenance === 'simulated' && (
                    <p className="text-xs text-[var(--qb-warn-ink)]">
                      Simulated fixtures cannot be marked as verified real-world listings.
                    </p>
                  )}

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                    <div className="space-y-1">
                      <label htmlFor="rv-decision" className="block text-[12.5px] font-semibold">
                        Decision
                      </label>
                      <select
                        id="rv-decision"
                        value={decision}
                        onChange={(e) => setDecision(e.target.value as VerificationStatus)}
                        className={`${ctrlSelect} w-full h-[38px]`}
                      >
                        <option value="in_review">In review</option>
                        <option
                          value="verified"
                          disabled={selected.data_provenance === 'simulated'}
                        >
                          Verified source
                          {selected.data_provenance === 'simulated' ? ' (blocked for simulated)' : ''}
                        </option>
                        <option value="needs_reverification">Needs re-review</option>
                        <option value="rejected">Rejected</option>
                        <option value="unverified">Unverified</option>
                      </select>
                    </div>
                    <div className="space-y-1">
                      <label htmlFor="rv-src-title" className="block text-[12.5px] font-semibold">
                        Source title
                      </label>
                      <input
                        id="rv-src-title"
                        value={srcTitle}
                        onChange={(e) => setSrcTitle(e.target.value)}
                        className={ctrlInput}
                      />
                    </div>
                    <div className="md:col-span-2 space-y-1">
                      <label htmlFor="rv-src-url" className="block text-[12.5px] font-semibold">
                        Source URL
                      </label>
                      <input
                        id="rv-src-url"
                        value={srcUrl}
                        onChange={(e) => setSrcUrl(e.target.value)}
                        placeholder="https://..."
                        className={ctrlInput}
                      />
                    </div>
                    <div className="md:col-span-2 space-y-1">
                      <label htmlFor="rv-note" className="block text-[12.5px] font-semibold">
                        Reviewer note
                      </label>
                      <textarea
                        id="rv-note"
                        value={note}
                        onChange={(e) => setNote(e.target.value)}
                        rows={3}
                        placeholder="Summarize what you checked against the cited source…"
                        className="w-full p-2.5 rounded-[7px] border border-[var(--qb-border-strong)] bg-[var(--qb-surface)] text-[13px] focus:border-[var(--qb-accent)] focus:outline-none focus:ring-2 focus:ring-[var(--qb-accent-soft)]"
                      />
                    </div>
                  </div>
                  <div className="flex justify-end">
                    <button type="submit" disabled={saving} className={ctrlBtnPrimary}>
                      {saving ? 'Saving…' : 'Record review decision'}
                    </button>
                  </div>
                </form>
              </div>
            </Panel>
          )}
        </div>
      )}
    </div>
  )
}

export default ControlReviewsPage
