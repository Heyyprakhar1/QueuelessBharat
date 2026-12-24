import type React from 'react'
import { Link } from 'react-router-dom'
import { CitizenTokenDesk } from '../components/CitizenTokenDesk'
import { useAppState } from '../context/AppStateContext'
import { useLanguage } from '../i18n'

export const CitizenTokensPage: React.FC = () => {
  const { t } = useLanguage()
  const {
    currentUser,
    openAuthModal,
    services,
    selectedServiceId,
    handleSelectService,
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

  return (
    <div className="space-y-5 max-w-3xl">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-1">
          <h1 className="text-2xl font-semibold tracking-tight text-[#0B2035] dark:text-[#EDF2F6]">
            {t('tokenDesk.heading')}
          </h1>
          <p className="text-xs sm:text-sm text-[#5A6778] dark:text-[#8EA3B8]">
            {t('tokenDesk.subheading')}
          </p>
        </div>

        <Link
          to="/"
          className="text-xs font-medium text-[#087F78] dark:text-[#2BB5AC] hover:underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#087F78] rounded px-1 py-0.5"
        >
          &larr; {t('routing.backToCitizen')}
        </Link>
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
          compact={false}
        />
      </section>
    </div>
  )
}
