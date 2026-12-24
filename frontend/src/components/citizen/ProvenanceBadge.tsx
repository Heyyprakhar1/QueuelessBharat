import type React from 'react'
import { AlertTriangleIcon, CheckCircleIcon, InfoCircleIcon } from './CitizenIcons'

interface ProvenanceBadgeProps {
  verificationStatus: string
  isSimulated: boolean
  labels: {
    verified: string
    unverified: string
    inReview: string
    needsReverification: string
    rejected: string
    simulated: string
  }
}

/**
 * Icon + text + color status indicator (never relies on color alone).
 * Strictly distinguishes directory information verification from simulation data.
 */
export const ProvenanceBadge: React.FC<ProvenanceBadgeProps> = ({
  verificationStatus,
  isSimulated,
  labels,
}) => {
  if (isSimulated) {
    return (
      <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold px-2 py-0.5 rounded-md bg-[var(--qb-warn-bg)] border border-[var(--qb-warn-line)] text-[var(--qb-warn-ink)]">
        <AlertTriangleIcon className="w-3 h-3 shrink-0" />
        <span>{labels.simulated}</span>
      </span>
    )
  }

  if (verificationStatus === 'verified') {
    return (
      <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold px-2 py-0.5 rounded-md bg-[var(--qb-ok-bg)] border border-[var(--qb-ok-line)] text-[var(--qb-ok-ink)]">
        <CheckCircleIcon className="w-3 h-3 shrink-0" />
        <span>{labels.verified}</span>
      </span>
    )
  }

  const labelMap: Record<string, string> = {
    in_review: labels.inReview,
    needs_reverification: labels.needsReverification,
    rejected: labels.rejected,
    unverified: labels.unverified,
  }

  return (
    <span className="inline-flex items-center gap-1.5 text-xs font-medium px-2.5 py-1 rounded-lg bg-[var(--qb-surface-subtle)] border border-[var(--qb-border)] text-[var(--qb-text-secondary)]">
      <InfoCircleIcon />
      <span>{labelMap[verificationStatus] || labels.unverified}</span>
    </span>
  )
}
