import { useCallback, useEffect, useState } from 'react'
import type React from 'react'
import { useLocation, useSearchParams } from 'react-router-dom'
import { ApiError } from '../api/client'
import {
  fetchDirectoryCities,
  fetchDirectoryFacilities,
  isDevSimulationAllowed,
} from '../api/directory'
import {
  ErrorState,
  FacilityResultRow,
  FilterControls,
  HonestEmptyState,
  LoadingSkeleton,
  SearchShell,
} from '../components/citizen'
import { CITIZEN_COPY, useLanguage } from '../i18n'
import type {
  DirectoryCitySummary,
  DirectoryFacilityPublic,
  FacilityOwnership,
  LocationCategory,
  PartnershipStatus,
  VerificationStatus,
} from '../types/directory'

const PAGE_SIZE = 20

export const CitizenDiscoverPage: React.FC = () => {
  const { language } = useLanguage()
  const copy = CITIZEN_COPY[language].search
  const [searchParams, setSearchParams] = useSearchParams()
  const location = useLocation()

  const urlQuery = searchParams.get('q') || ''
  const urlCity = searchParams.get('city') || ''
  const urlCategory = (searchParams.get('category') || '') as LocationCategory | ''
  const urlOwnership = (searchParams.get('ownership') || '') as FacilityOwnership | ''
  const urlVerification = (searchParams.get('verification') || '') as VerificationStatus | ''
  const urlPartnership = (searchParams.get('partnership') || '') as PartnershipStatus | ''
  const urlOffset = Math.max(0, Number.parseInt(searchParams.get('offset') || '0', 10) || 0)
  const devSimAllowed = isDevSimulationAllowed()
  const includeSimulated = devSimAllowed && searchParams.get('sim') === '1'

  const [queryInput, setQueryInput] = useState(urlQuery)
  const [cities, setCities] = useState<DirectoryCitySummary[]>([])
  const [items, setItems] = useState<DirectoryFacilityPublic[]>([])
  const [total, setTotal] = useState(0)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [reloadNonce, setReloadNonce] = useState(0)

  useEffect(() => {
    document.title = `${copy.heading} — QueuelessBharat`
  }, [copy.heading])

  useEffect(() => {
    setQueryInput(urlQuery)
  }, [urlQuery])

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

  useEffect(() => {
    const controller = new AbortController()
    fetchDirectoryCities({ includeSimulated, signal: controller.signal })
      .then((list) => setCities(list))
      .catch(() => setCities([]))
    return () => controller.abort()
  }, [includeSimulated])

  useEffect(() => {
    const controller = new AbortController()
    setLoading(true)
    setError(null)

    fetchDirectoryFacilities(
      {
        q: urlQuery || undefined,
        city: urlCity || undefined,
        category: urlCategory || undefined,
        ownership_type: urlOwnership || undefined,
        verification_status: urlVerification || undefined,
        partnership_status: urlPartnership || undefined,
        include_simulated: includeSimulated || undefined,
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
      .catch((err: unknown) => {
        if (controller.signal.aborted) return
        if (err instanceof ApiError && err.status === 429) {
          setError(copy.rateLimitDesc)
        } else {
          setError(copy.errorDesc)
        }
        setItems([])
        setTotal(0)
        setLoading(false)
      })

    return () => controller.abort()
  }, [
    urlQuery,
    urlCity,
    urlCategory,
    urlOwnership,
    urlVerification,
    urlPartnership,
    urlOffset,
    includeSimulated,
    reloadNonce,
    copy.errorDesc,
    copy.rateLimitDesc,
  ])

  const hasActiveFilters = Boolean(
    urlQuery || urlCity || urlCategory || urlOwnership || urlVerification || urlPartnership
  )

  const clearAll = () => {
    setQueryInput('')
    const next = new URLSearchParams()
    if (includeSimulated) next.set('sim', '1')
    setSearchParams(next)
  }

  const startIdx = total === 0 ? 0 : urlOffset + 1
  const endIdx = Math.min(urlOffset + items.length, total)
  const hasPrev = urlOffset > 0
  const hasNext = urlOffset + PAGE_SIZE < total

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-3xl sm:text-[34px] font-medium text-[var(--qb-text)]">
            {copy.heading}
          </h1>
          <p className="text-sm sm:text-[15px] text-[var(--qb-text-secondary)] mt-1">
            {copy.subtitle}
          </p>
        </div>
        {!loading && !error && (
          <span className="text-xs sm:text-[13px] font-medium text-[var(--qb-text-muted)] tabular-nums">
            {language === 'en'
              ? `${total} ${total === 1 ? 'listing' : 'listings'}`
              : copy.resultsCount.replace('{count}', String(total))}
          </span>
        )}
      </div>

      <SearchShell
        query={queryInput}
        onQueryChange={setQueryInput}
        city={urlCity}
        onCityChange={(val) => updateParams({ city: val || null })}
        cities={cities}
        onSubmit={(e) => {
          e.preventDefault()
          updateParams({ q: queryInput.trim() || null })
        }}
        searchPlaceholder={copy.searchPlaceholder}
        allCitiesLabel={copy.allCities}
        cityAriaLabel={CITIZEN_COPY[language].home.cityLabel}
        submitLabel={copy.searchBtn}
        inputId="discover-search-input"
        citySelectId="discover-city-select"
        elevated={false}
      />

      <FilterControls
        category={urlCategory}
        onCategoryChange={(cat) => updateParams({ category: cat || null })}
        ownership={urlOwnership}
        onOwnershipChange={(own) => updateParams({ ownership: own || null })}
        verification={urlVerification}
        onVerificationChange={(v) => updateParams({ verification: v || null })}
        partnership={urlPartnership}
        onPartnershipChange={(p) => updateParams({ partnership: p || null })}
        hasActiveFilters={hasActiveFilters}
        onClearAll={clearAll}
      />

      {devSimAllowed && (
        <div className="flex items-center justify-end">
          <label className="inline-flex items-center gap-2 text-xs text-[var(--qb-text-muted)] cursor-pointer select-none">
            <input
              type="checkbox"
              checked={includeSimulated}
              onChange={(e) => updateParams({ sim: e.target.checked ? '1' : null })}
              className="rounded accent-[#0A5749] dark:accent-[#47C5AD]"
            />
            <span>{copy.devSimToggle}</span>
          </label>
        </div>
      )}

      <div className="border-t border-[var(--qb-border)]">
        {loading ? (
          <LoadingSkeleton label={copy.loadingTitle} rows={4} />
        ) : error ? (
          <ErrorState
            title={copy.errorTitle}
            description={error}
            retryLabel={copy.retryBtn}
            onRetry={() => setReloadNonce((n) => n + 1)}
          />
        ) : items.length === 0 ? (
          <HonestEmptyState
            title={hasActiveFilters ? copy.emptyFilteredTitle : copy.emptyTitle}
            description={hasActiveFilters ? copy.emptyFilteredDesc : copy.emptyDesc}
            actions={
              hasActiveFilters ? (
                <button
                  type="button"
                  onClick={clearAll}
                  className="min-h-[44px] px-5 rounded-[10px] border border-[var(--qb-border-strong)] bg-[var(--qb-surface)] text-sm font-semibold text-[var(--qb-text)] hover:bg-[var(--qb-surface-subtle)] cursor-pointer"
                >
                  {copy.clearFilters}
                </button>
              ) : undefined
            }
          />
        ) : (
          <div>
            {items.map((facility) => (
              <FacilityResultRow
                key={facility.id}
                facility={facility}
                fromSearch={location.search}
                includeSimulated={includeSimulated}
              />
            ))}
          </div>
        )}
      </div>

      {!loading && !error && total > 0 && (
        <nav
          aria-label="Pagination"
          className="flex items-center justify-between gap-3 pt-2 text-xs sm:text-[13px] text-[var(--qb-text-muted)]"
        >
          <span className="tabular-nums">
            {copy.showingRange
              .replace('{start}', String(startIdx))
              .replace('{end}', String(endIdx))
              .replace('{total}', String(total))}
          </span>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={!hasPrev}
              onClick={() =>
                updateParams({ offset: hasPrev ? String(Math.max(0, urlOffset - PAGE_SIZE)) : null })
              }
              className="min-h-[40px] px-4 rounded-lg border border-[var(--qb-border-strong)] bg-[var(--qb-surface)] text-[var(--qb-text)] font-medium disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer hover:bg-[var(--qb-surface-subtle)] active:scale-[0.985] transition-[background-color,transform] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--qb-ring)]"
            >
              {copy.previous}
            </button>
            <button
              type="button"
              disabled={!hasNext}
              onClick={() => updateParams({ offset: String(urlOffset + PAGE_SIZE) })}
              className="min-h-[40px] px-4 rounded-lg border border-[var(--qb-border-strong)] bg-[var(--qb-surface)] text-[var(--qb-text)] font-medium disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer hover:bg-[var(--qb-surface-subtle)] active:scale-[0.985] transition-[background-color,transform] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--qb-ring)]"
            >
              {copy.next}
            </button>
          </div>
        </nav>
      )}
    </div>
  )
}
