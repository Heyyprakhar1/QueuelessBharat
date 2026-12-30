import { useState } from 'react'
import type React from 'react'
import { useLanguage } from '../i18n'
import type { User } from '../types/auth'
import type {
  OperatorDeskResponse,
  QueueSession,
  Service,
  UserQueueStatusResponse,
} from '../types/queue'
import { Alert, Badge, Button, Card, Dialog, EmptyState, Select } from './ui'

interface OperatorDeskProps {
  currentUser: User | null
  deskData?: OperatorDeskResponse | null
  userStatus?: UserQueueStatusResponse | null
  services?: Service[]
  selectedServiceId?: string
  onSelectService?: (serviceId: string) => void
  citizenLoading?: boolean
  operatorMessage: string | null
  operatorIsError: boolean
  onCallNext?: () => void
  onRecall?: (sessionId?: string) => void
  onNoShow?: (sessionId?: string) => void
  onStartService: (sessionId?: string) => void
  onCompleteService: (sessionId?: string) => void
  onRefreshStatus: () => void
}

export const OperatorDesk: React.FC<OperatorDeskProps> = ({
  currentUser,
  deskData,
  userStatus,
  services,
  selectedServiceId,
  onSelectService,
  citizenLoading = false,
  operatorMessage,
  operatorIsError,
  onCallNext,
  onRecall,
  onNoShow,
  onStartService,
  onCompleteService,
  onRefreshStatus,
}) => {
  const { language, t } = useLanguage()
  const isHi = language === 'hi'
  const [confirmNoShowOpen, setConfirmNoShowOpen] = useState(false)
  const isOperatorOrAdmin =
    currentUser?.role === 'OPERATOR' || currentUser?.role === 'ADMIN'

  const activeSession: QueueSession | null =
    deskData?.my_active_session ||
    deskData?.active_session ||
    (userStatus?.session.status === 'IN_SERVICE' || userStatus?.session.status === 'CALLED'
      ? userStatus.session
      : null)

  const activeSessionsList: QueueSession[] = deskData?.active_sessions || (activeSession ? [activeSession] : [])

  const waitingSessions: QueueSession[] =
    deskData?.waiting_sessions ||
    (userStatus?.session.status === 'WAITING' ? [userStatus.session] : [])

  const nextWaitingSession: QueueSession | null =
    waitingSessions.length > 0 ? waitingSessions[0] : null

  const canStartService =
    isOperatorOrAdmin &&
    !citizenLoading &&
    (activeSession?.status === 'CALLED' ||
      (!activeSession && Boolean(nextWaitingSession || userStatus?.session.status === 'WAITING')))

  const canCompleteService =
    isOperatorOrAdmin &&
    !citizenLoading &&
    Boolean(activeSession?.status === 'IN_SERVICE' || userStatus?.session.status === 'IN_SERVICE')

  const activeServiceTitle =
    deskData?.service?.name ||
    userStatus?.service?.name ||
    services?.find((s) => s.id === (selectedServiceId || currentUser?.assigned_service_id))?.name ||
    'Assigned Service Counter'

  return (
    <Card className="space-y-5 min-w-0 overflow-hidden">
      {/* Header with Role & Assignment */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 pb-4 border-b border-[#D8E0DC] dark:border-[#1E354D]">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-base font-semibold text-[#0B2035] dark:text-[#EDF2F6]">
              {t('operator.heading')}
            </h2>
            <Badge
              id="operator-role-indicator"
              variant={isOperatorOrAdmin ? 'success' : 'warning'}
              size="xs"
              dot
            >
              {isOperatorOrAdmin
                ? t('operator.authorized', { role: currentUser?.role || '' })
                : t('operator.restricted', { role: currentUser?.role || 'Unauthenticated' })}
            </Badge>
          </div>
          <div className="text-xs text-[#5A6778] dark:text-[#8EA3B8] flex flex-wrap items-center gap-1.5">
            <span>{isHi ? 'डेस्क सेवा:' : 'Desk service:'}</span>
            <strong className="text-[#087F78] dark:text-[#2BB5AC] font-semibold">
              {activeServiceTitle}
            </strong>
          </div>
        </div>

        <span className="text-xs text-[#5A6778] dark:text-[#8EA3B8]">
          {t('operator.advancesNotice')}
        </span>
      </div>

      {/* Service Selector for Admins / Unassigned */}
      {!currentUser?.assigned_service_id && services && services.length > 0 && onSelectService && (
        <div className="p-3 rounded-lg bg-[#F8FAF7] dark:bg-[#12273D]/60 border border-[#D8E0DC] dark:border-[#1E354D] flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
          <label
            htmlFor="operator-service-select"
            className="font-medium text-[#344054] dark:text-[#C4D1DE] shrink-0"
          >
            {isHi ? 'सक्रिय सेवा डेस्क' : 'Active service desk'}
          </label>
          <Select
            id="operator-service-select"
            value={selectedServiceId || ''}
            onChange={(e) => onSelectService(e.target.value)}
            className="sm:max-w-sm text-xs py-1.5"
          >
            {services.map((svc) => (
              <option key={svc.id} value={svc.id}>
                {svc.name}
              </option>
            ))}
          </Select>
        </div>
      )}

      {/* Current Counter Status */}
      <div className="p-4 sm:p-5 rounded-xl border border-[#D8E0DC] dark:border-[#1E354D] bg-[#F8FAF7] dark:bg-[#12273D]/60 space-y-2.5">
        <div className="text-xs font-medium text-[#5A6778] dark:text-[#8EA3B8]">
          {isHi ? 'वर्तमान काउंटर स्थिति' : 'Current counter status'}
        </div>
        {activeSession ? (
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Badge
                variant={activeSession.status === 'CALLED' ? 'warning' : 'success'}
                size="sm"
                dot
              >
                {activeSession.status === 'CALLED'
                  ? isHi ? 'काउंटर आरक्षित: बुलाया गया' : 'COUNTER RESERVED: CALLED'
                  : isHi ? 'काउंटर सक्रिय: सेवा में' : 'COUNTER ACTIVE: IN SERVICE'}
              </Badge>
              <span className="text-xs text-[#5A6778] dark:text-[#8EA3B8]">
                {activeSession.counter_name ||
                  (activeSession.status === 'CALLED'
                    ? isHi ? 'आगमन की प्रतीक्षा' : 'Awaiting arrival'
                    : isHi ? 'अभी सेवा जारी' : 'Serving now')}
              </span>
            </div>
            <div className="flex items-baseline justify-between gap-2">
              <div className="text-base font-semibold text-[#0B2035] dark:text-[#EDF2F6] truncate">
                {activeSession.user_id || (isHi ? 'नागरिक आगंतुक' : 'Citizen Participant')}
              </div>
              <div className="font-mono text-sm font-semibold text-[#087F78] dark:text-[#2BB5AC] tabular-nums shrink-0">
                {activeSession.token_code || `TK-${activeSession.id.slice(0, 6).toUpperCase()}`}
              </div>
            </div>
            <div className="text-[11px] font-mono text-[#5A6778] dark:text-[#8EA3B8] tabular-nums">
              {isHi ? 'सत्र संदर्भ:' : 'Session ref:'} {activeSession.id}
            </div>
          </div>
        ) : (
          <div className="space-y-1">
            <p className="text-sm font-medium text-[#0B2035] dark:text-[#EDF2F6]">
              {t('operator.noParticipantTitle')}
            </p>
            <p className="text-xs text-[#5A6778] dark:text-[#8EA3B8]">
              {t('operator.noParticipantDesc')}
            </p>
          </div>
        )}
        {activeSessionsList.length > 1 && (
          <div className="pt-2 border-t border-[#D8E0DC] dark:border-[#1E354D] space-y-1.5">
            <div className="text-[11px] font-medium text-[#5A6778] dark:text-[#8EA3B8]">
              {isHi
                ? `अन्य सक्रिय काउंटर (${activeSessionsList.length})`
                : `Other active counters (${activeSessionsList.length})`}
            </div>
            <div className="flex flex-wrap gap-1.5">
              {activeSessionsList.map((s) => (
                <span
                  key={s.id}
                  className="text-[11px] font-mono px-2 py-0.5 rounded bg-white dark:bg-[#0D1E30] border border-[#D8E0DC] dark:border-[#1E354D] tabular-nums"
                >
                  {s.token_code || s.id.slice(0, 6).toUpperCase()} ·{' '}
                  {s.counter_name || (isHi ? 'काउंटर' : 'Counter')} · {s.status}
                </span>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Waiting Queue */}
      {(deskData || waitingSessions.length > 0) && (
        <div className="space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-medium text-[#344054] dark:text-[#C4D1DE]">
            <span className="tabular-nums">
              {isHi
                ? `कतार में प्रतीक्षारत (${waitingSessions.length})`
                : `Waiting in queue (${waitingSessions.length})`}
            </span>
            {waitingSessions.length > 0 && (
              <span className="text-[#5A6778] dark:text-[#8EA3B8]">
                {isHi ? 'अगला:' : 'Next:'}{' '}
                {nextWaitingSession?.user_id || (isHi ? 'नागरिक' : 'Citizen')}
              </span>
            )}
          </div>

          {waitingSessions.length === 0 ? (
            <EmptyState
              compact
              title={isHi ? 'कोई नागरिक प्रतीक्षा में नहीं है' : 'No citizens waiting'}
              description={
                isHi
                  ? 'इस सेवा के लिए अभी कोई नागरिक लाइन में प्रतीक्षा नहीं कर रहा है।'
                  : 'No citizens currently waiting in line for this service.'
              }
            />
          ) : (
            <div
              id="operator-waiting-queue-list"
              className="space-y-2 max-h-64 overflow-y-auto pr-1"
            >
              {waitingSessions.map((session, idx) => {
                const position = session.position ?? idx + 1
                const tokenDisplay =
                  session.token_code || `TK-${session.id.slice(0, 6).toUpperCase()}`
                return (
                  <div
                    key={session.id}
                    className="p-2.5 rounded-lg bg-white dark:bg-[#0D1E30] border border-[#D8E0DC] dark:border-[#1E354D] flex items-center justify-between gap-2 text-xs"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="font-mono font-semibold text-xs text-[#087F78] dark:text-[#2BB5AC] bg-[#E6F4F2] dark:bg-[#0D3333] px-1.5 py-0.5 rounded border border-[#B7DFDB] dark:border-[#1C5552] shrink-0 tabular-nums">
                        {tokenDisplay}
                      </span>
                      <span className="text-[11px] text-[#5A6778] dark:text-[#8EA3B8] shrink-0 tabular-nums">
                        {isHi ? `क्रम #${position}` : `Pos #${position}`}
                      </span>
                      <span className="font-medium text-[#0B2035] dark:text-[#EDF2F6] truncate">
                        {session.user_id || (isHi ? 'नागरिक आगंतुक' : 'Citizen Participant')}
                      </span>
                      <span className="text-[11px] font-mono text-[#5A6778] dark:text-[#8EA3B8] truncate hidden sm:inline tabular-nums">
                        ({session.id.slice(0, 8)})
                      </span>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <Badge variant="warning" size="xs">
                        WAITING
                      </Badge>
                      {isOperatorOrAdmin && !activeSession && idx === 0 && (
                        <Button
                          type="button"
                          variant="success"
                          size="sm"
                          onClick={() => onStartService(session.id)}
                          disabled={citizenLoading}
                          className="text-[11px] py-1 px-2.5 h-auto"
                        >
                          {isHi ? 'अंदर बुलाएँ' : 'Call in'}
                        </Button>
                      )}
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </div>
      )}

      {/* Action Controls */}
      <div className="flex flex-wrap items-center gap-2.5 pt-1">
        {onCallNext && (
          <Button
            id="btn-operator-call-next"
            type="button"
            variant="outline"
            size="sm"
            onClick={onCallNext}
            disabled={
              !isOperatorOrAdmin ||
              citizenLoading ||
              Boolean(activeSession) ||
              waitingSessions.length === 0
            }
          >
            {isHi ? 'अगले को बुलाएँ' : 'Call next'}
          </Button>
        )}
        <Button
          id="btn-operator-start"
          type="button"
          variant="success"
          size="sm"
          onClick={() =>
            onStartService(
              activeSession?.status === 'CALLED' ? activeSession.id : nextWaitingSession?.id
            )
          }
          disabled={!canStartService}
          title={
            !isOperatorOrAdmin
              ? t('operator.restricted', { role: currentUser?.role || 'Unauthenticated' })
              : undefined
          }
        >
          {activeSession?.status === 'CALLED'
            ? isHi ? 'सेवा शुरू करें' : 'Start service'
            : t('operator.callIntoService')}
        </Button>
        {onRecall && activeSession?.status === 'CALLED' && (
          <Button
            id="btn-operator-recall"
            type="button"
            variant="outline"
            size="sm"
            onClick={() => onRecall(activeSession.id)}
            disabled={!isOperatorOrAdmin || citizenLoading}
          >
            {isHi ? 'कतार में लौटाएँ' : 'Return to queue'}
          </Button>
        )}
        {onNoShow && activeSession?.status === 'CALLED' && (
          <Button
            id="btn-operator-no-show"
            type="button"
            variant="danger"
            size="sm"
            onClick={() => setConfirmNoShowOpen(true)}
            disabled={!isOperatorOrAdmin || citizenLoading}
          >
            {isHi ? 'अनुपस्थित चिह्नित करें' : 'Mark no-show'}
          </Button>
        )}
        <Button
          id="btn-operator-complete"
          type="button"
          variant="primary"
          size="sm"
          onClick={() => onCompleteService(activeSession?.id)}
          disabled={!canCompleteService}
          title={
            !isOperatorOrAdmin
              ? t('operator.restricted', { role: currentUser?.role || 'Unauthenticated' })
              : undefined
          }
        >
          {t('operator.finishService')}
        </Button>
        <Button
          id="btn-operator-refresh"
          type="button"
          variant="outline"
          size="sm"
          onClick={onRefreshStatus}
          disabled={citizenLoading}
        >
          {t('operator.manualRefresh')}
        </Button>
      </div>

      {operatorMessage && (
        <Alert id="operator-message" variant={operatorIsError ? 'error' : 'success'}>
          {operatorMessage}
        </Alert>
      )}

      {/* Explicit operator confirmation before marking terminal NO_SHOW */}
      {onNoShow && activeSession?.status === 'CALLED' && (
        <Dialog
          isOpen={confirmNoShowOpen}
          onClose={() => setConfirmNoShowOpen(false)}
          titleId="operator-no-show-dialog-title"
          maxWidthClass="max-w-sm"
        >
          <div className="p-6 space-y-4">
            <h3
              id="operator-no-show-dialog-title"
              className="text-base font-semibold text-[#0B2035] dark:text-[#EDF2F6]"
            >
              {isHi ? (
                <>
                  क्या{' '}
                  <span className="font-mono text-[#087F78] dark:text-[#2BB5AC]">
                    {activeSession.token_code || activeSession.id.slice(0, 6).toUpperCase()}
                  </span>{' '}
                  के लिए अनुपस्थिति (नो-शो) की पुष्टि करें?
                </>
              ) : (
                <>
                  Confirm no-show for{' '}
                  <span className="font-mono text-[#087F78] dark:text-[#2BB5AC]">
                    {activeSession.token_code || activeSession.id.slice(0, 6).toUpperCase()}
                  </span>
                  ?
                </>
              )}
            </h3>
            <p className="text-xs text-[#5A6778] dark:text-[#8EA3B8] leading-relaxed">
              {isHi
                ? 'यह अंतिम कार्रवाई है और काउंटर तुरंत मुक्त हो जाता है। केवल यह जाँचने के बाद पुष्टि करें कि आगंतुक काउंटर पर नहीं पहुँचे।'
                : 'This is a terminal action and releases the counter immediately. Confirm only after verifying the participant did not arrive at the counter.'}
            </p>
            <div className="flex flex-col-reverse sm:flex-row justify-end gap-2 pt-1">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setConfirmNoShowOpen(false)}
              >
                {isHi ? 'बुलाया हुआ रखें' : 'Keep called'}
              </Button>
              <Button
                id="btn-confirm-operator-no-show"
                type="button"
                variant="danger"
                size="sm"
                disabled={citizenLoading}
                onClick={() => {
                  setConfirmNoShowOpen(false)
                  onNoShow(activeSession.id)
                }}
              >
                {isHi ? 'अनुपस्थिति की पुष्टि करें' : 'Confirm no-show'}
              </Button>
            </div>
          </div>
        </Dialog>
      )}
    </Card>
  )
}

export default OperatorDesk
