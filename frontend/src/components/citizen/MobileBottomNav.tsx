import type React from 'react'
import { Link, useLocation } from 'react-router-dom'
import { CITIZEN_COPY, useLanguage } from '../../i18n'
import { HomeIcon, SearchIcon, TicketIcon, UserIcon } from './CitizenIcons'

interface MobileBottomNavProps {
  hasActiveToken?: boolean
}

/**
 * Accessible mobile bottom navigation bar:
 * Home | Search | My Tokens | Account (min 50px touch targets, safe-area aware).
 */
export const MobileBottomNav: React.FC<MobileBottomNavProps> = ({ hasActiveToken = false }) => {
  const { language } = useLanguage()
  const nav = CITIZEN_COPY[language].nav
  const { pathname } = useLocation()

  const isHome = pathname === '/'
  const isSearch = pathname.startsWith('/discover') || pathname.startsWith('/facilities')
  const isTokens = pathname.startsWith('/tokens')
  const isAccount = pathname.startsWith('/auth')

  const itemCls = (active: boolean) =>
    `relative flex flex-col items-center justify-center gap-0.5 min-h-[52px] px-1 text-[11px] font-medium rounded-lg transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--qb-ring)] ${
      active
        ? 'text-[var(--qb-accent)] font-semibold'
        : 'text-[var(--qb-text-muted)] hover:text-[var(--qb-text)]'
    }`

  return (
    <nav
      aria-label={nav.mobileNavLabel}
      className="md:hidden fixed bottom-0 left-0 right-0 z-30 bg-[var(--qb-surface)]/98 backdrop-blur-md border-t border-[var(--qb-border)] pb-safe"
    >
      <div className="grid grid-cols-4 px-1 pt-1">
        <Link to="/" aria-current={isHome ? 'page' : undefined} className={itemCls(isHome)}>
          <HomeIcon className="w-5 h-5" />
          <span className="truncate max-w-full">{nav.home}</span>
        </Link>
        <Link
          to="/discover"
          aria-current={isSearch ? 'page' : undefined}
          className={itemCls(isSearch)}
        >
          <SearchIcon className="w-5 h-5" />
          <span className="truncate max-w-full">{nav.search}</span>
        </Link>
        <Link
          to="/tokens"
          aria-current={isTokens ? 'page' : undefined}
          className={itemCls(isTokens)}
        >
          <span className="relative">
            <TicketIcon className="w-5 h-5" />
            {hasActiveToken && (
              <span
                aria-hidden="true"
                className="absolute -top-0.5 -right-1 w-2 h-2 rounded-full bg-[var(--qb-accent)]"
              />
            )}
          </span>
          <span className="truncate max-w-full">{nav.tokens}</span>
        </Link>
        <Link
          to="/auth"
          aria-current={isAccount ? 'page' : undefined}
          className={itemCls(isAccount)}
        >
          <UserIcon className="w-5 h-5" />
          <span className="truncate max-w-full">{nav.account}</span>
        </Link>
      </div>
    </nav>
  )
}
