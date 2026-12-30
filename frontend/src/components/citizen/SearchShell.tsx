import { useEffect, useRef } from 'react'
import type React from 'react'
import type { DirectoryCitySummary } from '../../types/directory'
import { PinIcon, SearchIcon } from './CitizenIcons'

interface SearchShellProps {
  query: string
  onQueryChange: (value: string) => void
  city: string
  onCityChange: (value: string) => void
  cities: DirectoryCitySummary[]
  onSubmit: (e: React.FormEvent) => void
  searchPlaceholder: string
  allCitiesLabel: string
  cityAriaLabel: string
  submitLabel: string
  inputId?: string
  citySelectId?: string
  elevated?: boolean
  showShortcutHint?: boolean
}

/**
 * Search-first command bar shared across Homepage and Directory Search.
 */
export const SearchShell: React.FC<SearchShellProps> = ({
  query,
  onQueryChange,
  city,
  onCityChange,
  cities,
  onSubmit,
  searchPlaceholder,
  allCitiesLabel,
  cityAriaLabel,
  submitLabel,
  inputId = 'citizen-search-input',
  citySelectId = 'citizen-city-select',
  elevated = true,
  showShortcutHint = false,
}) => {
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!showShortcutHint) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== '/' || e.metaKey || e.ctrlKey || e.altKey) return
      const target = e.target as HTMLElement | null
      const tag = target?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target?.isContentEditable) {
        return
      }
      e.preventDefault()
      inputRef.current?.focus()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [showShortcutHint])

  return (
    <form
      onSubmit={onSubmit}
      role="search"
      className={`flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-1 p-2 sm:p-1.5 rounded-[14px] bg-[var(--qb-surface)] border border-[var(--qb-border-strong)] focus-within:border-[var(--qb-accent)] transition-[border-color,box-shadow] ${
        elevated ? 'qb-float-shadow' : ''
      }`}
    >
      <div className="flex items-center gap-2.5 flex-1 min-w-0 px-2.5 py-1.5">
        <SearchIcon className="w-[18px] h-[18px] text-[var(--qb-text-muted)] shrink-0" />
        <label htmlFor={inputId} className="sr-only">
          {searchPlaceholder}
        </label>
        <input
          ref={inputRef}
          id={inputId}
          type="search"
          value={query}
          onChange={(e) => onQueryChange(e.target.value)}
          placeholder={searchPlaceholder}
          className="w-full min-w-0 bg-transparent text-[15px] text-[var(--qb-text)] placeholder:text-[var(--qb-text-muted)] outline-none"
        />
        {showShortcutHint && !query && (
          <kbd
            aria-hidden="true"
            className="hidden lg:inline-flex items-center justify-center w-5 h-5 rounded-md border border-[var(--qb-border)] bg-[var(--qb-surface-subtle)] font-mono-num text-[11px] font-medium text-[var(--qb-text-muted)] shrink-0"
          >
            /
          </kbd>
        )}
      </div>

      <span aria-hidden="true" className="hidden sm:block w-px h-7 bg-[var(--qb-border)] shrink-0" />

      <div className="flex items-center gap-2 px-2.5 py-1.5 border-t sm:border-t-0 border-[var(--qb-border)] sm:min-w-[170px] sm:max-w-[230px]">
        <PinIcon className="w-4 h-4 text-[var(--qb-text-muted)] shrink-0" />
        <label htmlFor={citySelectId} className="sr-only">
          {cityAriaLabel}
        </label>
        <select
          id={citySelectId}
          value={city}
          onChange={(e) => onCityChange(e.target.value)}
          aria-label={cityAriaLabel}
          className="w-full min-w-0 bg-transparent text-sm text-[var(--qb-text)] outline-none cursor-pointer truncate min-h-[36px]"
        >
          <option value="">{allCitiesLabel}</option>
          {cities.map((c) => (
            <option key={`${c.city_code}-${c.state_code}`} value={c.city_code}>
              {c.city} ({c.facility_count})
            </option>
          ))}
        </select>
      </div>

      <button
        type="submit"
        className="min-h-[44px] px-5 rounded-[10px] bg-[var(--qb-accent)] hover:bg-[var(--qb-accent-hover)] active:scale-[0.985] text-[var(--qb-accent-ink)] text-sm font-semibold cursor-pointer transition-[background-color,transform] whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--qb-ring)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--qb-surface)]"
      >
        {submitLabel}
      </button>
    </form>
  )
}
