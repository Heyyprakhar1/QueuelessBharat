import type React from 'react'
import { AdminWorkspace } from '../components/AdminWorkspace'
import { useAppState } from '../context/AppStateContext'

export const ControlOverviewPage: React.FC = () => {
  const {
    currentUser,
    cities,
    facilities,
    selectedCity,
    handleSelectCity,
    reloadFacilities,
    loadGlobalCatalog,
  } = useAppState()

  if (!currentUser) return null

  return (
    <AdminWorkspace
      currentUser={currentUser}
      cities={cities}
      facilities={facilities}
      selectedCity={selectedCity}
      onSelectCity={handleSelectCity}
      onRefreshData={() => {
        reloadFacilities()
        void loadGlobalCatalog()
      }}
    />
  )
}

export default ControlOverviewPage
