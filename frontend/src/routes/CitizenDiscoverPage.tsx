import type React from 'react'
import { useNavigate } from 'react-router-dom'
import { CitizenTokenDesk } from '../components/CitizenTokenDesk'
import { IndiaDemoExplorer } from '../components/IndiaDemoExplorer'
import { SmartVisitPlanner } from '../components/SmartVisitPlanner'
import { Alert } from '../components/ui'
import { useAppState } from '../context/AppStateContext'
import { useLanguage } from '../i18n'

export const CitizenDiscoverPage: React.FC = () => {
  const { t } = useLanguage()
  const navigate = useNavigate()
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
    reloadFacilities,
    demoQueueStatus,
    demoQueueLoading,
    demoQueueError,
    loadDemoQueueStatus,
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

  const selectedFacility = facilities.find((f) => f.id === selectedFacilityId)
  const selectedService =
    facilityServices.find((s) => s.id === selectedServiceId) ||
    services.find((s) => s.id === selectedServiceId)

  const handleTestServiceInTokenDesk = (serviceId: string) => {
    handleSelectService(serviceId)
    const desk = document.getElementById('citizen-token-desk-section')
    desk?.scrollIntoView({ behavior: 'smooth' })
  }

  return (
    <div className="space-y-6">
      {/* Page Title & Truthful Simulation Notice (no duplicate brand logo) */}
      <section className="space-y-3">
        <div className="space-y-1">
          <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-[#0B2035] dark:text-[#EDF2F6]">
            {t('hero.title')}
          </h1>
          <p className="text-sm text-[#5A6778] dark:text-[#8EA3B8] max-w-3xl leading-relaxed">
            {t('hero.subtitle')}
          </p>
        </div>

        <Alert id="simulation-notice-banner" variant="warning">
          <div className="flex flex-col sm:flex-row sm:items-center gap-1 sm:gap-2">
            <span className="font-semibold shrink-0">{t('hero.simulatedBadge')}</span>
            <span className="hidden sm:inline opacity-60" aria-hidden="true">
              •
            </span>
            <span>{t('hero.simulatedNotice')}</span>
          </div>
        </Alert>
      </section>

      {/* Main Discovery Grid + Compact Token Desk */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        <div className="xl:col-span-8 space-y-6 min-w-0">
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
            onTestServiceInTokenDesk={handleTestServiceInTokenDesk}
            onCheckQueue={() => {
              if (selectedServiceId) {
                void loadDemoQueueStatus(selectedServiceId)
              }
            }}
            facilitiesLoading={facilitiesLoading}
            facilitiesError={facilitiesError}
            onRetryFacilities={reloadFacilities}
          />

          <SmartVisitPlanner
            serviceId={selectedServiceId || null}
            serviceName={selectedService?.name || null}
            facilityName={selectedFacility?.name || null}
            cityName={selectedCity || null}
          />
        </div>

        <aside
          id="citizen-token-desk-section"
          aria-label={t('tokenPanel.title')}
          className="xl:col-span-4 xl:sticky xl:top-20 min-w-0"
        >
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
            compact
            onViewFullDesk={() => navigate('/tokens')}
          />
        </aside>
      </div>

      {/* Citizen Guide / How It Works */}
      <section
        id="citizen-guide-section"
        aria-labelledby="citizen-guide-heading"
        className="bg-white dark:bg-[#0D1E30] border border-[#D8E0DC] dark:border-[#1E354D] rounded-xl p-5 sm:p-6 space-y-4"
      >
        <div className="space-y-1">
          <h2
            id="citizen-guide-heading"
            className="text-lg font-semibold text-[#0B2035] dark:text-[#EDF2F6]"
          >
            {t('explainer.title')}
          </h2>
          <p className="text-xs sm:text-sm text-[#5A6778] dark:text-[#8EA3B8]">
            {t('explainer.subtitle')}
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {[
            { title: t('explainer.step1Title'), desc: t('explainer.step1Desc') },
            { title: t('explainer.step2Title'), desc: t('explainer.step2Desc') },
            { title: t('explainer.step3Title'), desc: t('explainer.step3Desc') },
            { title: t('explainer.step4Title'), desc: t('explainer.step4Desc') },
          ].map((step) => (
            <div
              key={step.title}
              className="p-4 rounded-lg bg-[#F8FAF7] dark:bg-[#12273D]/60 border border-[#D8E0DC] dark:border-[#1E354D] space-y-1.5"
            >
              <h3 className="text-sm font-semibold text-[#0B2035] dark:text-[#EDF2F6]">
                {step.title}
              </h3>
              <p className="text-xs text-[#5A6778] dark:text-[#8EA3B8] leading-relaxed">
                {step.desc}
              </p>
            </div>
          ))}
        </div>
      </section>
    </div>
  )
}
