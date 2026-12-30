import type React from 'react'
import { useEffect } from 'react'
import { LiveQueueWorkspace } from '../components/partner/LiveQueueWorkspace'
import { usePartner } from '../context/PartnerContext'
import { usePortalText } from '../i18n'

export const PartnerQueuePage: React.FC = () => {
  const { pt, isHi } = usePortalText()
  const { isUnassigned } = usePartner()

  useEffect(() => {
    document.title = isHi
      ? 'लाइव कतार — पार्टनर पोर्टल — QueuelessBharat'
      : 'Live Queue — Partner Portal — QueuelessBharat'
  }, [isHi])

  if (isUnassigned) {
    return (
      <div
        id="operator-unassigned-notice"
        role="status"
        className="p-5 rounded-[10px] border border-[var(--qb-warn-line)] bg-[var(--qb-warn-bg)] text-[var(--qb-warn-ink)] space-y-1.5"
      >
        <h1 className="text-[15px] font-semibold">{pt('No Service Desk Assigned')}</h1>
        <p className="text-[13px]">
          {pt('Your operator account has no active facility membership or service desk assignment yet. Contact a System Administrator to assign your counter.')}
        </p>
      </div>
    )
  }

  return <LiveQueueWorkspace />
}

export default PartnerQueuePage
