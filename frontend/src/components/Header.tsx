import { useEffect, useRef, useState } from 'react'
import type React from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { useAppState } from '../context/AppStateContext'
import { useTheme } from '../context/ThemeContext'
import { type Language, useLanguage } from '../i18n'
import type { User } from '../types/auth'
import { BrandMark } from './ui'

interface HeaderProps {
  portalLabel?: string
}

const getDisplayName = (user: User): string => {
  if (user.full_name?.trim()) return user.full_name.trim()
  if (user.role === 'OPERATOR') return 'Operator'
  if (user.role === 'ADMIN') return 'Administrator'
  return user.email || 'Citizen'
}

const getInitials = (user: User): string => {
  if (user.full_name?.trim()) {
    const parts = user.full_name.trim().split(/\s+/)
    if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase()
    return user.full_name.trim().slice(0, 2).toUpperCase()
  }
  if (user.role === 'OPERATOR') return 'OP'
  if (user.role === 'ADMIN') return 'AD'
  return (user.email || 'QB').slice(0, 2).toUpperCase()
}

/**
 * Single unified brand header shared across Citizen, Facility, and Control portals.
 * Fixes previous duplicate branding and nested interactive controls.
 */
export const Header: React.FC<HeaderProps> = ({ portalLabel }) => {
  const { currentUser, authStatus, handleLogout, openAuthModal } = useAppState()
  const { theme, toggleTheme } = useTheme()
  const { language, setLanguage, t } = useLanguage()
  const location = useLocation()
  const navigate = useNavigate()
  const [profileOpen, setProfileOpen] = useState(false)
  const profileRef = useRef<HTMLDivElement>(null)

  const isAdmin = currentUser?.role === 'ADMIN'
  const isOperator = currentUser?.role === 'OPERATOR'
  const pathname = location.pathname
  const isPartner = pathname.startsWith('/partner')
  const isControl = pathname.startsWith('/control')
  const isCitizen = !isPartner && !isControl

  useEffect(() => {
    function handleOutside(event: MouseEvent) {
      if (profileRef.current && !profileRef.current.contains(event.target as Node)) {
        setProfileOpen(false)
      }
    }
    function handleEsc(event: KeyboardEvent) {
      if (event.key === 'Escape') setProfileOpen(false)
    }
    document.addEventListener('mousedown', handleOutside)
    document.addEventListener('keydown', handleEsc)
    return () => {
      document.removeEventListener('mousedown', handleOutside)
      document.removeEventListener('keydown', handleEsc)
    }
  }, [])

  return (
    <header className="sticky top-0 z-30 bg-white/95 dark:bg-[#0D1E30]/95 backdrop-blur-xs border-b border-[#D8E0DC] dark:border-[#1E354D] transition-colors">
      <div className="qb-brand-rule" aria-hidden="true" />
      <div className="max-w-[1440px] mx-auto px-3 sm:px-6 min-h-14 py-2 flex flex-wrap md:flex-nowrap items-center justify-between gap-x-2 gap-y-2 sm:gap-4">
        {/* Left: Original Brand Mark + Wordmark (single source of branding) */}
        <div className="flex items-center gap-2.5 min-w-0">
          <Link
            to="/"
            className="flex items-center gap-2.5 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#087F78] dark:focus-visible:ring-[#2BB5AC]"
          >
            <BrandMark size={30} />
            <div className="leading-tight">
              <div className="flex items-center gap-2">
                <span className="text-[15px] sm:text-base font-bold tracking-tight text-[#0B2035] dark:text-[#EDF2F6]">
                  {t('header.appTitle')}
                </span>
                {portalLabel && (
                  <span className="hidden md:inline-flex text-[10px] font-semibold px-1.5 py-0.5 rounded bg-[#E8EEF4] dark:bg-[#132B44] text-[#0B2035] dark:text-[#C4D1DE] border border-[#C6D4E2] dark:border-[#244363]">
                    {portalLabel}
                  </span>
                )}
              </div>
              <p className="hidden sm:block text-[11px] text-[#5A6778] dark:text-[#8EA3B8] font-medium">
                {t('header.tagline')}
              </p>
            </div>
          </Link>
        </div>

        {/* Center: Portal Switcher (strictly for Operator / Admin roles) */}
        {(isAdmin || isOperator) && (
          <nav
            aria-label="Workspace Navigation"
            className="hidden md:flex items-center bg-[#F1F4F0] dark:bg-[#12273D] p-1 rounded-lg border border-[#D8E0DC] dark:border-[#1E354D] text-xs font-medium"
          >
            <button
              id="tab-view-citizen"
              type="button"
              onClick={() => navigate('/')}
              className={`px-3 py-1 rounded-md transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#087F78] ${
                isCitizen
                  ? 'bg-white dark:bg-[#0D1E30] text-[#0B2035] dark:text-[#EDF2F6] shadow-2xs font-semibold'
                  : 'text-[#5A6778] dark:text-[#9FB2C5] hover:text-[#0B2035] dark:hover:text-[#EDF2F6]'
              }`}
            >
              {t('header.citizenPortal')}
            </button>
            <button
              id="tab-view-operator"
              type="button"
              onClick={() => navigate('/partner')}
              className={`px-3 py-1 rounded-md transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#087F78] ${
                isPartner
                  ? 'bg-white dark:bg-[#0D1E30] text-[#0B2035] dark:text-[#EDF2F6] shadow-2xs font-semibold'
                  : 'text-[#5A6778] dark:text-[#9FB2C5] hover:text-[#0B2035] dark:hover:text-[#EDF2F6]'
              }`}
            >
              {t('header.operatorDesk')}
            </button>
            {isAdmin && (
              <button
                id="tab-view-staff"
                type="button"
                onClick={() => navigate('/control')}
                className={`px-3 py-1 rounded-md transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#087F78] ${
                  isControl
                    ? 'bg-white dark:bg-[#0D1E30] text-[#0B2035] dark:text-[#EDF2F6] shadow-2xs font-semibold'
                    : 'text-[#5A6778] dark:text-[#9FB2C5] hover:text-[#0B2035] dark:hover:text-[#EDF2F6]'
                }`}
              >
                {t('header.adminWorkspace')}
              </button>
            )}
          </nav>
        )}

        {/* Right: Language, Theme, Auth (non-nested interactive controls) */}
        <div className="flex flex-wrap items-center justify-end gap-1.5 sm:gap-2 min-w-0 max-w-full ml-auto md:ml-0">
          <div className="relative">
            <label htmlFor="language-select" className="sr-only">
              {t('header.selectLanguage')}
            </label>
            <select
              id="language-select"
              value={language}
              onChange={(e) => setLanguage(e.target.value as Language)}
              aria-label={t('header.selectLanguage')}
              className="text-xs bg-[#F1F4F0] dark:bg-[#12273D] hover:bg-[#E5EBE6] dark:hover:bg-[#19314A] text-[#0B2035] dark:text-[#EDF2F6] border border-[#D8E0DC] dark:border-[#1E354D] rounded-lg px-2 py-1 sm:py-1.5 font-medium transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#087F78]"
            >
              <option value="en">EN</option>
              <option value="hi">HI • हिन्दी</option>
              <option value="mr">MR • मराठी</option>
            </select>
          </div>

          <button
            id="btn-toggle-theme"
            type="button"
            onClick={toggleTheme}
            aria-label={
              theme === 'dark' ? t('header.themeToggleToLight') : t('header.themeToggleToDark')
            }
            title={
              theme === 'dark' ? t('header.themeToggleToLight') : t('header.themeToggleToDark')
            }
            className="p-1.5 rounded-lg bg-[#F1F4F0] dark:bg-[#12273D] hover:bg-[#E5EBE6] dark:hover:bg-[#19314A] text-[#344054] dark:text-[#EDF2F6] border border-[#D8E0DC] dark:border-[#1E354D] transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#087F78]"
          >
            {theme === 'dark' ? (
              <svg className="w-4 h-4 text-[#D99B45]" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.75} aria-hidden="true">
                <path strokeLinecap="round" strokeLinejoin="round" d="M12 3v1m0 16v1m9-9h-1M4 12H3m15.364 6.364l-.707-.707M6.343 6.343l-.707-.707m12.728 0l-.707.707M6.343 17.657l-.707.707M16 12a4 4 0 11-8 0 4 4 0 018 0z" />
              </svg>
            ) : (
              <svg className="w-4 h-4 text-[#344054]" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.75} aria-hidden="true">
                <path strokeLinecap="round" strokeLinejoin="round" d="M20.354 15.354A9 9 0 018.646 3.646 9.003 9.003 0 0012 21a9.003 9.003 0 008.354-5.646z" />
              </svg>
            )}
          </button>

          {currentUser ? (
            <div ref={profileRef} className="relative flex items-center gap-1.5">
              {/* Profile trigger button (separate sibling from Sign Out — no nested interactive elements) */}
              <button
                type="button"
                onClick={() => setProfileOpen((prev) => !prev)}
                aria-expanded={profileOpen}
                aria-haspopup="menu"
                className="flex items-center gap-2 bg-[#F1F4F0] dark:bg-[#12273D] hover:bg-[#E5EBE6] dark:hover:bg-[#19314A] py-1 px-2 rounded-lg border border-[#D8E0DC] dark:border-[#1E354D] transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#087F78]"
              >
                <span className="w-6 h-6 rounded-full bg-[#0B2035] dark:bg-[#087F78] text-[#F8FAF7] font-semibold text-[11px] flex items-center justify-center shrink-0">
                  {getInitials(currentUser)}
                </span>
                <span
                  id="auth-user-badge"
                  className="hidden sm:inline text-xs font-semibold text-[#0B2035] dark:text-[#EDF2F6] max-w-[116px] truncate"
                  title={getDisplayName(currentUser)}
                >
                  {getDisplayName(currentUser)}
                </span>
                <span
                  id="auth-role-badge"
                  className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-[#E8EEF4] dark:bg-[#19314A] text-[#0B2035] dark:text-[#C4D1DE] border border-[#C6D4E2] dark:border-[#2D4A66]"
                >
                  {currentUser.role}
                </span>
              </button>

              <button
                id="btn-logout"
                type="button"
                onClick={() => void handleLogout()}
                className="px-2.5 py-1.5 text-xs font-medium text-[#B42318] dark:text-[#FDA29B] hover:bg-[#FEF3F2] dark:hover:bg-[#331614] border border-transparent hover:border-[#FECDCA] dark:hover:border-[#5E2622] rounded-lg transition-colors cursor-pointer whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#B42318]"
              >
                {t('common.signOut')}
              </button>

              {profileOpen && (
                <div
                  role="menu"
                  className="absolute right-0 top-full mt-1.5 w-60 rounded-xl bg-white dark:bg-[#0D1E30] border border-[#D8E0DC] dark:border-[#1E354D] shadow-lg py-2 z-50 text-xs text-[#344054] dark:text-[#C4D1DE]"
                >
                  <div className="px-3.5 py-2 border-b border-[#E7ECE9] dark:border-[#1E354D]">
                    <p className="font-semibold text-[#0B2035] dark:text-[#EDF2F6] truncate">
                      {getDisplayName(currentUser)}
                    </p>
                    <p className="text-[11px] text-[#5A6778] dark:text-[#8EA3B8] truncate font-mono">
                      {currentUser.email}
                    </p>
                  </div>

                  {(isAdmin || isOperator) && (
                    <div className="py-1 border-b border-[#E7ECE9] dark:border-[#1E354D]">
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          navigate('/')
                          setProfileOpen(false)
                        }}
                        className={`w-full text-left px-3.5 py-1.5 hover:bg-[#F1F4F0] dark:hover:bg-[#12273D] cursor-pointer ${isCitizen ? 'font-semibold text-[#087F78] dark:text-[#2BB5AC]' : ''}`}
                      >
                        {t('header.citizenPortal')}
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          navigate('/partner')
                          setProfileOpen(false)
                        }}
                        className={`w-full text-left px-3.5 py-1.5 hover:bg-[#F1F4F0] dark:hover:bg-[#12273D] cursor-pointer ${isPartner ? 'font-semibold text-[#087F78] dark:text-[#2BB5AC]' : ''}`}
                      >
                        {t('header.operatorDesk')}
                      </button>
                      {isAdmin && (
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            navigate('/control')
                            setProfileOpen(false)
                          }}
                          className={`w-full text-left px-3.5 py-1.5 hover:bg-[#F1F4F0] dark:hover:bg-[#12273D] cursor-pointer ${isControl ? 'font-semibold text-[#087F78] dark:text-[#2BB5AC]' : ''}`}
                        >
                          {t('header.adminWorkspace')}
                        </button>
                      )}
                    </div>
                  )}

                  <div className="pt-1">
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setProfileOpen(false)
                        void handleLogout()
                      }}
                      className="w-full text-left px-3.5 py-1.5 text-[#B42318] dark:text-[#FDA29B] hover:bg-[#FEF3F2] dark:hover:bg-[#331614] font-medium cursor-pointer"
                    >
                      {t('common.signOut')}
                    </button>
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div className="flex items-center gap-2">
              {authStatus === 'restoring' && (
                <span
                  id="auth-restoring-badge"
                  className="hidden sm:inline text-[11px] font-medium text-[#5A6778] dark:text-[#8EA3B8]"
                >
                  {t('routing.restoringSession')}
                </span>
              )}
              <button
                id="btn-open-citizen-access"
                type="button"
                onClick={() => openAuthModal('citizen')}
                className="px-2.5 sm:px-3 py-1.5 bg-[#0B2035] hover:bg-[#13304D] dark:bg-[#087F78] dark:hover:bg-[#066761] text-[#F8FAF7] font-medium text-xs rounded-lg transition-colors cursor-pointer whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#087F78] focus-visible:ring-offset-2"
              >
                {t('header.citizenAccess')}
              </button>
            </div>
          )}
        </div>
      </div>
    </header>
  )
}

export default Header
