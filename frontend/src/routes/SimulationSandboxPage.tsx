import { useEffect } from 'react'
import type React from 'react'
import { Link } from 'react-router-dom'
import { CitizenTokenDesk } from '../components/CitizenTokenDesk'
import { IndiaDemoExplorer } from '../components/IndiaDemoExplorer'
import { SmartVisitPlanner } from '../components/SmartVisitPlanner'
import { useAppState } from '../context/AppStateContext'
import { useLanguage } from '../i18n'

/**
 * Explicitly isolated development/test simulation workspace.
 * Never mounted in production unless VITE_ENABLE_SIMULATION=true is set explicitly.
 * Preserves legacy demo explorer, deterministic wait projection, smart visit planner,
 * and simulated check-in workflows strictly separate from the real public directory.
 */
export const SimulationSandboxPage: React.FC = () => {
  const { language, t } = useLanguage()
  const isHi = language === 'hi'
  const {
    currentUser,
    openAuthModal,
    cities,
    selectedCity,
    handleSelectCity,
    facilities,
    facilitiesLoading,
    facilitiesError,
    selectedFacilityId,
    handleSelectFacility,
    facilityServices,
    services,
    selectedServiceId,
    handleSelectService,
    demoQueueStatus,
    demoQueueLoading,
    demoQueueError,
    loadDemoQueueStatus,
    reloadFacilities,
    citizenName,
    setCitizenName,
    citizenEmail,
    setCitizenEmail,
    activeSessionId,
    userStatus,
    citizenLoading,
    citizenError,
    sessionNotice,
    clearSessionNotice,
    handleJoinQueue,
    handleCancelTicket,
    handleDismissTicket,
    loadUserStatus,
  } = useAppState()

  useEffect(() => {
    document.title = isHi
      ? 'सिमुलेशन सैंडबॉक्स (केवल डेव) — QueuelessBharat'
      : 'Simulation Sandbox (Dev Only) — QueuelessBharat'
  }, [isHi])

  return (
    <div className="space-y-6">
      <div
        id="simulation-notice-banner"
        role="status"
        className="p-4 rounded-xl bg-[var(--qb-warn-bg)] border border-[var(--qb-warn-line)] text-[var(--qb-warn-ink)] text-sm flex flex-col sm:flex-row sm:items-center justify-between gap-2"
      >
        <div>
          <strong className="font-semibold">
            {isHi ? 'सिमुलेटेड डेमो डेटा' : 'DEMO / SIMULATED DATA'}
          </strong>{' '}
          {isHi
            ? '— यह लाइव सेवा केंद्र की स्थिति नहीं है। यह सैंडबॉक्स केवल डेवलपमेंट और परीक्षण के लिए अलग रखा गया है।'
            : '— Not live facility telemetry. This sandbox is isolated strictly for development and testing.'}
        </div>
        <Link to="/" className="font-semibold underline underline-offset-2 whitespace-nowrap">
          {isHi ? 'सार्वजनिक निर्देशिका पर वापस जाएँ' : 'Back to public directory'}
        </Link>
      </div>

      <IndiaDemoExplorer
        cities={cities}
        selectedCity={selectedCity}
        onSelectCity={handleSelectCity}
        facilities={facilities}
        selectedFacilityId={selectedFacilityId}
        onSelectFacility={handleSelectFacility}
        facilityServices={facilityServices}
        selectedDemoServiceId={selectedServiceId}
        onSelectDemoService={handleSelectService}
        demoQueueStatus={demoQueueStatus}
        demoQueueLoading={demoQueueLoading}
        demoQueueError={demoQueueError}
        onTestServiceInTokenDesk={(svcId) => handleSelectService(svcId)}
        onCheckQueue={() => {
          if (selectedServiceId) void loadDemoQueueStatus(selectedServiceId)
        }}
        facilitiesLoading={facilitiesLoading}
        facilitiesError={facilitiesError}
        onRetryFacilities={reloadFacilities}
      />

      <div aria-label={t('planner.title')}>
        <SmartVisitPlanner
          serviceId={selectedServiceId || null}
          serviceName={
            facilityServices.find((s) => s.id === selectedServiceId)?.name ||
            services.find((s) => s.id === selectedServiceId)?.name ||
            null
          }
          facilityName={facilities.find((f) => f.id === selectedFacilityId)?.name || null}
          cityName={selectedCity || null}
        />
      </div>

      <section id="citizen-token-desk-section" aria-label={t('tokenPanel.title')}>
        <CitizenTokenDesk
          currentUser={currentUser}
          onOpenSignIn={() => openAuthModal('citizen')}
          services={services}
          selectedServiceId={selectedServiceId}
          onSelectService={handleSelectService}
          citizenName={citizenName}
          onChangeCitizenName={setCitizenName}
          citizenEmail={citizenEmail}
          onChangeCitizenEmail={setCitizenEmail}
          activeSessionId={activeSessionId}
          userStatus={userStatus}
          citizenLoading={citizenLoading}
          citizenError={citizenError}
          sessionNotice={sessionNotice}
          onClearSessionNotice={clearSessionNotice}
          selectedDemoServiceId={selectedServiceId}
          onJoinQueue={() => void handleJoinQueue()}
          onCancelTicket={() => void handleCancelTicket()}
          onDismissTicket={handleDismissTicket}
          onRefreshTicket={() => {
            if (activeSessionId) void loadUserStatus(activeSessionId)
          }}
        />
      </section>
    </div>
  )
}

export default SimulationSandboxPage
