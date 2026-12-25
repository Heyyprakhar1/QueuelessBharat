import type React from 'react'
import { CITIZEN_COPY, useLanguage } from '../i18n'
import type { User } from '../types/auth'
import type { Service, UserQueueStatusResponse } from '../types/queue'
import { Alert, Badge, Button, Card, EmptyState, FieldLabel, Input, Select } from './ui'

interface CitizenTokenDeskProps {
  currentUser: User | null
  onOpenSignIn?: () => void
  services: Service[]
  selectedServiceId: string
  onSelectService: (serviceId: string) => void
  citizenName?: string
  onChangeCitizenName?: (name: string) => void
  citizenEmail?: string
  onChangeCitizenEmail?: (email: string) => void
  activeSessionId: string
  userStatus: UserQueueStatusResponse | null
  citizenLoading: boolean
  citizenError: string | null
  sessionNotice: string | null
  onClearSessionNotice: () => void
  selectedDemoServiceId: string
  onJoinQueue: () => void
  onCancelTicket: () => void
  onDismissTicket: () => void
  onRefreshTicket?: () => void
  compact?: boolean
  onViewFullDesk?: () => void
  children?: React.ReactNode
}

export const CitizenTokenDesk: React.FC<CitizenTokenDeskProps> = ({
  currentUser,
  onOpenSignIn,
  services,
  selectedServiceId,
  onSelectService,
  citizenName,
  onChangeCitizenName,
  citizenEmail: _citizenEmail,
  onChangeCitizenEmail: _onChangeCitizenEmail,
  activeSessionId,
  userStatus,
  citizenLoading,
  citizenError,
  sessionNotice,
  onClearSessionNotice,
  selectedDemoServiceId,
  onJoinQueue,
  onCancelTicket,
  onDismissTicket,
  onRefreshTicket,
  compact = true,
  onViewFullDesk,
  children,
}) => {
  const { t, language } = useLanguage()
  const passCopy = CITIZEN_COPY[language].pass
  const isTerminalTicket =
    userStatus?.session.status === 'COMPLETED' ||
    userStatus?.session.status === 'CANCELLED' ||
    userStatus?.session.status === 'NO_SHOW'

  const tokenDisplay =
    userStatus?.session.token_code ||
    (activeSessionId ? `TK-${activeSessionId.slice(0, 6).toUpperCase()}` : '')

  const status = userStatus?.session.status
  const operationalStatus = userStatus?.operational_status

  return (
    <Card variant="elevated" className="space-y-5 flex flex-col justify-between">
      <div className="space-y-4">
        {/* Panel Header */}
        <div className="flex items-center justify-between gap-2 border-b border-[#D8E0DC] dark:border-[#1E354D] pb-3">
          <div className="min-w-0">
            <h2 className="text-base sm:text-lg font-semibold tracking-tight text-[#0B2035] dark:text-[#EDF2F6]">
              {t('tokenPanel.title')}
            </h2>
            <p className="text-xs text-[#5A6778] dark:text-[#8EA3B8] mt-0.5">
              {t('tokenDesk.civicSelfService')}
            </p>
          </div>

          {activeSessionId && userStatus ? (
            <Badge variant="primary" size="sm" className="font-mono tabular-nums shrink-0">
              {t('tokenDesk.tokenBadge', { display: tokenDisplay })}
            </Badge>
          ) : (
            <Badge variant="neutral" size="xs" className="shrink-0">
              Digital
            </Badge>
          )}
        </div>

        {/* Notices */}
        {sessionNotice && (
          <Alert
            id="stale-session-notice"
            variant="info"
            title={t('tokenDesk.sessionNotice')}
            onClose={onClearSessionNotice}
          >
            {sessionNotice}
          </Alert>
        )}

        {citizenError && (
          <Alert id="citizen-error-msg" variant="error" title={t('common.notice')}>
            {citizenError}
          </Alert>
        )}

        {/* STATE 1: Signed out */}
        {!currentUser ? (
          <div id="token-desk-signed-out" className="py-5 px-2 text-center space-y-3">
            <div className="w-10 h-10 rounded-xl bg-[#E6F4F2] dark:bg-[#0D3333] border border-[#B7DFDB] dark:border-[#1C5552] mx-auto flex items-center justify-center text-[#087F78] dark:text-[#2BB5AC]">
              <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.75} aria-hidden="true">
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  d="M9 12l2 2 4-4m5.618-4.016A11.955 11.955 0 0112 2.944a11.955 11.955 0 01-8.618 3.04A12.02 12.02 0 003 9c0 5.591 3.824 10.29 9 11.622 5.176-1.332 9-6.03 9-11.622 0-1.042-.133-2.052-.382-3.016z"
                />
              </svg>
            </div>

            <div className="space-y-1">
              <h3 className="text-sm font-semibold text-[#0B2035] dark:text-[#EDF2F6]">
                {t('tokenDesk.authRequiredHeading')}
              </h3>
              <p className="text-xs text-[#5A6778] dark:text-[#8EA3B8] leading-relaxed">
                {t('tokenDesk.authRequiredDesc')}
              </p>
            </div>

            <div className="pt-1">
              <Button
                id="btn-desk-signin"
                type="button"
                variant="primary"
                size="sm"
                onClick={onOpenSignIn}
                className="w-full"
              >
                {t('tokenDesk.continueWithGoogle')}
              </Button>
            </div>
          </div>
        ) : !activeSessionId ? (
          /* STATE 2: Signed in, no active token */
          <div id="token-desk-issue-token" className="space-y-4">
            <div className="p-3 rounded-lg bg-[#F8FAF7] dark:bg-[#12273D]/60 border border-[#D8E0DC] dark:border-[#1E354D] flex items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-1.5 min-w-0">
                <span className="text-[#5A6778] dark:text-[#8EA3B8] shrink-0">
                  {t('tokenDesk.verifiedCitizenLabel')}
                </span>
                <span
                  id="desk-verified-identity"
                  className="font-semibold text-[#0B2035] dark:text-[#EDF2F6] truncate"
                >
                  {currentUser.full_name || currentUser.email}
                </span>
              </div>
              <Badge variant="primary" size="xs" className="shrink-0">
                {t('tokenDesk.citizenRole')}
              </Badge>
            </div>

            <EmptyState
              compact
              title={t('tokenPanel.noActiveToken')}
              description={t('tokenPanel.noActiveTokenDesc')}
            />

            <div className="space-y-3">
              <div>
                <FieldLabel htmlFor="facility-service">
                  {t('tokenDesk.selectServiceLabel')}
                </FieldLabel>
                <Select
                  id="facility-service"
                  value={selectedServiceId}
                  onChange={(e) => onSelectService(e.target.value)}
                  disabled={services.length === 0}
                >
                  {services.length === 0 ? (
                    <option value="">{t('tokenDesk.noServicesFacility')}</option>
                  ) : (
                    services.map((svc) => (
                      <option key={svc.id} value={svc.id}>
                        {svc.name}
                      </option>
                    ))
                  )}
                </Select>
              </div>

              <div>
                <FieldLabel htmlFor="citizen-name">
                  {t('tokenDesk.participantNameLabel')}
                </FieldLabel>
                <Input
                  id="citizen-name"
                  type="text"
                  value={citizenName || ''}
                  onChange={(e) => onChangeCitizenName?.(e.target.value)}
                  placeholder={currentUser.full_name || t('tokenDesk.participantNamePlaceholder')}
                />
              </div>

              <div className="pt-1">
                <Button
                  id="btn-join-queue"
                  type="button"
                  variant="primary"
                  size="md"
                  onClick={onJoinQueue}
                  disabled={citizenLoading || (services.length === 0 && !selectedDemoServiceId)}
                  isLoading={citizenLoading}
                  loadingText={t('tokenDesk.issuingDigitalToken')}
                  className="w-full"
                >
                  {t('tokenDesk.issueDigitalTokenBtn')}
                </Button>
              </div>
            </div>
          </div>
        ) : userStatus ? (
          /* STATE 3: Active token display */
          <div id="token-desk-active-ticket" className="space-y-4">
            <div className="p-4 rounded-xl border border-[#B7DFDB] dark:border-[#1C5552] bg-[#F8FAF7] dark:bg-[#12273D]/60 space-y-3">
              <div className="flex items-start justify-between gap-2 pb-3 border-b border-[#D8E0DC] dark:border-[#1E354D]">
                <div className="min-w-0">
                  <div className="text-xs font-medium text-[#087F78] dark:text-[#2BB5AC] truncate">
                    {userStatus.service.name}
                  </div>
                  <h3 className="text-base font-semibold text-[#0B2035] dark:text-[#EDF2F6] mt-0.5 truncate">
                    {currentUser.full_name || userStatus.session.user_id || 'Citizen Participant'}
                  </h3>
                  <p className="text-[11px] font-mono text-[#5A6778] dark:text-[#8EA3B8] tabular-nums">
                    {t('tokenDesk.ref', { id: userStatus.session.id })}
                  </p>
                </div>

                <div className="shrink-0">
                  {status === 'WAITING' && (
                    <Badge variant="warning" size="sm" dot>
                      {t('tokenDesk.statusWaiting')}
                    </Badge>
                  )}
                  {status === 'CALLED' && (
                    <Badge variant="warning" size="sm" dot>
                      {passCopy.called}
                    </Badge>
                  )}
                  {status === 'IN_SERVICE' && (
                    <Badge variant="success" size="sm" dot>
                      {t('tokenDesk.statusInService')}
                    </Badge>
                  )}
                  {status === 'COMPLETED' && (
                    <Badge variant="neutral" size="sm">
                      {t('tokenDesk.statusCompleted')}
                    </Badge>
                  )}
                  {status === 'CANCELLED' && (
                    <Badge variant="danger" size="sm">
                      {t('tokenDesk.statusCancelled')}
                    </Badge>
                  )}
                  {status === 'NO_SHOW' && (
                    <Badge variant="danger" size="sm">
                      {passCopy.noShow}
                    </Badge>
                  )}
                </div>
              </div>

              {operationalStatus?.message && (
                <p className="text-xs text-[#344054] dark:text-[#C4D1DE] bg-white dark:bg-[#0D1E30] border border-[#D8E0DC] dark:border-[#1E354D] rounded-lg px-2.5 py-1.5">
                  {operationalStatus.message}
                </p>
              )}

              {/* Metrics Grid */}
              <div className="grid grid-cols-3 gap-2 text-center">
                <div className="bg-white dark:bg-[#0D1E30] p-2.5 rounded-lg border border-[#D8E0DC] dark:border-[#1E354D]">
                  <span className="text-[11px] text-[#5A6778] dark:text-[#8EA3B8] font-medium block">
                    {t('tokenDesk.yourQueuePosition')}
                  </span>
                  <div className="text-xl font-semibold text-[#087F78] dark:text-[#2BB5AC] my-0.5 tabular-nums">
                    {userStatus.position !== null ? `#${userStatus.position}` : '—'}
                  </div>
                  <span className="text-[10px] text-[#5A6778] dark:text-[#8EA3B8] block leading-tight">
                    {status === 'WAITING'
                      ? t('tokenDesk.inQueueLine')
                      : status === 'IN_SERVICE'
                        ? t('tokenDesk.currentlyServed')
                        : t('tokenDesk.lifecycleCompleted')}
                  </span>
                </div>

                <div className="bg-white dark:bg-[#0D1E30] p-2.5 rounded-lg border border-[#D8E0DC] dark:border-[#1E354D]">
                  <span className="text-[11px] text-[#5A6778] dark:text-[#8EA3B8] font-medium block">
                    {t('tokenDesk.peopleAhead')}
                  </span>
                  <div className="text-xl font-semibold text-[#0B2035] dark:text-[#EDF2F6] my-0.5 tabular-nums">
                    {userStatus.people_ahead}
                  </div>
                  <span className="text-[10px] text-[#5A6778] dark:text-[#8EA3B8] block leading-tight">
                    {userStatus.people_ahead === 0 && status === 'WAITING'
                      ? t('tokenDesk.nextInLine')
                      : t('tokenDesk.aheadOfYou')}
                  </span>
                </div>

                <div className="bg-white dark:bg-[#0D1E30] p-2.5 rounded-lg border border-[#D8E0DC] dark:border-[#1E354D]">
                  <span className="text-[11px] text-[#5A6778] dark:text-[#8EA3B8] font-medium block">
                    Wait
                  </span>
                  <div className="my-0.5 tabular-nums">
                    {userStatus.estimated_wait.is_available ? (
                      <div className="text-sm sm:text-base font-semibold text-[#0B2035] dark:text-[#EDF2F6]">
                        {userStatus.estimated_wait.lower_minutes}&ndash;
                        {userStatus.estimated_wait.upper_minutes}
                        <span className="text-[11px] font-normal text-[#5A6778]">m</span>
                      </div>
                    ) : (
                      <div className="text-xs font-medium text-[#8A5A12] dark:text-[#F0C878]">
                        Unavailable
                      </div>
                    )}
                  </div>
                  <span className="text-[10px] text-[#5A6778] dark:text-[#8EA3B8] truncate block tabular-nums">
                    {userStatus.estimated_wait.is_available
                      ? `~${userStatus.estimated_wait.expected_minutes ?? 0}m`
                      : 'Insufficient data'}
                  </span>
                </div>
              </div>

              {/* Lifecycle Timeline (full desk view) */}
              {!compact && (
                <div className="pt-2 border-t border-[#D8E0DC] dark:border-[#1E354D] space-y-2">
                  <div className="text-xs font-medium text-[#5A6778] dark:text-[#8EA3B8]">
                    Lifecycle progress
                  </div>
                  <div className="grid grid-cols-4 gap-1.5 text-center text-[11px]">
                    <div className="space-y-1">
                      <div className="h-1.5 rounded-full bg-[#087F78]" />
                      <span className="font-medium text-[#087F78] dark:text-[#2BB5AC]">
                        {t('tokenPanel.timelineIssued')}
                      </span>
                    </div>
                    <div className="space-y-1">
                      <div
                        className={`h-1.5 rounded-full ${
                          status === 'WAITING'
                            ? 'bg-[#D99B45]'
                            : status === 'IN_SERVICE' || status === 'COMPLETED'
                              ? 'bg-[#087F78]'
                              : 'bg-[#D8E0DC] dark:bg-[#1E354D]'
                        }`}
                      />
                      <span className="font-medium text-[#344054] dark:text-[#C4D1DE]">
                        {t('tokenPanel.timelineWaiting')}
                      </span>
                    </div>
                    <div className="space-y-1">
                      <div
                        className={`h-1.5 rounded-full ${
                          status === 'IN_SERVICE'
                            ? 'bg-[#079455]'
                            : status === 'COMPLETED'
                              ? 'bg-[#087F78]'
                              : 'bg-[#D8E0DC] dark:bg-[#1E354D]'
                        }`}
                      />
                      <span className="font-medium text-[#344054] dark:text-[#C4D1DE]">
                        {t('tokenPanel.timelineServing')}
                      </span>
                    </div>
                    <div className="space-y-1">
                      <div
                        className={`h-1.5 rounded-full ${
                          status === 'COMPLETED'
                            ? 'bg-[#079455]'
                            : status === 'CANCELLED'
                              ? 'bg-[#D92D20]'
                              : 'bg-[#D8E0DC] dark:bg-[#1E354D]'
                        }`}
                      />
                      <span className="font-medium text-[#344054] dark:text-[#C4D1DE]">
                        {status === 'CANCELLED' ? 'Cancelled' : t('tokenPanel.timelineCompleted')}
                      </span>
                    </div>
                  </div>
                </div>
              )}

              {compact && onViewFullDesk && (
                <Button
                  id="btn-view-full-token-desk"
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={onViewFullDesk}
                  className="w-full"
                >
                  <span>View full token desk</span>
                  <span aria-hidden="true">&rarr;</span>
                </Button>
              )}

              {/* Polling & Actions */}
              <div className="flex flex-col gap-2 pt-2 border-t border-[#D8E0DC] dark:border-[#1E354D] text-xs">
                <div className="text-[#5A6778] dark:text-[#8EA3B8] flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-[11px]">
                    <span
                      className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                        isTerminalTicket ? 'bg-[#667085]' : 'bg-[#079455]'
                      }`}
                      aria-hidden="true"
                    />
                    <span>
                      {isTerminalTicket
                        ? t('tokenDesk.sessionEndedPolling')
                        : t('tokenDesk.autoPollingActive')}
                    </span>
                  </div>

                  <Button
                    id="btn-refresh-ticket"
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={onRefreshTicket}
                    disabled={citizenLoading}
                    className="text-xs py-1 px-2.5 h-auto"
                  >
                    {t('common.refresh')}
                  </Button>
                </div>

                {!isTerminalTicket ? (
                  <Button
                    id="btn-leave-queue"
                    type="button"
                    variant="danger"
                    size="sm"
                    onClick={onCancelTicket}
                    disabled={citizenLoading}
                    className="w-full"
                  >
                    {t('tokenDesk.leaveQueueBtn')}
                  </Button>
                ) : (
                  <Button
                    id="btn-take-new-token"
                    type="button"
                    variant="primary"
                    size="sm"
                    onClick={onDismissTicket}
                    className="w-full"
                  >
                    {t('tokenDesk.takeNewTokenBtn')}
                  </Button>
                )}
              </div>
            </div>

            {(currentUser?.role === 'ADMIN' || currentUser?.role === 'OPERATOR') && children}
          </div>
        ) : (
          <div id="token-desk-loading" className="py-6 text-center space-y-3">
            <div
              className="w-6 h-6 border-2 border-[#087F78] border-t-transparent rounded-full animate-spin mx-auto"
              aria-hidden="true"
            />
            <p className="text-xs text-[#5A6778] dark:text-[#8EA3B8]">
              {t('tokenDesk.checkingTokenDetails')}
            </p>
            <Button
              id="btn-reset-session"
              type="button"
              variant="outline"
              size="sm"
              onClick={onDismissTicket}
            >
              {t('tokenDesk.resetSessionBtn')}
            </Button>
          </div>
        )}
      </div>

      <div className="text-[11px] text-[#5A6778] dark:text-[#8EA3B8] border-t border-[#D8E0DC] dark:border-[#1E354D] pt-2.5">
        QueuelessBharat digital token desk &bull; Deterministic telemetry
      </div>
    </Card>
  )
}

export default CitizenTokenDesk
