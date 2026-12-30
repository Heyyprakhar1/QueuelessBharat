import { lazy, Suspense } from 'react'
import type React from 'react'
import { Navigate, Route, Routes } from 'react-router-dom'
import { isDevSimulationAllowed } from './api/directory'
import { AuthModal } from './components/AuthModal'
import { LoadingState } from './components/ui'
import { useAppState } from './context/AppStateContext'
import { useLanguage } from './i18n'
import { CitizenShell } from './layouts/CitizenShell'
import { CitizenAuthPage } from './routes/CitizenAuthPage'
import { CitizenDiscoverPage } from './routes/CitizenDiscoverPage'
import { CitizenHelpPage } from './routes/CitizenHelpPage'
import { CitizenHomePage } from './routes/CitizenHomePage'
import { CitizenPrivacyPage } from './routes/CitizenPrivacyPage'
import { CitizenTokensPage } from './routes/CitizenTokensPage'
import { FacilityDetailPage } from './routes/FacilityDetailPage'
import { NotFoundPage } from './routes/NotFoundPage'
import { LegacyRedirectHandler, RequireRole } from './routes/RouteGuards'
import { ServiceDetailPage } from './routes/ServiceDetailPage'

// Route-level code splitting for privileged portals & dev-only simulation sandbox
const PartnerShell = lazy(() =>
  import('./layouts/PartnerShell').then((m) => ({ default: m.PartnerShell }))
)
const ControlShell = lazy(() =>
  import('./layouts/ControlShell').then((m) => ({ default: m.ControlShell }))
)
const PartnerOverviewPage = lazy(() => import('./routes/PartnerOverviewPage'))
const PartnerQueuePage = lazy(() => import('./routes/PartnerQueuePage'))
const PartnerWalkInPage = lazy(() => import('./routes/PartnerWalkInPage'))
const PartnerCountersPage = lazy(() => import('./routes/PartnerCountersPage'))
const PartnerServicesPage = lazy(() => import('./routes/PartnerServicesPage'))
const PartnerStaffPage = lazy(() => import('./routes/PartnerStaffPage'))
const PartnerSettingsPage = lazy(() => import('./routes/PartnerSettingsPage'))
const PartnerReportsPage = lazy(() => import('./routes/PartnerReportsPage'))
const PartnerDisplaysPage = lazy(() => import('./routes/PartnerDisplaysPage'))
const DisplayBoardPage = lazy(() => import('./routes/DisplayBoardPage'))
const PartnerDeskPage = lazy(() => import('./routes/PartnerDeskPage'))
const ControlOverviewPage = lazy(() => import('./routes/ControlOverviewPage'))
const ControlPartnershipsPage = lazy(() => import('./routes/ControlPartnershipsPage'))
const ControlAnalyticsPage = lazy(() => import('./routes/ControlAnalyticsPage'))
const ControlFacilitiesPage = lazy(() => import('./routes/ControlFacilitiesPage'))
const ControlFacilityCreatePage = lazy(() => import('./routes/ControlFacilityCreatePage'))
const ControlFacilityDetailPage = lazy(() => import('./routes/ControlFacilityDetailPage'))
const ControlReviewsPage = lazy(() => import('./routes/ControlReviewsPage'))
const ControlPublicationPage = lazy(() => import('./routes/ControlPublicationPage'))
const ControlServicesPage = lazy(() => import('./routes/ControlServicesPage'))
const ControlTeamPage = lazy(() => import('./routes/ControlTeamPage'))
const ControlAuditLogsPage = lazy(() => import('./routes/ControlAuditLogsPage'))
const ControlHealthPage = lazy(() => import('./routes/ControlHealthPage'))
const SimulationSandboxPage = lazy(() => import('./routes/SimulationSandboxPage'))

