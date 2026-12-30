import { useEffect, useState } from 'react'
import type React from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { fetchDirectoryCities, isDevSimulationAllowed } from '../api/directory'
import heroDarkMobile from '../assets/hero-civic-dark-mobile.webp'
import heroDarkDesktop from '../assets/hero-civic-dark.webp'
import heroLightMobile from '../assets/hero-civic-light-mobile.webp'
import heroLightDesktop from '../assets/hero-civic-light.webp'
import { CategoryCard, QueuePassCard, SearchShell } from '../components/citizen'
import {
  BankIcon,
  GovtIcon,
  HospitalIcon,
  MunicipalIcon,
  TransportIcon,
  UniversityIcon,
} from '../components/citizen/CitizenIcons'
import { useAppState } from '../context/AppStateContext'
import { useTheme } from '../context/ThemeContext'
import { CITIZEN_COPY, useLanguage } from '../i18n'
import type { DirectoryCitySummary, LocationCategory } from '../types/directory'

const CATEGORY_LIST: Array<{ key: LocationCategory; dot: string; icon: React.ReactNode }> = [
  { key: 'hospital', dot: '#2A7A68', icon: <HospitalIcon /> },
  { key: 'rto', dot: '#B35C36', icon: <TransportIcon /> },
  { key: 'government_office', dot: '#2E547A', icon: <GovtIcon /> },
  { key: 'municipal_service_centre', dot: '#6E5A3E', icon: <MunicipalIcon /> },
  { key: 'bank', dot: '#4D5982', icon: <BankIcon /> },
  { key: 'university', dot: '#7B4A68', icon: <UniversityIcon /> },
]

