import type React from 'react'
import { CITIZEN_COPY, useLanguage } from '../../i18n'
import type { DirectoryFacilityPublic } from '../../types/directory'
import { ExternalLinkIcon, PinIcon } from './CitizenIcons'

interface FacilityInformationProps {
  facility: DirectoryFacilityPublic
}

function formatDate(iso: string | null, language: string): string | null {
  if (!iso) return null
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return null
  return date.toLocaleDateString(
    language === 'hi' ? 'hi-IN' : language === 'mr' ? 'mr-IN' : 'en-IN',
    { year: 'numeric', month: 'short', day: 'numeric' }
  )
}

/**
 * Displays verified facility metadata strictly from API responses.
 * Never fabricates missing contact details, websites, coordinates, or sources.
 */
export const FacilityInformation: React.FC<FacilityInformationProps> = ({ facility }) => {
  const { language } = useLanguage()
  const copy = CITIZEN_COPY[language].facility
  const ownerLabel =
    CITIZEN_COPY[language].ownership[facility.ownership_type] || facility.ownership_type
  const searchCopy = CITIZEN_COPY[language].search
  const reviewedDate = formatDate(facility.last_verified_at, language)

  const infoStatusText =
    facility.verification_status === 'verified'
      ? searchCopy.verifiedSource
      : facility.verification_status === 'in_review'
        ? searchCopy.inReview
        : facility.verification_status === 'needs_reverification'
          ? searchCopy.needsReverification
          : facility.verification_status === 'rejected'
            ? searchCopy.rejected
            : searchCopy.unverified

  const directionsUrl =
    facility.latitude !== null && facility.longitude !== null
      ? `https://www.openstreetmap.org/?mlat=${encodeURIComponent(String(facility.latitude))}&mlon=${encodeURIComponent(String(facility.longitude))}#map=16/${encodeURIComponent(String(facility.latitude))}/${encodeURIComponent(String(facility.longitude))}`
      : null

  return (
    <div className="space-y-5">
      {/* 4-column hairline metadata strip */}
      <dl className="grid grid-cols-2 sm:grid-cols-4 gap-4 py-5 border-y border-[var(--qb-border)]">
        <div>
          <dt className="text-xs text-[var(--qb-text-muted)]">{copy.ownership}</dt>
          <dd className="text-sm font-medium text-[var(--qb-text)] mt-1">{ownerLabel}</dd>
        </div>
        <div>
          <dt className="text-xs text-[var(--qb-text-muted)]">{copy.infoStatus}</dt>
          <dd className="text-sm font-medium text-[var(--qb-accent)] mt-1">{infoStatusText}</dd>
        </div>
        <div>
          <dt className="text-xs text-[var(--qb-text-muted)]">{copy.onlineQueues}</dt>
          <dd
            className={`text-sm font-medium mt-1 ${
              facility.live_queue_enabled
                ? 'text-[var(--qb-ok-ink)]'
                : 'text-[var(--qb-warn-ink)]'
            }`}
          >
            {facility.live_queue_enabled
              ? searchCopy.liveQueueOpen
              : searchCopy.notPartnered}
          </dd>
        </div>
        <div>
          <dt className="text-xs text-[var(--qb-text-muted)]">{copy.lastReviewed}</dt>
          <dd className="text-sm font-medium text-[var(--qb-text)] mt-1 tabular-nums">
            {reviewedDate || copy.notPublished}
          </dd>
        </div>
      </dl>

      {/* Optional source, website, contact, directions (honest gaps when missing) */}
      <dl className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
        <div>
          <dt className="text-xs text-[var(--qb-text-muted)]">{copy.infoSource}</dt>
          <dd className="mt-1 font-medium text-[var(--qb-text)]">
            {facility.source_title ? (
              facility.source_url ? (
                <a
                  href={facility.source_url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 text-[var(--qb-accent)] hover:underline underline-offset-2"
                >
                  <span>{facility.source_title}</span>
                  <ExternalLinkIcon />
                </a>
              ) : (
                facility.source_title
              )
            ) : (
              <span className="font-normal text-[var(--qb-text-muted)]">{copy.notProvided}</span>
            )}
          </dd>
        </div>

        <div>
          <dt className="text-xs text-[var(--qb-text-muted)]">{copy.contact}</dt>
          <dd className="mt-1 text-[var(--qb-text)]">
            {facility.contact_phone || facility.contact_email ? (
              <div className="space-y-0.5">
                {facility.contact_phone && (
                  <div>
                    <a
                      href={`tel:${facility.contact_phone}`}
                      className="text-[var(--qb-accent)] hover:underline"
                    >
                      {facility.contact_phone}
                    </a>
                  </div>
                )}
                {facility.contact_email && (
                  <div>
                    <a
                      href={`mailto:${facility.contact_email}`}
                      className="text-[var(--qb-accent)] hover:underline break-all"
                    >
                      {facility.contact_email}
                    </a>
                  </div>
                )}
              </div>
            ) : (
              <span className="text-[var(--qb-text-muted)]">{copy.notProvided}</span>
            )}
          </dd>
        </div>

        <div>
          <dt className="text-xs text-[var(--qb-text-muted)]">{copy.website}</dt>
          <dd className="mt-1">
            {facility.website_url ? (
              <a
                href={facility.website_url}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 text-[var(--qb-accent)] font-medium hover:underline underline-offset-2"
              >
                <span className="truncate max-w-[260px]">{facility.website_url}</span>
                <ExternalLinkIcon />
              </a>
            ) : (
              <span className="text-[var(--qb-text-muted)]">{copy.notProvided}</span>
            )}
          </dd>
        </div>

        {directionsUrl && (
          <div>
            <dt className="text-xs text-[var(--qb-text-muted)]">{copy.directions}</dt>
            <dd className="mt-1">
              <a
                href={directionsUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 text-[var(--qb-accent)] font-medium hover:underline underline-offset-2"
              >
                <PinIcon className="w-3.5 h-3.5" />
                <span>{copy.directions}</span>
                <ExternalLinkIcon />
              </a>
            </dd>
          </div>
        )}
      </dl>
    </div>
  )
}
