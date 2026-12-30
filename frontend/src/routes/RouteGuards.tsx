import type React from 'react'
import { useEffect } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { LoadingState } from '../components/ui'
import { useAppState } from '../context/AppStateContext'
import { useLanguage } from '../i18n'
import type { UserRole } from '../types/auth'
import { UnauthorizedPage } from './UnauthorizedPage'

interface RequireRoleProps {
  allowedRoles: UserRole[]
  scope: 'operator' | 'admin'
  children: React.ReactNode
}

/**
 * Frontend route guard that waits for session restoration before enforcing UX access rules.
 * Never replaces backend authorization — API endpoints remain authoritative.
 */
export const RequireRole: React.FC<RequireRoleProps> = ({ allowedRoles, scope, children }) => {
  const { currentUser, authStatus } = useAppState()
  const { language, t } = useLanguage()
  const isHi = language === 'hi'

  if (authStatus === 'restoring') {
    if (scope === 'admin') {
      return (
        <div
          role="status"
          aria-live="polite"
          className="max-w-lg mx-auto my-8 p-6 rounded-[10px] border border-[var(--qb-border)] bg-[var(--qb-surface)] shadow-[0_1px_2px_rgba(16,20,23,0.04)] text-center space-y-2"
        >
          <div className="w-5 h-5 mx-auto rounded-full border-2 border-[var(--qb-border-strong)] border-t-[var(--qb-accent)] animate-spin" />
          <p className="text-[13px] font-medium text-[var(--qb-text)]">
            {t('routing.restoringSession')}
          </p>
        </div>
      )
    }
    return (
      <LoadingState
        title={t('routing.restoringSession')}
        className="max-w-xl mx-auto my-8"
      />
    )
  }

  if (!currentUser || !allowedRoles.includes(currentUser.role)) {
    const message =
      scope === 'admin'
        ? currentUser
          ? isHi
            ? 'एडमिन कार्यक्षेत्र देखने के लिए प्रशासक अनुमति आवश्यक है।'
            : 'Administrator credentials required to access the Admin Workspace.'
          : isHi
            ? 'एडमिन कार्यक्षेत्र देखने के लिए कृपया प्रशासक खाते से साइन इन करें।'
            : 'Please sign in with an Administrator account to access the Admin Workspace.'
        : currentUser
          ? isHi
            ? 'ऑपरेटर डेस्क देखने के लिए ऑपरेटर अनुमति आवश्यक है।'
            : 'Operator credentials required to access the Operator Desk.'
          : isHi
            ? 'ऑपरेटर डेस्क देखने के लिए कृपया ऑपरेटर या प्रशासक खाते से साइन इन करें।'
            : 'Please sign in with an Operator or Administrator account to access the Operator Desk.'

    return <UnauthorizedPage message={message} scope={scope} />
  }

  return <>{children}</>
}

/**
 * Safe legacy redirect handler supporting:
 * - /operator -> /partner
 * - /admin -> /control
 * - #operator -> /partner
 * - #admin -> /control
 * - #citizen -> /
 * - ?workspace=admin|staff|operator|citizen
 */
export const LegacyRedirectHandler: React.FC = () => {
  const location = useLocation()
  const navigate = useNavigate()

  useEffect(() => {
    const path = location.pathname.toLowerCase()
    const hash = location.hash.toLowerCase()
    const params = new URLSearchParams(location.search)
    const workspace = params.get('workspace')?.toLowerCase()

    const isAdmin =
      path === '/admin' ||
      hash === '#admin' ||
      workspace === 'admin' ||
      workspace === 'staff'
    const isOperator =
      path === '/operator' ||
      hash === '#operator' ||
      workspace === 'operator'
    const isCitizen = hash === '#citizen' || path === '/citizen' || workspace === 'citizen'

    if (isAdmin) {
      navigate('/control', { replace: true })
    } else if (isOperator) {
      navigate('/partner', { replace: true })
    } else if (isCitizen) {
      navigate('/', { replace: true })
    }
  }, [location.pathname, location.hash, location.search, navigate])

  return null
}