export const CitizenHomePage: React.FC = () => {
  const { language } = useLanguage()
  const { theme } = useTheme()
  const copy = CITIZEN_COPY[language].home
  const { userStatus, currentUser } = useAppState()
  const navigate = useNavigate()

  const [query, setQuery] = useState('')
  const [city, setCity] = useState('')
  const [cities, setCities] = useState<DirectoryCitySummary[]>([])

  useEffect(() => {
    document.title = `QueuelessBharat — ${copy.eyebrow}`
  }, [copy.eyebrow])

  useEffect(() => {
    const controller = new AbortController()
    fetchDirectoryCities({ signal: controller.signal })
      .then((list) => setCities(list))
      .catch(() => setCities([]))
    return () => controller.abort()
  }, [])

  const handleSearch = (e: React.FormEvent) => {
    e.preventDefault()
    const params = new URLSearchParams()
    if (query.trim()) params.set('q', query.trim())
    if (city) params.set('city', city)
    const qs = params.toString()
    navigate(`/discover${qs ? `?${qs}` : ''}`)
  }

  const activeSession =
    currentUser &&
    userStatus &&
    (userStatus.session.status === 'WAITING' || userStatus.session.status === 'IN_SERVICE')
      ? userStatus
      : null

  const heroDesktopSrc = theme === 'dark' ? heroDarkDesktop : heroLightDesktop
  const heroMobileSrc = theme === 'dark' ? heroDarkMobile : heroLightMobile

  const devSimEnabled = isDevSimulationAllowed()

  return (
    <div>
      {/* Calm availability strip */}
      <div className="bg-[var(--qb-surface-subtle)] border-b border-[var(--qb-border)]">
        <div className="max-w-[1280px] mx-auto px-4 sm:px-6 lg:px-8 py-1.5 sm:py-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-xs text-[var(--qb-text-secondary)]">
          <span className="inline-flex items-center gap-2 min-w-0">
            <span aria-hidden="true" className="w-1.5 h-1.5 rounded-full bg-[#B87B18] dark:bg-[#F4D48C] shrink-0" />
            <span className="leading-snug">{copy.availabilityNote}</span>
          </span>
          {devSimEnabled && (
            <Link
              to="/simulation"
              className="inline-flex items-center min-h-[32px] px-1.5 -mr-1.5 rounded-md font-semibold text-[var(--qb-accent)] hover:underline underline-offset-2 whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--qb-ring)]"
            >
              {copy.simLink} &rarr;
            </Link>
          )}
        </div>
      </div>

      {/* Hybrid Architectural Hero (Civic Path warm pavilion + Wayfinder typography & search) */}
      <section className="relative overflow-hidden border-b border-[var(--qb-border)] lg:min-h-[452px] lg:flex lg:items-center">
        <picture aria-hidden="true" className="pointer-events-none select-none absolute inset-0 z-0">
          <source media="(max-width: 767px)" srcSet={heroMobileSrc} />
          <img
            src={heroDesktopSrc}
            alt=""
            width={1440}
            height={810}
            loading="eager"
            decoding="async"
            className="w-full h-full object-cover object-right"
          />
        </picture>
        <div aria-hidden="true" className="qb-hero-veil absolute inset-0 z-[1]" />

        <div className="relative z-[2] max-w-[1280px] w-full mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-10 lg:py-11 grid grid-cols-1 lg:grid-cols-[1.24fr_0.76fr] gap-8 lg:gap-12 items-center">
          <div>
            <div className="inline-flex items-center gap-2 text-xs sm:text-[13px] font-medium text-[var(--qb-text-secondary)] mb-3">
              <span aria-hidden="true" className="w-5 h-[1.5px] bg-[var(--qb-accent)] inline-block" />
              <span>{copy.eyebrow}</span>
            </div>

            <h1 className="font-display text-[30px] sm:text-[42px] lg:text-[48px] font-semibold leading-[1.1] lg:leading-[1.06] lg:tracking-[-0.03em] text-[var(--qb-text)] max-w-[17ch]">
              {copy.title}
            </h1>

            <p className="text-[15px] sm:text-base leading-relaxed text-[var(--qb-text-secondary)] mt-3.5 mb-5 max-w-[50ch]">
              {copy.subtitle}
            </p>

            <div className="max-w-[660px]">
              <SearchShell
                query={query}
                onQueryChange={setQuery}
                city={city}
                onCityChange={setCity}
                cities={cities}
                onSubmit={handleSearch}
                searchPlaceholder={copy.searchPlaceholder}
                allCitiesLabel={copy.allCities}
                cityAriaLabel={copy.cityLabel}
                submitLabel={copy.searchCta}
                inputId="home-search-input"
                citySelectId="home-city-select"
                showShortcutHint
              />
            </div>
          </div>

          {/* Desktop right slot: real active token if authenticated, else explicitly labeled sample preview */}
          <div className="hidden lg:block">
            {activeSession ? (
              <div>
                <QueuePassCard
                  tokenNumber={
                    activeSession.position
                      ? `Q-${activeSession.position}`
                      : `#${activeSession.session.id.slice(0, 6).toUpperCase()}`
                  }
                  facilityName={activeSession.service.name}
                  serviceName={copy.activeTokenHeading}
                  status={
                    activeSession.session.status === 'IN_SERVICE' ? 'IN_SERVICE' : 'WAITING'
                  }
                  peopleAhead={activeSession.people_ahead}
                  countersOpen={activeSession.queue_state.active_counters}
                  estimatedWaitText={
                    activeSession.estimated_wait.is_available &&
                    activeSession.estimated_wait.lower_minutes != null &&
                    activeSession.estimated_wait.upper_minutes != null
                      ? `${activeSession.estimated_wait.lower_minutes}–${activeSession.estimated_wait.upper_minutes} min`
                      : null
                  }
                />
                <div className="mt-3 text-right">
                  <Link
                    to="/tokens"
                    className="inline-flex items-center px-3.5 py-2 rounded-lg bg-[var(--qb-surface)]/92 border border-[var(--qb-border)] text-xs font-semibold text-[var(--qb-accent)] hover:underline"
                  >
                    {copy.openTokenBtn} &rarr;
                  </Link>
                </div>
              </div>
            ) : (
              <div>
                <QueuePassCard
                  tokenNumber="A-04"
                  facilityName={copy.demoPassDesk}
                  serviceName={copy.demoPassService}
                  status="SAMPLE"
                  peopleAhead={null}
                  countersOpen={null}
                  estimatedWaitText="—"
                  isSample
                />
                <p className="mt-2.5 text-xs leading-snug text-[var(--qb-text)] bg-[var(--qb-surface)]/92 backdrop-blur-sm border border-[var(--qb-border)] rounded-xl px-3.5 py-2.5">
                  {copy.demoPassCaption}
                </p>
              </div>
            )}
          </div>
        </div>
      </section>

      {/* Primary Discovery Content: Categories → (Active Token on mobile) → Guide → Pillars */}
      <div className="max-w-[1280px] mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-10 space-y-10">
        <section aria-labelledby="categories-heading" className="sm:pb-6 sm:border-b sm:border-[var(--qb-border)]">
          <div className="flex items-baseline justify-between gap-3 mb-4">
            <h2
              id="categories-heading"
              className="font-display text-xl font-semibold text-[var(--qb-text)]"
            >
              {copy.categoriesHeading}
            </h2>
            <Link
              to="/discover"
              className="inline-flex items-center min-h-[44px] px-2.5 -mr-2.5 rounded-lg text-sm font-semibold text-[var(--qb-accent)] hover:underline underline-offset-2 whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--qb-ring)]"
            >
              {copy.viewAll} &rarr;
            </Link>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 sm:gap-3">
            {CATEGORY_LIST.map((cat) => {
              const label = copy.categoryItems[cat.key as keyof typeof copy.categoryItems]
              return (
                <CategoryCard
                  key={cat.key}
                  to={`/discover?category=${encodeURIComponent(cat.key)}`}
                  icon={cat.icon}
                  dotColor={cat.dot}
                  title={label.title}
                  subtitle={label.sub}
                />
              )
            })}
          </div>
        </section>

        {/* Mobile ONLY: Show REAL active token BELOW primary search & categories (never fictional pass first!) */}
        {activeSession && (
          <section className="lg:hidden space-y-3" aria-label={copy.activeTokenHeading}>
            <div className="flex items-center justify-between">
              <h2 className="font-display text-lg font-medium text-[var(--qb-text)]">
                {copy.activeTokenHeading}
              </h2>
              <Link
                to="/tokens"
                className="inline-flex items-center min-h-[44px] px-2.5 -mr-2.5 rounded-lg text-xs font-semibold text-[var(--qb-accent)] hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--qb-ring)]"
              >
                {copy.openTokenBtn} &rarr;
              </Link>
            </div>
            <QueuePassCard
              tokenNumber={
                activeSession.position
                  ? `Q-${activeSession.position}`
                  : `#${activeSession.session.id.slice(0, 6).toUpperCase()}`
              }
              facilityName={activeSession.service.name}
              serviceName={copy.activeTokenHeading}
              status={activeSession.session.status === 'IN_SERVICE' ? 'IN_SERVICE' : 'WAITING'}
              peopleAhead={activeSession.people_ahead}
              countersOpen={activeSession.queue_state.active_counters}
              estimatedWaitText={
                activeSession.estimated_wait.is_available &&
                activeSession.estimated_wait.lower_minutes != null &&
                activeSession.estimated_wait.upper_minutes != null
                  ? `${activeSession.estimated_wait.lower_minutes}–${activeSession.estimated_wait.upper_minutes} min`
                  : null
              }
            />
          </section>
        )}

        {/* 3-Step Citizen Guide Strip */}
        <section
          aria-label={copy.howHeading}
          className="rounded-2xl bg-[var(--qb-surface-subtle)] p-5 sm:p-7 grid grid-cols-1 md:grid-cols-3 gap-5 sm:gap-7"
        >
          {copy.steps.map(([num, title, desc]) => (
            <div key={num}>
              <div className="font-mono-num text-xs font-semibold text-[var(--qb-accent)] mb-1.5">
                {num}
              </div>
              <h3 className="text-[15px] font-semibold text-[var(--qb-text)]">{title}</h3>
              <p className="text-sm text-[var(--qb-text-secondary)] mt-1 leading-relaxed">
                {desc}
              </p>
            </div>
          ))}
        </section>

        {/* Quiet 3-column Trust Pillars (hairline top rule, zero boxes) */}
        <section className="grid grid-cols-1 md:grid-cols-3 gap-6 sm:gap-8 pt-7 border-t border-[var(--qb-border)]">
          {copy.pillars.map(([title, desc]) => (
            <div key={title}>
              <h3 className="text-[15px] font-semibold text-[var(--qb-text)]">{title}</h3>
              <p className="text-sm text-[var(--qb-text-secondary)] mt-1.5 leading-relaxed">
                {desc}
              </p>
            </div>
          ))}
        </section>

        {/* Contextual Help Link Strip */}
        <div className="pt-6 border-t border-[var(--qb-border)] flex flex-wrap items-center justify-between gap-3">
          <span className="text-[15px] text-[var(--qb-text-secondary)]">{copy.helpStripText}</span>
          <Link
            to="/help"
            className="inline-flex items-center justify-center min-h-[44px] px-4 rounded-[10px] border border-[var(--qb-border-strong)] bg-[var(--qb-surface)] text-sm font-semibold text-[var(--qb-text)] hover:bg-[var(--qb-surface-subtle)] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--qb-ring)]"
          >
            {copy.helpStripCta} &rarr;
          </Link>
        </div>
      </div>
    </div>
  )
}
