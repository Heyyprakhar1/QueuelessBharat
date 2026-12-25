import type React from 'react'
import { CITIZEN_COPY, useLanguage } from '../../i18n'

export type QueuePassStatus =
  | 'WAITING'
  | 'CALLED'
  | 'IN_SERVICE'
  | 'COMPLETED'
  | 'CANCELLED'
  | 'NO_SHOW'
  | 'SAMPLE'

interface QueuePassCardProps {
  tokenNumber: string
  facilityName: string
  serviceName: string
  status: QueuePassStatus
  peopleAhead?: number | null
  countersOpen?: number | null
  estimatedWaitText?: string | null
  lastUpdatedText?: string | null
  isSample?: boolean
}

/**
 * Refined Wayfinder's signature matte obsidian digital queue pass
 * with true transparent punched side notches and horizontal Route Line.
 * Strictly maps to existing backend QueueSessionStatus lifecycle states:
 * WAITING | IN_SERVICE | COMPLETED | CANCELLED (plus explicit isSample preview).
 */
export const QueuePassCard: React.FC<QueuePassCardProps> = ({
  tokenNumber,
  facilityName,
  serviceName,
  status,
  peopleAhead,
  countersOpen,
  estimatedWaitText,
  lastUpdatedText,
  isSample: _isSample = false,
}) => {
  const { language } = useLanguage()
  const copy = CITIZEN_COPY[language].pass

  const statusMeta = {
    SAMPLE: {
      label: copy.sampleOnly,
      color: 'var(--qb-pass-amber)',
      ring: 'rgba(229, 186, 103, 0.22)',
      fill: '36%',
      activeIdx: 1,
    },
    WAITING: {
      label: copy.waiting,
      color: 'var(--qb-pass-amber)',
      ring: 'rgba(229, 186, 103, 0.22)',
      fill: '36%',
      activeIdx: 1,
    },
    CALLED: {
      label: copy.called,
      color: 'var(--qb-pass-amber)',
      ring: 'rgba(229, 186, 103, 0.35)',
      fill: '56%',
      activeIdx: 2,
    },
    IN_SERVICE: {
      label: copy.inService,
      color: 'var(--qb-pass-accent)',
      ring: 'rgba(71, 197, 173, 0.22)',
      fill: '68%',
      activeIdx: 2,
    },
    COMPLETED: {
      label: copy.completed,
      color: 'var(--qb-pass-accent)',
      ring: 'rgba(71, 197, 173, 0.22)',
      fill: '100%',
      activeIdx: 3,
    },
    CANCELLED: {
      label: copy.cancelled,
      color: '#F7A8A0',
      ring: 'rgba(247, 168, 160, 0.22)',
      fill: '10%',
      activeIdx: 0,
    },
    NO_SHOW: {
      label: copy.noShow,
      color: '#F7A8A0',
      ring: 'rgba(247, 168, 160, 0.22)',
      fill: '56%',
      activeIdx: 2,
    },
  }[status]

  return (
    <div
      className="qb-pass"
      role="region"
      aria-label={`${copy.tokenLabel} ${tokenNumber} — ${statusMeta.label}`}
    >
      <div className="qb-pass-top px-6 pt-5 pb-5">
        <div className="flex items-center justify-between gap-2 text-[11px] font-medium mb-4">
          <span className="inline-flex items-center gap-1.5" style={{ color: statusMeta.color }}>
            <span
              aria-hidden="true"
              className="w-1.5 h-1.5 rounded-full shrink-0"
              style={{ backgroundColor: statusMeta.color }}
            />
            <span>{statusMeta.label}</span>
          </span>
          {lastUpdatedText && (
            <span className="text-[var(--qb-pass-muted)] text-[11px] truncate">
              {lastUpdatedText}
            </span>
          )}
        </div>

        <div className="flex items-end justify-between gap-4">
          <div className="min-w-0">
            <div className="font-display text-lg font-medium text-[var(--qb-pass-ink)] leading-tight truncate">
              {facilityName}
            </div>
            <div className="text-xs text-[var(--qb-pass-muted)] mt-1 truncate">{serviceName}</div>
          </div>
          <div className="shrink-0 text-right">
            <div className="text-[10px] text-[var(--qb-pass-muted)] mb-1">{copy.tokenLabel}</div>
            <div className="font-mono-num text-[34px] sm:text-[40px] font-medium leading-[0.95] tracking-[-0.045em] text-[var(--qb-pass-ink)] whitespace-nowrap">
              {tokenNumber}
            </div>
          </div>
        </div>

        {/* Transit Route Line progress */}
        <div className="mt-5" aria-hidden="true">
          <div className="grid grid-cols-4 relative items-center mb-2">
            <div className="absolute left-1.5 right-1.5 top-1/2 -translate-y-1/2 h-0.5 rounded-full bg-white/15">
              <div
                className="h-full rounded-full transition-[width] duration-300"
                style={{ width: statusMeta.fill, backgroundColor: statusMeta.color }}
              />
            </div>
            {[0, 1, 2, 3].map((idx) => {
              const done = idx < statusMeta.activeIdx
              const curr = idx === statusMeta.activeIdx
              const align = idx === 0 ? 'justify-self-start' : idx === 3 ? 'justify-self-end' : 'justify-self-center'
              return (
                <span
                  key={idx}
                  className={`relative z-10 w-2.5 h-2.5 rounded-full border-2 ${align}`}
                  style={{
                    backgroundColor: done ? statusMeta.color : 'var(--qb-pass-bg)',
                    borderColor: done || curr ? statusMeta.color : 'rgba(244,243,238,0.32)',
                    boxShadow: curr ? `0 0 0 4px ${statusMeta.ring}` : undefined,
                  }}
                />
              )
            })}
          </div>
          <div className="grid grid-cols-4 text-[10px] text-[var(--qb-pass-muted)]">
            {copy.steps.map((lbl, idx) => (
              <span
                key={lbl}
                className={`${idx === statusMeta.activeIdx ? 'text-[var(--qb-pass-ink)] font-semibold' : ''} ${
                  idx === 3 ? 'text-right' : idx === 0 ? 'text-left' : 'text-center'
                }`}
              >
                {lbl}
              </span>
            ))}
          </div>
        </div>
      </div>

      <div className="qb-pass-perf" aria-hidden="true" />

      <div className="qb-pass-stub px-6 pt-3.5 pb-5 grid grid-cols-3 gap-3">
        <div>
          <div className="text-[11px] text-[var(--qb-pass-muted)]">{copy.ahead}</div>
          <div className="font-mono-num text-base sm:text-lg font-medium text-[var(--qb-pass-ink)] mt-0.5">
            {peopleAhead === null || peopleAhead === undefined ? '—' : peopleAhead}
          </div>
        </div>
        <div>
          <div className="text-[11px] text-[var(--qb-pass-muted)]">{copy.countersOpen}</div>
          <div className="font-mono-num text-base sm:text-lg font-medium text-[var(--qb-pass-ink)] mt-0.5">
            {countersOpen === null || countersOpen === undefined ? '—' : countersOpen}
          </div>
        </div>
        <div>
          <div className="text-[11px] text-[var(--qb-pass-muted)]">{copy.estWait}</div>
          <div
            className="font-mono-num text-sm sm:text-base font-medium mt-1 leading-tight"
            style={{
              color:
                status === 'CANCELLED' || status === 'NO_SHOW'
                  ? '#F7A8A0'
                  : 'var(--qb-pass-accent)',
            }}
          >
            {estimatedWaitText || '—'}
          </div>
        </div>
      </div>
    </div>
  )
}
