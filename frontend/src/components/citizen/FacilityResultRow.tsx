import type React from 'react'
import { Link } from 'react-router-dom'
import { CITIZEN_COPY, useLanguage } from '../../i18n'
import type { DirectoryFacilityPublic } from '../../types/directory'
import { AlertTriangleIcon, CheckCircleIcon } from './CitizenIcons'
import { ProvenanceBadge } from './ProvenanceBadge'

interface FacilityResultRowProps {
  facility: DirectoryFacilityPublic
  fromSearch?: string
  includeSimulated?: boolean
}

const CAT_DOT: Record<string, string> = {
  hospital: '#2A7A68',
  diagnostic_centre: '#2A7A68',
  rto: '#B35C36',
  government_office: '#2E547A',
  public_service_centre: '#2E547A',
  municipal_service_centre: '#6E5A3E',
  bank: '#4D5982',
  university: '#7B4A68',
  college: '#7B4A68',
}

/**
 * Open-canvas 3-column facility row (zero nested box soup).
 * Highlights: Name, Category, Ownership, Address, Services, Verification, Queue availability.
 */
export const FacilityResultRow: React.FC<FacilityResultRowProps> = ({
  facility,
  fromSearch,
  includeSimulated = false,
}) => {
  const { language } = useLanguage()
  const copy = CITIZEN_COPY[language].search
  const catLabel = CITIZEN_COPY[language].categories[facility.category] || facility.category
  const ownerLabel =
    CITIZEN_COPY[language].ownership[facility.ownership_type] || facility.ownership_type
  const dot = CAT_DOT[facility.category] || '#525B63'
  const detailPath = `/facilities/${encodeURIComponent(facility.slug)}${includeSimulated ? '?sim=1' : ''}`

  return (
    <Link
      to={detailPath}
      state={fromSearch !== undefined ? { fromSearch } : undefined}
      className="group grid grid-cols-1 md:grid-cols-[1.8fr_1fr_0.95fr] gap-3 md:gap-6 items-start md:items-center px-2 sm:px-3 py-5 border-b border-[var(--qb-border)] hover:bg-[var(--qb-surface)]/80 rounded-lg transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--qb-ring)]"
    >
      {/* Column 1: Identity & Address */}
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--qb-text-secondary)]">
          <span
            aria-hidden="true"
            className="w-2 h-2 rounded-full shrink-0"
            style={{ backgroundColor: dot }}
          />
          <span>{catLabel}</span>
          <span aria-hidden="true">·</span>
          <span>{ownerLabel}</span>
        </div>
        <h2 className="font-display text-lg sm:text-[19px] font-medium text-[var(--qb-text)] mt-1 leading-snug">
          {facility.name}
        </h2>
        <p className="text-sm text-[var(--qb-text-muted)] mt-0.5 leading-snug">
          {facility.address}, {facility.city}
        </p>
      </div>

      {/* Column 2: Information Verification (strictly separate from partnership) */}
      <div className="flex flex-col items-start gap-1">
        <ProvenanceBadge
          verificationStatus={facility.verification_status}
          isSimulated={facility.is_simulated}
          labels={{
            verified: copy.verifiedSource,
            unverified: copy.unverified,
            inReview: copy.inReview,
            needsReverification: copy.needsReverification,
            rejected: copy.rejected,
            simulated: copy.simulatedLabel,
          }}
        />
        <span className="text-xs text-[var(--qb-text-muted)]">
          {facility.partnership_status === 'active_partner' && !facility.is_simulated
            ? copy.partnerActive
            : copy.notPartnered}
        </span>
      </div>

      {/* Column 3: Queue Availability & Action */}
      <div className="flex flex-col items-start md:items-end gap-1">
        <span
          className={`inline-flex items-center gap-1.5 text-xs sm:text-[13px] font-medium ${
            facility.live_queue_enabled
              ? 'text-[var(--qb-ok-ink)]'
              : 'text-[var(--qb-text-secondary)]'
          }`}
        >
          {facility.live_queue_enabled ? (
            <CheckCircleIcon className="w-3.5 h-3.5" />
          ) : (
            <AlertTriangleIcon className="w-3.5 h-3.5 text-[var(--qb-warn-ink)]" />
          )}
          <span>
            {facility.live_queue_enabled ? copy.liveQueueOpen : copy.liveQueueUnavailable}
          </span>
        </span>
        <span className="text-xs text-[var(--qb-text-muted)] tabular-nums">
          {copy.listedServices.replace('{count}', String(facility.services_count))}
        </span>
        <span className="inline-flex items-center gap-1 text-sm font-semibold text-[var(--qb-accent)] mt-0.5">
          <span>{copy.checkDetails}</span>
          <span
            aria-hidden="true"
            className="transition-transform group-hover:translate-x-0.5"
          >
            &rarr;
          </span>
        </span>
      </div>
    </Link>
  )
}
