import { lazy, Suspense } from 'react'
import type React from 'react'
import { Navigate, Route, Routes } from 'react-router-dom'
import { AuthModal } from './components/AuthModal'
import { LoadingState } from './components/ui'
import { useAppState } from './context/AppStateContext'
import { CitizenShell } from './layouts/CitizenShell'
import { ControlShell } from './layouts/ControlShell'
import { PartnerShell } from './layouts/PartnerShell'
import { CitizenDiscoverPage } from './routes/CitizenDiscoverPage'
import { CitizenTokensPage } from './routes/CitizenTokensPage'
import { NotFoundPage } from './routes/NotFoundPage'
import { LegacyRedirectHandler, RequireRole } from './routes/RouteGuards'

// Route-level code splitting for privileged portals
const PartnerDeskPage = lazy(() => import('./routes/PartnerDeskPage'))
const ControlOverviewPage = lazy(() => import('./routes/ControlOverviewPage'))

const PortalSuspense: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <Suspense fallback={<LoadingState title="Loading portal..." className="my-6" />}>
    {children}
  </Suspense>
)

export default function App() {
  const {
    showAuthModal,
    authTab,
    closeAuthModal,
    setAuthTab,
    googleClientId,
    handleGoogleSignIn,
    authEmail,
    setAuthEmail,
    authPassword,
    setAuthPassword,
    handleStaffLoginSubmit,
    authFullName,
    setAuthFullName,
    handleRegisterSubmit,
    authLoading,
    authError,
    clearAuthError,
  } = useAppState()

  return (
    <>
      <LegacyRedirectHandler />

      <Routes>
        {/* Citizen Portal */}
        <Route element={<CitizenShell />}>
          <Route index element={<CitizenDiscoverPage />} />
          <Route path="discover" element={<CitizenDiscoverPage />} />
          <Route path="tokens" element={<CitizenTokensPage />} />
          <Route path="citizen" element={<Navigate to="/" replace />} />
          <Route path="*" element={<NotFoundPage />} />
        </Route>

        {/* Facility Portal (OPERATOR / ADMIN) */}
        <Route path="partner" element={<PartnerShell />}>
          <Route
            index
            element={
              <RequireRole allowedRoles={['OPERATOR', 'ADMIN']} scope="operator">
                <PortalSuspense>
                  <PartnerDeskPage />
                </PortalSuspense>
              </RequireRole>
            }
          />
          <Route
            path="desk"
            element={
              <RequireRole allowedRoles={['OPERATOR', 'ADMIN']} scope="operator">
                <PortalSuspense>
                  <PartnerDeskPage />
                </PortalSuspense>
              </RequireRole>
            }
          />
          <Route path="*" element={<NotFoundPage />} />
        </Route>

        {/* Startup Control Center (ADMIN only) */}
        <Route path="control" element={<ControlShell />}>
          <Route
            index
            element={
              <RequireRole allowedRoles={['ADMIN']} scope="admin">
                <PortalSuspense>
                  <ControlOverviewPage />
                </PortalSuspense>
              </RequireRole>
            }
          />
          <Route
            path="overview"
            element={
              <RequireRole allowedRoles={['ADMIN']} scope="admin">
                <PortalSuspense>
                  <ControlOverviewPage />
                </PortalSuspense>
              </RequireRole>
            }
          />
          <Route path="*" element={<NotFoundPage />} />
        </Route>

        {/* Legacy safe path redirects */}
        <Route path="operator/*" element={<Navigate to="/partner" replace />} />
        <Route path="admin/*" element={<Navigate to="/control" replace />} />
      </Routes>

      {/* Persistent accessible authentication modal */}
      <AuthModal
        isOpen={showAuthModal}
        activeTab={authTab}
        onClose={closeAuthModal}
        onTabChange={setAuthTab}
        googleClientId={googleClientId}
        onGoogleSignIn={(token) => void handleGoogleSignIn(token)}
        authEmail={authEmail}
        setAuthEmail={setAuthEmail}
        authPassword={authPassword}
        setAuthPassword={setAuthPassword}
        onSubmitStaffLogin={(e) => void handleStaffLoginSubmit(e)}
        authFullName={authFullName}
        setAuthFullName={setAuthFullName}
        onSubmitRegister={(e) => void handleRegisterSubmit(e)}
        authLoading={authLoading}
        authError={authError}
        onClearAuthError={clearAuthError}
      />
    </>
  )
}
