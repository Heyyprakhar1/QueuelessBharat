import type React from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { useAppState } from '../../context/AppStateContext'
import { useTheme } from '../../context/ThemeContext'
import { CITIZEN_COPY, type Language, useLanguage } from '../../i18n'
import { MoonIcon, SunIcon, WayfinderMark } from './CitizenIcons'

/**
 * Unified, compact Citizen Portal header (Civic Path warmth + Refined Wayfinder clarity).
 * Zero nested interactive controls; preserves existing IDs used by auth/E2E tests.
 */
export const CitizenHeader: React.FC = () => {
  const { currentUser, handleLogout, openAuthModal } = useAppState()
  const { theme, toggleTheme } = useTheme()
  const { language, setLanguage } = useLanguage()
  const cc = CITIZEN_COPY[language].nav
  const location = useLocation()
  const navigate = useNavigate()

  const pathname = location.pathname
  const isHome = pathname === '/'
  const isSearch =
    pathname.startsWith('/discover') || pathname.startsWith('/facilities')
  const isTokens = pathname.startsWith('/tokens')
  const isHelp = pathname.startsWith('/help')
  const isAdmin = currentUser?.role === 'ADMIN'
  const isOperator = currentUser?.role === 'OPERATOR'

  const navLinkCls = (active: boolean) =>
    `relative px-3 py-2 text-sm font-medium rounded-lg transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--qb-ring)] ${
      active
        ? 'text-[var(--qb-text)] font-semibold'
        : 'text-[var(--qb-text-secondary)] hover:text-[var(--qb-text)] hover:bg-[var(--qb-surface-subtle)]'
    }`

  return (
    <header className="sticky top-0 z-30 bg-[var(--qb-bg)]/92 backdrop-blur-md border-b border-[var(--qb-border)] transition-colors">
      <div className="max-w-[1280px] mx-auto px-3 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-1.5 sm:gap-4">
        {/* Left: Brand + Desktop Navigation */}
        <div className="flex items-center gap-4 lg:gap-5 min-w-0">
          <Link
            to="/"
            aria-label="QueuelessBharat"
            className="flex items-center gap-1.5 sm:gap-2 rounded-lg shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--qb-ring)]"
          >
            <WayfinderMark size={26} />
            <span className="hidden min-[380px]:inline font-display font-semibold text-[14px] min-[420px]:text-[15px] sm:text-[17px] text-[var(--qb-text)] tracking-tight whitespace-nowrap">
              QueuelessBharat
            </span>
          </Link>

          <nav aria-label={cc.primaryNavLabel} className="hidden md:flex items-center gap-1">
            <Link to="/" aria-current={isHome ? 'page' : undefined} className={navLinkCls(isHome)}>
              {cc.home}
              {isHome && (
                <span
                  aria-hidden="true"
                  className="absolute left-3 right-3 -bottom-[14px] h-0.5 rounded-full bg-[var(--qb-accent)]"
                />
              )}
            </Link>
            <Link
              to="/discover"
              aria-current={isSearch ? 'page' : undefined}
              className={navLinkCls(isSearch)}
            >
              {cc.search}
              {isSearch && (
                <span
                  aria-hidden="true"
                  className="absolute left-3 right-3 -bottom-[14px] h-0.5 rounded-full bg-[var(--qb-accent)]"
                />
              )}
            </Link>
            <Link
              to="/tokens"
              aria-current={isTokens ? 'page' : undefined}
              className={navLinkCls(isTokens)}
            >
              {cc.tokens}
              {isTokens && (
                <span
                  aria-hidden="true"
                  className="absolute left-3 right-3 -bottom-[14px] h-0.5 rounded-full bg-[var(--qb-accent)]"
                />
              )}
            </Link>
            <Link
              to="/help"
              aria-current={isHelp ? 'page' : undefined}
              className={navLinkCls(isHelp)}
            >
              {cc.help}
              {isHelp && (
                <span
                  aria-hidden="true"
                  className="absolute left-3 right-3 -bottom-[14px] h-0.5 rounded-full bg-[var(--qb-accent)]"
                />
              )}
            </Link>
          </nav>
        </div>

        {/* Right: Role switchers (staff only), Language, Theme, Auth */}
        <div className="flex items-center gap-1 sm:gap-2 shrink-0">
          {(isOperator || isAdmin) && (
            <div className="hidden lg:flex items-center gap-1 pr-1 border-r border-[var(--qb-border)]">
              <button
                id="tab-view-citizen"
                type="button"
                onClick={() => navigate('/')}
                className="px-2.5 py-1.5 text-xs font-semibold rounded-lg text-[var(--qb-text)] bg-[var(--qb-surface-subtle)] cursor-pointer"
              >
                {cc.home}
              </button>
              <button
                id="tab-view-operator"
                type="button"
                onClick={() => navigate('/partner')}
                className="px-2.5 py-1.5 text-xs font-medium rounded-lg text-[var(--qb-text-secondary)] hover:bg-[var(--qb-surface-subtle)] hover:text-[var(--qb-text)] cursor-pointer"
              >
                {language === 'hi' ? 'पार्टनर' : 'Partner'}
              </button>
              {isAdmin && (
                <button
                  id="tab-view-staff"
                  type="button"
                  onClick={() => navigate('/control')}
                  className="px-2.5 py-1.5 text-xs font-medium rounded-lg text-[var(--qb-text-secondary)] hover:bg-[var(--qb-surface-subtle)] hover:text-[var(--qb-text)] cursor-pointer"
                >
                  {language === 'hi' ? 'कंट्रोल' : 'Control'}
                </button>
              )}
            </div>
          )}

          <label htmlFor="language-select" className="sr-only">
            {cc.chooseLanguage}
          </label>
          <select
            id="language-select"
            value={language}
            onChange={(e) => setLanguage(e.target.value as Language)}
            aria-label={cc.chooseLanguage}
            className="min-h-9 rounded-lg border border-[var(--qb-border-strong)] bg-[var(--qb-surface)] px-1.5 sm:px-2 py-1 text-xs sm:text-[13px] font-medium text-[var(--qb-text)] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--qb-ring)]"
          >
            <option value="en">EN</option>
            <option value="hi">हिं</option>
          </select>

          <button
            id="btn-theme-toggle"
            type="button"
            onClick={toggleTheme}
            aria-label={theme === 'dark' ? cc.lightMode : cc.darkMode}
            title={theme === 'dark' ? cc.lightMode : cc.darkMode}
            className="grid place-items-center w-9 h-9 rounded-lg border border-[var(--qb-border)] bg-[var(--qb-surface)] text-[var(--qb-text-secondary)] hover:text-[var(--qb-text)] hover:bg-[var(--qb-surface-subtle)] cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--qb-ring)]"
          >
            {theme === 'dark' ? <SunIcon /> : <MoonIcon />}
          </button>

          {currentUser ? (
            <div className="flex items-center gap-1.5">
              <Link
                id="auth-user-badge"
                to="/tokens"
                className="hidden sm:inline-flex items-center px-2.5 h-9 rounded-lg bg-[var(--qb-surface-subtle)] text-xs font-medium text-[var(--qb-text)] truncate max-w-[160px]"
              >
                {currentUser.full_name?.trim() ||
                  (currentUser.role === 'OPERATOR'
                    ? language === 'hi' ? 'ऑपरेटर' : 'Operator'
                    : currentUser.role === 'ADMIN'
                      ? language === 'hi' ? 'प्रशासक' : 'Administrator'
                      : currentUser.email || (language === 'hi' ? 'नागरिक' : 'Citizen'))}
              </Link>
              <span
                id="auth-role-badge"
                className={
                  currentUser.role === 'CITIZEN'
                    ? 'sr-only'
                    : 'hidden md:inline-flex items-center px-2 h-6 rounded-md bg-[var(--qb-accent-soft)] text-[var(--qb-accent-soft-ink)] text-[10px] font-semibold'
                }
              >
                {currentUser.role}
              </span>
              <button
                id="btn-logout"
                type="button"
                onClick={() => void handleLogout()}
                className="min-h-9 px-2.5 sm:px-3 rounded-lg border border-[var(--qb-border-strong)] bg-[var(--qb-surface)] text-xs font-semibold text-[var(--qb-text)] hover:bg-[var(--qb-surface-subtle)] cursor-pointer whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--qb-ring)]"
              >
                {cc.signOut}
              </button>
            </div>
          ) : (
            <button
              id="btn-open-citizen-access"
              type="button"
              onClick={() => openAuthModal('citizen')}
              className="min-h-9 px-2.5 sm:px-3.5 rounded-lg bg-[var(--qb-btn-dark-bg)] text-[var(--qb-btn-dark-ink)] text-xs sm:text-[13px] font-semibold hover:opacity-90 cursor-pointer whitespace-nowrap transition-opacity focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--qb-ring)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--qb-ring-offset)]"
            >
              {cc.signIn}
            </button>
          )}
        </div>
      </div>
    </header>
  )
}
