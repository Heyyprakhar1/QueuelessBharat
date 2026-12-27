import type React from 'react'
import { WORKSPACE_COPY, useLanguage, usePortalText } from '../i18n'
import { useCallback, useEffect, useState } from 'react'
import { fetchAdminAuditLogs } from '../api/adminDirectory'
import {
  ControlDrawer,
  CtrlBadge,
  ctrlBtn,
  ctrlBtnSm,
  ctrlInput,
  ctrlSelect,
  formatLabel,
  formatUtcDateTime,
  Panel,
  ProvenanceBadgeCtrl,
  SectionEmpty,
  SectionError,
  SectionLoading,
} from '../components/control/ControlPrimitives'
import type { DirectoryAuditLog } from '../types/adminDirectory'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export const ControlAuditLogsPage: React.FC = () => {
  const { language } = useLanguage()
  const { pt } = usePortalText()
  const wc = WORKSPACE_COPY[language].control.pages
  const [items, setItems] = useState<DirectoryAuditLog[]>([])
  const [total, setTotal] = useState(0)
  const [entityType, setEntityType] = useState('')
  const [entityIdInput, setEntityIdInput] = useState('')
  const [appliedEntityId, setAppliedEntityId] = useState('')
  const [idValidationMsg, setIdValidationMsg] = useState<string | null>(null)
  const [offset, setOffset] = useState(0)
  const limit = 25

  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [selected, setSelected] = useState<DirectoryAuditLog | null>(null)

  const load = useCallback(
    (signal?: AbortSignal) => {
      setLoading(true)
      setError(null)
      fetchAdminAuditLogs(
        {
          entityType: entityType || undefined,
          entityId: appliedEntityId || undefined,
          limit,
          offset,
          signal,
        }
      )
        .then((res) => {
          if (signal?.aborted) return
          setItems(res.items)
          setTotal(res.total)
        })
        .catch((err) => {
          if (signal?.aborted) return
          setError(err instanceof Error ? err.message : 'Unable to load audit logs')
        })
        .finally(() => {
          if (!signal?.aborted) setLoading(false)
        })
    },
    [entityType, appliedEntityId, offset]
  )

  useEffect(() => {
    document.title = 'Audit Logs — Startup Control Center — QueuelessBharat'
    const controller = new AbortController()
    load(controller.signal)
    return () => controller.abort()
  }, [load])

  const applyEntityIdFilter = (e: React.FormEvent) => {
    e.preventDefault()
    const trimmed = entityIdInput.trim()
    if (trimmed && !UUID_RE.test(trimmed)) {
      setIdValidationMsg('Enter a complete UUID record ID (e.g. 8-4-4-4-12 hex format).')
      return
    }
    setIdValidationMsg(null)
    setAppliedEntityId(trimmed)
    setOffset(0)
  }

  const startRow = total === 0 ? 0 : offset + 1
  const endRow = Math.min(offset + limit, total)

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-[22px] font-semibold tracking-[-0.025em] text-[var(--qb-text)]">
            {wc.auditTitle}
          </h1>
          <p className="text-[13px] text-[var(--qb-text-muted)] mt-0.5">
            {wc.auditSubtitle}
          </p>
        </div>
        <button type="button" onClick={() => load()} className={ctrlBtn}>
          {pt('Refresh')}
        </button>
      </div>

      <Panel>
        <form
          onSubmit={applyEntityIdFilter}
          className="px-4 py-3 border-b border-[var(--qb-border)] flex flex-wrap items-end gap-3"
        >
          <div className="space-y-1">
            <label htmlFor="audit-entity-type" className="block text-[11.5px] font-semibold text-[var(--qb-text-muted)]">
              {pt('Record type')}
            </label>
            <select
              id="audit-entity-type"
              value={entityType}
              onChange={(e) => {
                setEntityType(e.target.value)
                setOffset(0)
              }}
              className={ctrlSelect}
            >
              <option value="">{pt('All types')}</option>
              <option value="facility">{pt('Facility')}</option>
              <option value="service">{pt('Service')}</option>
            </select>
          </div>
          <div className="space-y-1 flex-1 min-w-[210px] max-w-sm">
            <label htmlFor="audit-entity-id" className="block text-[11.5px] font-semibold text-[var(--qb-text-muted)]">
              {pt('Record UUID (optional)')}
            </label>
            <input
              id="audit-entity-id"
              value={entityIdInput}
              onChange={(e) => {
                setEntityIdInput(e.target.value)
                if (idValidationMsg) setIdValidationMsg(null)
              }}
              placeholder="xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx"
              className={`${ctrlInput} h-[36px] font-mono-num text-xs`}
            />
          </div>
          <div className="flex items-center gap-2">
            <button type="submit" className={ctrlBtn}>
              {pt('Apply')}
            </button>
            {(entityType || appliedEntityId) && (
              <button
                type="button"
                onClick={() => {
                  setEntityType('')
                  setEntityIdInput('')
                  setAppliedEntityId('')
                  setIdValidationMsg(null)
                  setOffset(0)
                }}
                className={ctrlBtnSm}
              >
                {pt('Reset')}
              </button>
            )}
          </div>
          {idValidationMsg && (
            <p role="alert" className="w-full text-xs text-[var(--qb-err-ink)]">
              {idValidationMsg}
            </p>
          )}
        </form>

        {loading ? (
          <SectionLoading label="Loading audit logs" rows={5} />
        ) : error ? (
          <SectionError title="Unable to load audit logs" message={error} onRetry={() => load()} />
        ) : items.length === 0 ? (
          <SectionEmpty
            title="No audit events found"
            description="Administrative directory mutations are recorded automatically as read-only events."
          />
        ) : (
          <>
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-[13px] border-collapse">
                <thead>
                  <tr className="bg-[var(--qb-surface-subtle)]/50 border-b border-[var(--qb-border)] text-left text-[11.5px] font-semibold text-[var(--qb-text-muted)]">
                    <th className="px-4 py-2.5">{pt('Timestamp (UTC)')}</th>
                    <th className="px-4 py-2.5">{pt('Action')}</th>
                    <th className="px-4 py-2.5">{pt('Origin')}</th>
                    <th className="px-4 py-2.5">{pt('Record')}</th>
                    <th className="px-4 py-2.5">{pt('Note')}</th>
                    <th className="px-4 py-2.5 text-right">{pt('Details')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--qb-border)]">
                  {items.map((a) => (
                    <tr key={a.id} className="hover:bg-[var(--qb-surface-subtle)]/35">
                      <td className="px-4 py-3 font-mono-num text-xs text-[var(--qb-text-muted)] whitespace-nowrap">
                        {formatUtcDateTime(a.created_at)}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <CtrlBadge tone="info" className="font-mono-num">
                          {a.action}
                        </CtrlBadge>
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        {a.is_simulated === true ? (
                          <span
                            className="inline-flex items-center gap-1.5"
                            title={
                              a.provenance_source === 'event'
                                ? 'Recorded in immutable event payload'
                                : 'Inferred from current record state (not recorded at event time)'
                            }
                          >
                            <ProvenanceBadgeCtrl status="simulated" />
                            {a.provenance_source === 'current_record' && (
                              <span className="text-[10.5px] text-[var(--qb-text-muted)]">
                                current
                              </span>
                            )}
                          </span>
                        ) : a.is_simulated === false ? (
                          <CtrlBadge
                            tone="neutral"
                          >
                            <span
                              title={
                                a.provenance_source === 'event'
                                  ? 'Recorded in immutable event payload'
                                  : 'Inferred from current record state (not recorded at event time)'
                              }
                            >
                              {a.provenance_source === 'event' ? 'Real (event)' : 'Real (current)'}
                            </span>
                          </CtrlBadge>
                        ) : (
                          <CtrlBadge tone="neutral">Unknown</CtrlBadge>
                        )}
                      </td>
                      <td className="px-4 py-3 font-mono-num text-xs text-[var(--qb-text-secondary)]">
                        {formatLabel(a.entity_type)} · {a.entity_id.slice(0, 8)}…
                      </td>
                      <td className="px-4 py-3 text-[var(--qb-text-secondary)] max-w-[300px] truncate">
                        {a.note || '—'}
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        <button type="button" onClick={() => setSelected(a)} className={ctrlBtnSm}>
                          {pt('Inspect')}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="md:hidden divide-y divide-[var(--qb-border)]">
              {items.map((a) => (
                <button
                  key={a.id}
                  type="button"
                  onClick={() => setSelected(a)}
                  className="w-full text-left p-4 space-y-1.5 hover:bg-[var(--qb-surface-subtle)]/35 cursor-pointer"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="flex flex-wrap items-center gap-1.5">
                      <CtrlBadge tone="info" className="font-mono-num">
                        {a.action}
                      </CtrlBadge>
                      {a.is_simulated === true && <ProvenanceBadgeCtrl status="simulated" />}
                    </span>
                    <span className="font-mono-num text-[11px] text-[var(--qb-text-muted)]">
                      {formatUtcDateTime(a.created_at)}
                    </span>
                  </div>
                  <div className="text-xs font-mono-num text-[var(--qb-text-secondary)]">
                    {formatLabel(a.entity_type)} · {a.entity_id.slice(0, 8)}…
                  </div>
                  <div className="text-xs text-[var(--qb-text-muted)] truncate">{a.note || '—'}</div>
                </button>
              ))}
            </div>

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

      <ControlDrawer
        isOpen={Boolean(selected)}
        title={selected ? `Audit Event — ${selected.id.slice(0, 8)}` : 'Audit Event'}
        onClose={() => setSelected(null)}
      >
        {selected && (
          <>
            <dl className="grid grid-cols-[120px_1fr] gap-y-2 gap-x-3 text-[13px]">
              <dt className="text-[var(--qb-text-muted)]">Event ID</dt>
              <dd className="font-mono-num text-xs break-all">{selected.id}</dd>
              <dt className="text-[var(--qb-text-muted)]">Timestamp</dt>
              <dd className="font-mono-num">{formatUtcDateTime(selected.created_at)}</dd>
              <dt className="text-[var(--qb-text-muted)]">Action</dt>
              <dd className="flex flex-wrap items-center gap-1.5">
                <CtrlBadge tone="info" className="font-mono-num">
                  {selected.action}
                </CtrlBadge>
                {selected.is_simulated === true && <ProvenanceBadgeCtrl status="simulated" />}
              </dd>
              <dt className="text-[var(--qb-text-muted)]">Origin</dt>
              <dd className="space-y-0.5">
                <div>
                  {selected.is_simulated === true
                    ? 'Simulated fixture (dev only)'
                    : selected.is_simulated === false
                      ? 'Real directory record'
                      : 'Not recorded / unknown'}
                </div>
                <div className="text-[11.5px] text-[var(--qb-text-muted)]">
                  {selected.provenance_source === 'event'
                    ? 'Source: recorded in immutable event payload.'
                    : selected.provenance_source === 'current_record'
                      ? 'Source: inferred from current record state (not recorded at event time).'
                      : 'Source: unavailable.'}
                </div>
              </dd>
              <dt className="text-[var(--qb-text-muted)]">Record</dt>
              <dd className="font-mono-num text-xs break-all">
                {selected.entity_type}:{selected.entity_id}
              </dd>
              <dt className="text-[var(--qb-text-muted)]">Actor ID</dt>
              <dd className="font-mono-num text-xs break-all">
                {selected.actor_user_id || 'system'}
              </dd>
              <dt className="text-[var(--qb-text-muted)]">Note</dt>
              <dd>{selected.note || '—'}</dd>
            </dl>
            <div>
              <div className="text-xs font-medium text-[var(--qb-text-muted)] mb-1.5">
                Change Payload (Read-Only)
              </div>
              <pre className="p-3 rounded-lg bg-[var(--qb-surface-subtle)] border border-[var(--qb-border)] font-mono-num text-xs overflow-x-auto whitespace-pre-wrap break-words">
                {JSON.stringify(selected.changes, null, 2)}
              </pre>
            </div>
          </>
        )}
      </ControlDrawer>
    </div>
  )
}

export default ControlAuditLogsPage