const PortalSuspense: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { t } = useLanguage()
  return (
    <Suspense fallback={<LoadingState title={t('common.loading')} className="my-6" />}>
      {children}
    </Suspense>
  )
}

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

  const devSimulationEnabled = isDevSimulationAllowed()

  return (
    <>
      <LegacyRedirectHandler />

      <Routes>
        {/* Standalone Public Queue Display — zero portal navigation */}
        <Route
          path="display"
          element={
            <PortalSuspense>
              <DisplayBoardPage />
            </PortalSuspense>
          }
        />

        {/* Citizen Portal (Hybrid Civic Path + Refined Wayfinder) */}
        <Route element={<CitizenShell />}>
          <Route index element={<CitizenHomePage />} />
          <Route path="discover" element={<CitizenDiscoverPage />} />
          <Route path="facilities/:slug" element={<FacilityDetailPage />} />
          <Route path="facilities/:slug/services/:serviceId" element={<ServiceDetailPage />} />
          <Route path="tokens" element={<CitizenTokensPage />} />
          <Route path="help" element={<CitizenHelpPage />} />
          <Route path="privacy" element={<CitizenPrivacyPage />} />
          <Route path="auth" element={<CitizenAuthPage />} />
          {devSimulationEnabled && (
            <Route
              path="simulation"
              element={
                <PortalSuspense>
                  <SimulationSandboxPage />
                </PortalSuspense>
              }
            />
          )}
          <Route path="citizen" element={<Navigate to="/" replace />} />
          <Route path="*" element={<NotFoundPage />} />
        </Route>

        {/* Wayfinder Facility Partner Portal (OPERATOR / FACILITY_MANAGER / ADMIN) */}
        <Route
          path="partner"
          element={
            <PortalSuspense>
              <PartnerShell />
            </PortalSuspense>
          }
        >
          <Route
            index
            element={
              <RequireRole allowedRoles={['OPERATOR', 'ADMIN']} scope="operator">
                <PortalSuspense>
                  <PartnerOverviewPage />
                </PortalSuspense>
              </RequireRole>
            }
          />
          <Route
            path="queue"
            element={
              <RequireRole allowedRoles={['OPERATOR', 'ADMIN']} scope="operator">
                <PortalSuspense>
                  <PartnerQueuePage />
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
          <Route
            path="walk-in"
            element={
              <RequireRole allowedRoles={['OPERATOR', 'ADMIN']} scope="operator">
                <PortalSuspense>
                  <PartnerWalkInPage />
                </PortalSuspense>
              </RequireRole>
            }
          />
          <Route
            path="counters"
            element={
              <RequireRole allowedRoles={['OPERATOR', 'ADMIN']} scope="operator">
                <PortalSuspense>
                  <PartnerCountersPage />
                </PortalSuspense>
              </RequireRole>
            }
          />
          <Route
            path="services"
            element={
              <RequireRole allowedRoles={['OPERATOR', 'ADMIN']} scope="operator">
                <PortalSuspense>
                  <PartnerServicesPage />
                </PortalSuspense>
              </RequireRole>
            }
          />
          <Route
            path="staff"
            element={
              <RequireRole allowedRoles={['OPERATOR', 'ADMIN']} scope="operator">
                <PortalSuspense>
                  <PartnerStaffPage />
                </PortalSuspense>
              </RequireRole>
            }
          />
          <Route
            path="reports"
            element={
              <RequireRole allowedRoles={['OPERATOR', 'ADMIN']} scope="operator">
                <PortalSuspense>
                  <PartnerReportsPage />
                </PortalSuspense>
              </RequireRole>
            }
          />
          <Route
            path="displays"
            element={
              <RequireRole allowedRoles={['OPERATOR', 'ADMIN']} scope="operator">
                <PortalSuspense>
                  <PartnerDisplaysPage />
                </PortalSuspense>
              </RequireRole>
            }
          />
          <Route
            path="settings"
            element={
              <RequireRole allowedRoles={['OPERATOR', 'ADMIN']} scope="operator">
                <PortalSuspense>
                  <PartnerSettingsPage />
                </PortalSuspense>
              </RequireRole>
            }
          />
          <Route path="*" element={<NotFoundPage />} />
        </Route>

        {/* Startup Control Center (ADMIN only) */}
        <Route
          path="control"
          element={
            <PortalSuspense>
              <ControlShell />
            </PortalSuspense>
          }
        >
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
          <Route
            path="partnerships"
            element={
              <RequireRole allowedRoles={['ADMIN']} scope="admin">
                <PortalSuspense>
                  <ControlPartnershipsPage />
                </PortalSuspense>
              </RequireRole>
            }
          />
          <Route
            path="analytics"
            element={
              <RequireRole allowedRoles={['ADMIN']} scope="admin">
                <PortalSuspense>
                  <ControlAnalyticsPage />
                </PortalSuspense>
              </RequireRole>
            }
          />
          <Route
            path="directory/facilities"
            element={
              <RequireRole allowedRoles={['ADMIN']} scope="admin">
                <PortalSuspense>
                  <ControlFacilitiesPage />
                </PortalSuspense>
              </RequireRole>
            }
          />
          <Route
            path="directory/facilities/new"
            element={
              <RequireRole allowedRoles={['ADMIN']} scope="admin">
                <PortalSuspense>
                  <ControlFacilityCreatePage />
                </PortalSuspense>
              </RequireRole>
            }
          />
          <Route
            path="directory/facilities/:id"
            element={
              <RequireRole allowedRoles={['ADMIN']} scope="admin">
                <PortalSuspense>
                  <ControlFacilityDetailPage />
                </PortalSuspense>
              </RequireRole>
            }
          />
          <Route
            path="directory/reviews"
            element={
              <RequireRole allowedRoles={['ADMIN']} scope="admin">
                <PortalSuspense>
                  <ControlReviewsPage />
                </PortalSuspense>
              </RequireRole>
            }
          />
          <Route
            path="directory/publication"
            element={
              <RequireRole allowedRoles={['ADMIN']} scope="admin">
                <PortalSuspense>
                  <ControlPublicationPage />
                </PortalSuspense>
              </RequireRole>
            }
          />
          <Route
            path="directory/services"
            element={
              <RequireRole allowedRoles={['ADMIN']} scope="admin">
                <PortalSuspense>
                  <ControlServicesPage />
                </PortalSuspense>
              </RequireRole>
            }
          />
          <Route
            path="team"
            element={
              <RequireRole allowedRoles={['ADMIN']} scope="admin">
                <PortalSuspense>
                  <ControlTeamPage />
                </PortalSuspense>
              </RequireRole>
            }
          />
          <Route
            path="audit-logs"
            element={
              <RequireRole allowedRoles={['ADMIN']} scope="admin">
                <PortalSuspense>
                  <ControlAuditLogsPage />
                </PortalSuspense>
              </RequireRole>
            }
          />
          <Route
            path="system-health"
            element={
              <RequireRole allowedRoles={['ADMIN']} scope="admin">
                <PortalSuspense>
                  <ControlHealthPage />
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
