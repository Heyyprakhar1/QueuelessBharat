import type React from 'react'
import { Alert } from '../components/ui'
import { OperatorDesk } from '../components/OperatorDesk'
import { useAppState } from '../context/AppStateContext'

export const PartnerDeskPage: React.FC = () => {
  const {
    currentUser,
    deskData,
    userStatus,
    services,
    selectedServiceId,
    handleSelectService,
    citizenLoading,
    operatorMessage,
    operatorIsError,
    handleOperatorCallNext,
    handleOperatorRecall,
    handleOperatorNoShow,
    handleOperatorStart,
    handleOperatorComplete,
    loadOperatorDesk,
  } = useAppState()

  const isUnassignedOperator =
    currentUser?.role === 'OPERATOR' && !currentUser.assigned_service_id

  if (isUnassignedOperator) {
    return (
      <Alert id="operator-unassigned-notice" variant="warning" title="No Service Desk Assigned">
        Your operator account is active, but no service desk counter has been assigned yet.
        Please contact a System Administrator to assign your counter before managing queues.
      </Alert>
    )
  }

  return (
    <OperatorDesk
      currentUser={currentUser}
      deskData={deskData}
      userStatus={userStatus}
      services={services}
      selectedServiceId={selectedServiceId}
      onSelectService={(svcId) => {
        handleSelectService(svcId)
        void loadOperatorDesk(svcId)
      }}
      citizenLoading={citizenLoading}
      operatorMessage={operatorMessage}
      operatorIsError={operatorIsError}
      onCallNext={() => void handleOperatorCallNext()}
      onRecall={(sid) => void handleOperatorRecall(sid)}
      onNoShow={(sid) => void handleOperatorNoShow(sid)}
      onStartService={(sid) => void handleOperatorStart(sid)}
      onCompleteService={(sid) => void handleOperatorComplete(sid)}
      onRefreshStatus={() => void loadOperatorDesk()}
    />
  )
}

export default PartnerDeskPage
