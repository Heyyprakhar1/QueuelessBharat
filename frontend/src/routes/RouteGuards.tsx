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
  const { t } = useLanguage()

  if (authStatus === 'restoring') {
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
          ? 'Administrator credentials required to access the Admin Workspace.'
          : 'Please sign in with an Administrator account to access the Admin Workspace.'
        : currentUser
          ? 'Operator credentials required to access the Operator Desk.'
          : 'Please sign in with an Operator or Administrator account to access the Operator Desk.'

    return <UnauthorizedPage message={message} />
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
