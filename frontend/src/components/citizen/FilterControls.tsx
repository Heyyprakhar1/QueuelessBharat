import type React from 'react'
import { CITIZEN_COPY, useLanguage } from '../../i18n'
import type {
  FacilityOwnership,
  LocationCategory,
  PartnershipStatus,
  VerificationStatus,
} from '../../types/directory'

interface FilterControlsProps {
  category: LocationCategory | ''
  onCategoryChange: (cat: LocationCategory | '') => void
  ownership: FacilityOwnership | ''
  onOwnershipChange: (own: FacilityOwnership | '') => void
  verification: VerificationStatus | ''
  onVerificationChange: (v: VerificationStatus | '') => void
  partnership: PartnershipStatus | ''
  onPartnershipChange: (p: PartnershipStatus | '') => void
  hasActiveFilters: boolean
  onClearAll: () => void
}

const MAIN_CATS: Array<{ key: LocationCategory; dot: string }> = [
  { key: 'hospital', dot: '#2A7A68' },
  { key: 'rto', dot: '#B35C36' },
  { key: 'government_office', dot: '#2E547A' },
  { key: 'municipal_service_centre', dot: '#6E5A3E' },
  { key: 'bank', dot: '#4D5982' },
  { key: 'university', dot: '#7B4A68' },
]

export const FilterControls: React.FC<FilterControlsProps> = ({
  category,
  onCategoryChange,
  ownership,
  onOwnershipChange,
  verification,
  onVerificationChange,
  partnership,
  onPartnershipChange,
  hasActiveFilters,
  onClearAll,
}) => {
  const { language } = useLanguage()
  const copy = CITIZEN_COPY[language].search
  const cats = CITIZEN_COPY[language].categories

  const chipCls = (active: boolean) =>
    `min-h-[38px] px-3 py-1.5 text-xs sm:text-[13px] font-medium rounded-lg border transition-colors cursor-pointer whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--qb-ring)] ${
      active
        ? 'bg-[var(--qb-btn-dark-bg)] text-[var(--qb-btn-dark-ink)] border-transparent'
        : 'bg-[var(--qb-surface)] text-[var(--qb-text-secondary)] border-[var(--qb-border-strong)] hover:text-[var(--qb-text)] hover:bg-[var(--qb-surface-subtle)]'
    }`

  return (
    <div className="space-y-3">
      {/* Category underline strip */}
      <div
        role="group"
        aria-label={copy.allCategories}
        className="flex items-center gap-4 sm:gap-5 border-b border-[var(--qb-border)] overflow-x-auto no-scrollbar"
      >
        <button
          type="button"
          onClick={() => onCategoryChange('')}
          aria-pressed={category === ''}
          className={`pb-3 pt-2 text-sm font-medium border-b-2 -mb-px whitespace-nowrap cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--qb-ring)] rounded-t ${
            category === ''
              ? 'text-[var(--qb-text)] border-[var(--qb-accent)] font-semibold'
              : 'text-[var(--qb-text-muted)] border-transparent hover:text-[var(--qb-text)]'
          }`}
        >
          {copy.allCategories}
        </button>
        {MAIN_CATS.map((m) => (
          <button
            key={m.key}
            type="button"
            onClick={() => onCategoryChange(m.key)}
            aria-pressed={category === m.key}
            className={`inline-flex items-center gap-2 pb-3 pt-2 text-sm font-medium border-b-2 -mb-px whitespace-nowrap cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--qb-ring)] rounded-t ${
              category === m.key
                ? 'text-[var(--qb-text)] border-[var(--qb-accent)] font-semibold'
                : 'text-[var(--qb-text-muted)] border-transparent hover:text-[var(--qb-text)]'
            }`}
          >
            <span
              aria-hidden="true"
              className="w-1.5 h-1.5 rounded-full shrink-0"
              style={{ backgroundColor: m.dot }}
            />
            <span>{cats[m.key]}</span>
          </button>
        ))}
      </div>

      {/* Ownership, Verification, Partnership chips */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-medium text-[var(--qb-text-muted)] mr-0.5">
            {copy.ownershipLabel}:
          </span>
          {(
            [
              ['', copy.filterAll],
              ['government', copy.gov],
              ['private', copy.private],
              ['ppp', copy.ppp],
              ['unknown', copy.unknown],
            ] as Array<[FacilityOwnership | '', string]>
          ).map(([val, lbl]) => (
            <button
              key={val || 'all'}
              type="button"
              aria-pressed={ownership === val}
              onClick={() => onOwnershipChange(val)}
              className={chipCls(ownership === val)}
            >
              {lbl}
            </button>
          ))}

          <span className="hidden sm:inline-block w-px h-5 bg-[var(--qb-border)] mx-1" aria-hidden="true" />

          <button
            type="button"
            aria-pressed={verification === 'verified'}
            onClick={() =>
              onVerificationChange(verification === 'verified' ? '' : 'verified')
            }
            className={chipCls(verification === 'verified')}
          >
            {copy.verifiedOnly}
          </button>
          <button
            type="button"
            aria-pressed={partnership === 'active_partner'}
            onClick={() =>
              onPartnershipChange(partnership === 'active_partner' ? '' : 'active_partner')
            }
            className={chipCls(partnership === 'active_partner')}
          >
            {copy.activePartnersOnly}
          </button>
        </div>

        {hasActiveFilters && (
          <button
            type="button"
            onClick={onClearAll}
            className="text-xs font-semibold text-[var(--qb-accent)] hover:underline underline-offset-2 cursor-pointer px-1 py-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--qb-ring)] rounded"
          >
            {copy.clearFilters}
          </button>
        )}
      </div>
    </div>
  )
}
