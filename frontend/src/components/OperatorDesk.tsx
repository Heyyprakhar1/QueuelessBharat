import type React from 'react'
import { useLanguage } from '../i18n'
import type { User } from '../types/auth'
import type {
  OperatorDeskResponse,
  QueueSession,
  Service,
  UserQueueStatusResponse,
} from '../types/queue'
import { Alert, Badge, Button, Card, EmptyState, Select } from './ui'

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
  onStartService,
  onCompleteService,
  onRefreshStatus,
}) => {
  const { t } = useLanguage()
  const isOperatorOrAdmin =
    currentUser?.role === 'OPERATOR' || currentUser?.role === 'ADMIN'

  const activeSession: QueueSession | null =
    deskData?.active_session ||
    (userStatus?.session.status === 'IN_SERVICE' ? userStatus.session : null)

  const waitingSessions: QueueSession[] =
    deskData?.waiting_sessions ||
    (userStatus?.session.status === 'WAITING' ? [userStatus.session] : [])

  const nextWaitingSession: QueueSession | null =
    waitingSessions.length > 0 ? waitingSessions[0] : null

  const canStartService =
    isOperatorOrAdmin &&
    !citizenLoading &&
    !activeSession &&
    Boolean(nextWaitingSession || userStatus?.session.status === 'WAITING')

  const canCompleteService =
    isOperatorOrAdmin &&
    !citizenLoading &&
    Boolean(activeSession || userStatus?.session.status === 'IN_SERVICE')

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
            <span>Desk service:</span>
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
            Active service desk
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
          Current counter status
        </div>
        {activeSession ? (
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Badge variant="success" size="sm" dot>
                COUNTER ACTIVE: IN SERVICE
              </Badge>
              <span className="text-xs text-[#5A6778] dark:text-[#8EA3B8]">Serving now</span>
            </div>
            <div className="flex items-baseline justify-between gap-2">
              <div className="text-base font-semibold text-[#0B2035] dark:text-[#EDF2F6] truncate">
                {activeSession.user_id || 'Citizen Participant'}
              </div>
              <div className="font-mono text-xs font-semibold text-[#087F78] dark:text-[#2BB5AC] tabular-nums shrink-0">
                {activeSession.position
                  ? `#Q-${String(activeSession.position).padStart(3, '0')}`
                  : `TK-${activeSession.id.slice(0, 6).toUpperCase()}`}
              </div>
            </div>
            <div className="text-[11px] font-mono text-[#5A6778] dark:text-[#8EA3B8] tabular-nums">
              Session ref: {activeSession.id}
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
      </div>

      {/* Waiting Queue */}
      {(deskData || waitingSessions.length > 0) && (
        <div className="space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-medium text-[#344054] dark:text-[#C4D1DE]">
            <span className="tabular-nums">Waiting in queue ({waitingSessions.length})</span>
            {waitingSessions.length > 0 && (
              <span className="text-[#5A6778] dark:text-[#8EA3B8]">
                Next: {nextWaitingSession?.user_id || 'Citizen'}
              </span>
            )}
          </div>

          {waitingSessions.length === 0 ? (
            <EmptyState
              compact
              title="No citizens waiting"
              description="No citizens currently waiting in line for this service."
            />
          ) : (
            <div
              id="operator-waiting-queue-list"
              className="space-y-2 max-h-64 overflow-y-auto pr-1"
            >
              {waitingSessions.map((session, idx) => {
                const position = session.position ?? idx + 1
                const tokenDisplay = `#Q-${String(position).padStart(3, '0')}`
                return (
                  <div
                    key={session.id}
                    className="p-2.5 rounded-lg bg-white dark:bg-[#0D1E30] border border-[#D8E0DC] dark:border-[#1E354D] flex items-center justify-between gap-2 text-xs"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="font-mono font-semibold text-xs text-[#087F78] dark:text-[#2BB5AC] bg-[#E6F4F2] dark:bg-[#0D3333] px-1.5 py-0.5 rounded border border-[#B7DFDB] dark:border-[#1C5552] shrink-0 tabular-nums">
                        {tokenDisplay}
                      </span>
                      <span className="font-medium text-[#0B2035] dark:text-[#EDF2F6] truncate">
                        {session.user_id || 'Citizen Participant'}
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
                          Call in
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
        <Button
          id="btn-operator-start"
          type="button"
          variant="success"
          size="sm"
          onClick={() => onStartService(nextWaitingSession?.id)}
          disabled={!canStartService}
          title={
            !isOperatorOrAdmin
              ? t('operator.restricted', { role: currentUser?.role || 'Unauthenticated' })
              : undefined
          }
        >
          {t('operator.callIntoService')}
        </Button>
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
    </Card>
  )
}

export default OperatorDesk
