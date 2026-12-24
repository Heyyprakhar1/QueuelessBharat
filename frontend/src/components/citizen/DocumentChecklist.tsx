import { useEffect, useState } from 'react'
import type React from 'react'
import { CITIZEN_COPY, useLanguage } from '../../i18n'
import type { DocumentChecklistItem } from '../../types/planner'
import { ExternalLinkIcon } from './CitizenIcons'

interface DocumentChecklistProps {
  serviceId: string
  items: DocumentChecklistItem[]
  sourceTitle?: string | null
  sourceUrl?: string | null
  verificationDate?: string | null
  disclaimer?: string | null
}

/**
 * Interactive local-only document readiness checklist.
 * Strictly stores checked IDs in localStorage — never uploads documents or IDs.
 */
export const DocumentChecklist: React.FC<DocumentChecklistProps> = ({
  serviceId,
  items,
  sourceTitle,
  sourceUrl,
  verificationDate,
  disclaimer,
}) => {
  const { language } = useLanguage()
  const copy = CITIZEN_COPY[language].service
  const storageKey = `qb_checklist_${serviceId}`

  const [checked, setChecked] = useState<Record<string, boolean>>(() => {
    try {
      const raw = localStorage.getItem(storageKey)
      return raw ? (JSON.parse(raw) as Record<string, boolean>) : {}
    } catch {
      return {}
    }
  })

  useEffect(() => {
    try {
      const raw = localStorage.getItem(storageKey)
      setChecked(raw ? (JSON.parse(raw) as Record<string, boolean>) : {})
    } catch {
      setChecked({})
    }
  }, [storageKey])

  const toggle = (id: string) => {
    setChecked((prev) => {
      const next = { ...prev, [id]: !prev[id] }
      try {
        localStorage.setItem(storageKey, JSON.stringify(next))
      } catch {
        // Ignore storage quota restrictions
      }
      return next
    })
  }

  if (items.length === 0) {
    return (
      <div className="py-5 border-t border-[var(--qb-border)] text-sm text-[var(--qb-text-muted)]">
        {copy.checklistEmpty}
      </div>
    )
  }

  const done = items.filter((it) => checked[it.id]).length
  const pct = Math.round((done / items.length) * 100)

  return (
    <div className="space-y-3">
      <div className="flex items-baseline justify-between gap-2">
        <h2 className="font-display text-xl font-medium text-[var(--qb-text)]">
          {copy.checklistHeading}
        </h2>
        <span className="text-xs sm:text-[13px] font-semibold text-[var(--qb-text-muted)] tabular-nums">
          {copy.checklistReady
            .replace('{done}', String(done))
            .replace('{total}', String(items.length))}
        </span>
      </div>

      <div
        role="progressbar"
        aria-valuenow={done}
        aria-valuemin={0}
        aria-valuemax={items.length}
        aria-label={copy.checklistHeading}
        className="h-1.5 rounded-full bg-[var(--qb-surface-subtle)] overflow-hidden"
      >
        <div
          className="h-full rounded-full bg-[var(--qb-accent)] transition-[width] duration-200"
          style={{ width: `${pct}%` }}
        />
      </div>

      <p className="text-xs sm:text-[13px] text-[var(--qb-text-muted)]">
        {copy.checklistLocalNote}
      </p>

      <div className="border-t border-[var(--qb-border)]">
        {items.map((item) => {
          const formatLabel =
            item.requirement_type === 'ORIGINAL_ONLY'
              ? copy.original
              : item.requirement_type === 'PHOTOCOPY_ONLY'
                ? copy.photocopy
                : copy.bothDocs
          const reqLabel = item.is_mandatory
            ? copy.mandatory
            : item.is_conditional
              ? copy.conditional
              : copy.optional

          return (
            <label
              key={item.id}
              className="flex items-start gap-3 py-4 border-b border-[var(--qb-border)] cursor-pointer min-h-[52px]"
            >
              <input
                type="checkbox"
                checked={Boolean(checked[item.id])}
                onChange={() => toggle(item.id)}
                className="mt-0.5 w-5 h-5 rounded accent-[#0A5749] dark:accent-[#47C5AD] shrink-0 cursor-pointer"
              />
              <div className="min-w-0">
                <div className="text-[15px] font-medium text-[var(--qb-text)] leading-snug">
                  {item.name}
                </div>
                <div className="text-xs sm:text-[13px] text-[var(--qb-text-muted)] mt-0.5">
                  {formatLabel} · {reqLabel}
                </div>
                {(item.description || item.notes || item.condition_description) && (
                  <p className="text-xs text-[var(--qb-text-secondary)] mt-1 leading-relaxed">
                    {item.description || item.notes || item.condition_description}
                  </p>
                )}
              </div>
            </label>
          )
        })}
      </div>

      {(sourceTitle || verificationDate) && (
        <div className="text-xs text-[var(--qb-text-muted)] flex flex-wrap items-center gap-x-4 gap-y-1 pt-1">
          {sourceTitle && (
            <span>
              {copy.sourceTitle}:{' '}
              {sourceUrl ? (
                <a
                  href={sourceUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-[var(--qb-accent)] hover:underline"
                >
                  <span>{sourceTitle}</span>
                  <ExternalLinkIcon className="w-3 h-3" />
                </a>
              ) : (
                <strong className="font-medium text-[var(--qb-text-secondary)]">
                  {sourceTitle}
                </strong>
              )}
            </span>
          )}
          {verificationDate && (
            <span className="tabular-nums">
              {copy.reviewDate}:{' '}
              {Number.isNaN(new Date(verificationDate).getTime())
                ? verificationDate
                : new Date(verificationDate).toLocaleDateString(
                    language === 'hi' ? 'hi-IN' : language === 'mr' ? 'mr-IN' : 'en-IN',
                    { year: 'numeric', month: 'short', day: 'numeric' }
                  )}
            </span>
          )}
        </div>
      )}

      <p className="text-xs text-[var(--qb-text-muted)] leading-relaxed">
        {disclaimer || copy.checklistDisclaimer}
      </p>
    </div>
  )
}
