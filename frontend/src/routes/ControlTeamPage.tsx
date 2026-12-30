import type React from 'react'
import { WORKSPACE_COPY, useLanguage, usePortalText } from '../i18n'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { activateUser, createPrivilegedUser, listUsers } from '../api/auth'
import { fetchServices } from '../api/queue'
import {
  CtrlBadge,
  CtrlIcon,
  ctrlBtn,
  ctrlBtnPrimary,
  ctrlBtnSm,
  ctrlInput,
  ctrlSelect,
  Panel,
  SectionEmpty,
  SectionError,
  SectionLoading,
} from '../components/control/ControlPrimitives'
import { Dialog } from '../components/ui'
import { useAppState } from '../context/AppStateContext'
import { useControlToast } from '../context/ControlToastContext'
import type { User, UserRole } from '../types/auth'
import type { Service } from '../types/queue'

export const ControlTeamPage: React.FC = () => {
  const { language } = useLanguage()
  const { pt, isHi } = usePortalText()
  const wc = WORKSPACE_COPY[language].control.pages
  const { facilities } = useAppState()
  const { notify } = useControlToast()

  const [users, setUsers] = useState<User[]>([])
  const [loadingUsers, setLoadingUsers] = useState(true)
  const [userError, setUserError] = useState<string | null>(null)
  const [successMessage, setSuccessMessage] = useState<string | null>(null)
  const [filterPendingOnly, setFilterPendingOnly] = useState(false)

  const [services, setServices] = useState<Service[]>([])
  const [inlineSelectedService, setInlineSelectedService] = useState<Record<string, string>>({})

  const [approvingUser, setApprovingUser] = useState<User | null>(null)
  const [modalServiceId, setModalServiceId] = useState<string>('')
  const [modalError, setModalError] = useState<string | null>(null)
  const [isApproving, setIsApproving] = useState<boolean>(false)

  const [showProvisionForm, setShowProvisionForm] = useState(false)
  const [newEmail, setNewEmail] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [newFullName, setNewFullName] = useState('')
  const [newRole, setNewRole] = useState<UserRole>('OPERATOR')
  const [provisionServiceId, setProvisionServiceId] = useState<string>('')
  const [isProvisioning, setIsProvisioning] = useState(false)

  const loadServices = useCallback(async () => {
    try {
      const data = await fetchServices()
      setServices(data)
    } catch {
      // Best-effort service catalog load
    }
  }, [])

  const loadUsers = useCallback(async () => {
    setLoadingUsers(true)
    setUserError(null)
    try {
      const data = await listUsers()
      setUsers(data)
    } catch (err: unknown) {
      setUserError(err instanceof Error ? err.message : 'Failed to fetch users')
    } finally {
      setLoadingUsers(false)
    }
  }, [])

  useEffect(() => {
    document.title = isHi
      ? 'स्टाफ़ और टीम — कंट्रोल सेंटर — QueuelessBharat'
      : 'Team & Staff — Startup Control Center — QueuelessBharat'
  }, [isHi])

  useEffect(() => {
    void loadUsers()
    void loadServices()
  }, [loadUsers, loadServices])

  const openApprovalModal = (user: User) => {
    setUserError(null)
    setApprovingUser(user)
    setModalServiceId(inlineSelectedService[user.id] || '')
    setModalError(null)
  }

  const handleConfirmApproval = async () => {
    if (!approvingUser) return
    if (approvingUser.role === 'OPERATOR' && !modalServiceId) {
      setModalError('Please select a valid service desk before approving this operator.')
      return
    }
    setIsApproving(true)
    setModalError(null)
    setUserError(null)
    try {
      await activateUser(approvingUser.id, modalServiceId || null)
      const targetService = services.find((s) => s.id === modalServiceId)
      const serviceName = targetService ? targetService.name : 'assigned desk'
      const msg = `Operator ${approvingUser.full_name || approvingUser.email} successfully approved and assigned to ${serviceName}.`
      setSuccessMessage(msg)
      notify(msg)
      setApprovingUser(null)
      setModalServiceId('')
      await loadUsers()
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to activate user'
      setModalError(msg)
      setUserError(msg)
    } finally {
      setIsApproving(false)
    }
  }

  const handleProvision = async (e: React.FormEvent) => {
    e.preventDefault()
    setIsProvisioning(true)
    setUserError(null)
    try {
      await createPrivilegedUser({
        email: newEmail,
        password: newPassword,
        full_name: newFullName,
        role: newRole,
        assigned_service_id:
          newRole === 'OPERATOR' && provisionServiceId ? provisionServiceId : undefined,
      })
      const msg = 'Staff account provisioned successfully.'
      setSuccessMessage(msg)
      notify(msg)
      setNewEmail('')
      setNewPassword('')
      setNewFullName('')
      setNewRole('OPERATOR')
      setProvisionServiceId('')
      setShowProvisionForm(false)
      await loadUsers()
    } catch (err: unknown) {
      setUserError(err instanceof Error ? err.message : 'Failed to provision user')
    } finally {
      setIsProvisioning(false)
    }
  }

  const pendingCount = users.filter((u) => !u.is_active).length
  const displayedUsers = filterPendingOnly ? users.filter((u) => !u.is_active) : users

  const facilityLookup = useMemo(() => {
    const map = new Map<string, string>()
    facilities.forEach((f) => map.set(f.id, f.name))
    return map
  }, [facilities])

  const serviceLookup = useMemo(() => {
    const map = new Map<string, string>()
    services.forEach((s) => map.set(s.id, s.name))
    return map
  }, [services])

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <div className="flex items-center gap-2.5">
            <h1 className="font-display text-[22px] font-semibold tracking-[-0.025em] text-[var(--qb-text)]">
              {wc.teamTitle}
            </h1>
            {pendingCount > 0 && (
              <CtrlBadge tone="warn">
                {isHi ? `${pendingCount} लंबित` : `${pendingCount} pending`}
              </CtrlBadge>
            )}
          </div>
          <p className="text-[13px] text-[var(--qb-text-muted)] mt-0.5">
            {wc.teamSubtitle}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setFilterPendingOnly((prev) => !prev)}
            className={ctrlBtn}
          >
            {filterPendingOnly
              ? isHi ? 'केवल लंबित दिख रहे हैं' : 'Showing pending only'
              : isHi ? `लंबित दिखाएँ (${pendingCount})` : `Show pending (${pendingCount})`}
          </button>
          <button
            type="button"
            onClick={() => setShowProvisionForm((prev) => !prev)}
            className={ctrlBtnPrimary}
          >
            {showProvisionForm ? pt('Cancel') : isHi ? 'स्टाफ़ खाता बनाएँ' : 'Provision Staff'}
          </button>
        </div>
      </div>

      {successMessage && (
        <div
          id="admin-success-banner"
          role="status"
          className="px-4 py-3 rounded-lg bg-[var(--qb-ok-bg)] border border-[var(--qb-ok-line)] text-[var(--qb-ok-ink)] text-[13px]"
        >
          {successMessage}
        </div>
      )}
      {userError && (
        <div
          id="admin-error-banner"
          role="alert"
          className="px-4 py-3 rounded-lg bg-[var(--qb-err-bg)] border border-[var(--qb-err-line)] text-[var(--qb-err-ink)] text-[13px]"
        >
          {userError}
        </div>
      )}

      {showProvisionForm && (
        <Panel>
          <form onSubmit={(e) => void handleProvision(e)}>
            <div className="px-4 py-3 border-b border-[var(--qb-border)] flex items-center justify-between gap-2">
              <h2 className="text-[13.5px] font-semibold">{pt('Provision Staff Account')}</h2>
              <CtrlBadge tone="neutral">{pt('Admin accounts cannot be provisioned here')}</CtrlBadge>
            </div>
            <div className="p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
              <div className="space-y-1">
                <label htmlFor="provision-full-name" className="block text-xs font-semibold">
                  {pt('Full name *')}
                </label>
                <input
                  id="provision-full-name"
                  type="text"
                  required
                  value={newFullName}
                  onChange={(e) => setNewFullName(e.target.value)}
                  placeholder={isHi ? 'उदा. अधिकारी शर्मा' : 'e.g. Officer Sharma'}
                  className={ctrlInput}
                />
              </div>
              <div className="space-y-1">
                <label htmlFor="provision-email" className="block text-xs font-semibold">
                  {pt('Staff email *')}
                </label>
                <input
                  id="provision-email"
                  type="email"
                  required
                  value={newEmail}
                  onChange={(e) => setNewEmail(e.target.value)}
                  placeholder="officer@example.org"
                  className={ctrlInput}
                />
              </div>
              <div className="space-y-1">
                <label htmlFor="provision-password" className="block text-xs font-semibold">
                  {pt('Password (min 8 chars) *')}
                </label>
                <input
                  id="provision-password"
                  type="password"
                  required
                  minLength={8}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="••••••••"
                  className={ctrlInput}
                />
              </div>
              <div className="space-y-1">
                <label htmlFor="provision-role" className="block text-xs font-semibold">
                  {pt('Role *')}
                </label>
                <select
                  id="provision-role"
                  value={newRole}
                  onChange={(e) => setNewRole(e.target.value as UserRole)}
                  className={`${ctrlSelect} w-full h-[38px]`}
                >
                  <option value="OPERATOR">OPERATOR</option>
                  <option value="CITIZEN">CITIZEN</option>
                </select>
              </div>
              {newRole === 'OPERATOR' && (
                <div className="sm:col-span-2 lg:col-span-4 space-y-1">
                  <label htmlFor="provision-service-desk" className="block text-xs font-semibold">
                    {pt('Assigned service desk counter')}
                  </label>
                  <select
                    id="provision-service-desk"
                    value={provisionServiceId}
                    onChange={(e) => setProvisionServiceId(e.target.value)}
                    className={`${ctrlSelect} w-full h-[38px]`}
                  >
                    <option value="">{pt('-- Select service desk (optional) --')}</option>
                    {services.map((svc) => (
                      <option key={svc.id} value={svc.id}>
                        {svc.name} ({facilityLookup.get(svc.location_id) || pt('Facility')})
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>
            <div className="px-4 py-3 border-t border-[var(--qb-border)] bg-[var(--qb-surface-subtle)]/40 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowProvisionForm(false)}
                className={ctrlBtn}
              >
                {pt('Cancel')}
              </button>
              <button type="submit" disabled={isProvisioning} className={ctrlBtnPrimary}>
                {isProvisioning ? (isHi ? 'बन रहा है…' : 'Creating…') : isHi ? 'स्टाफ़ खाता बनाएँ' : 'Provision staff account'}
              </button>
            </div>
          </form>
        </Panel>
      )}

      <Panel>
        <div className="px-4 py-3 border-b border-[var(--qb-border)] flex items-center justify-between gap-2">
          <h2 className="text-[13.5px] font-semibold">
            {isHi ? 'खाते' : 'Accounts'}{' '}
            <span className="font-mono-num text-[var(--qb-text-muted)] font-normal">
              ({displayedUsers.length})
            </span>
          </h2>
          <button type="button" onClick={() => void loadUsers()} className={ctrlBtnSm}>
            {pt('Refresh')}
          </button>
        </div>

        {loadingUsers ? (
          <SectionLoading label={pt('Loading staff accounts')} rows={4} />
        ) : userError && users.length === 0 ? (
          <SectionError
            title={isHi ? 'स्टाफ़ खाते लोड नहीं हो सके' : 'Unable to load staff accounts'}
            message={userError}
            onRetry={() => void loadUsers()}
          />
        ) : displayedUsers.length === 0 ? (
          <SectionEmpty
            title={isHi ? 'कोई मिलता-जुलता खाता नहीं मिला' : 'No matching accounts'}
            description={
              filterPendingOnly
                ? isHi ? 'सभी स्टाफ़ अनुरोधों की समीक्षा हो चुकी है।' : 'All staff requests have been reviewed.'
                : isHi ? 'कोई स्टाफ़ या उपयोगकर्ता खाता नहीं मिला।' : 'No staff or user accounts found.'
            }
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-[13px] border-collapse">
              <thead>
                <tr className="bg-[var(--qb-surface-subtle)]/50 border-b border-[var(--qb-border)] text-left text-[11.5px] font-semibold text-[var(--qb-text-muted)]">
                  <th className="px-4 py-2.5">{pt('User')}</th>
                  <th className="px-4 py-2.5">{pt('Email')}</th>
                  <th className="px-4 py-2.5">{pt('Role')}</th>
                  <th className="px-4 py-2.5">{pt('Status')}</th>
                  <th className="px-4 py-2.5">{pt('Assigned service desk')}</th>
                  <th className="px-4 py-2.5 text-right">{pt('Action')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--qb-border)]">
                {displayedUsers.map((u) => (
                  <tr
                    key={u.id}
                    className="hover:bg-[var(--qb-surface-subtle)]/35 transition-colors"
                  >
                    <td className="px-4 py-3 font-medium text-[var(--qb-text)] whitespace-nowrap">
                      {u.full_name?.trim() ||
                        (u.role === 'OPERATOR'
                          ? pt('Operator')
                          : u.role === 'ADMIN'
                            ? isHi ? 'प्रशासक' : 'Administrator'
                            : '—')}
                    </td>
                    <td className="px-4 py-3 font-mono-num text-[12px] text-[var(--qb-text-secondary)]">
                      {u.email}
                    </td>
                    <td className="px-4 py-3">
                      <CtrlBadge
                        tone={
                          u.role === 'ADMIN'
                            ? 'accent'
                            : u.role === 'OPERATOR'
                              ? 'info'
                              : 'neutral'
                        }
                      >
                        {u.role}
                      </CtrlBadge>
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      {u.is_active ? (
                        <CtrlBadge tone="ok">{pt('Active')}</CtrlBadge>
                      ) : (
                        <CtrlBadge tone="warn">{isHi ? 'मंजूरी लंबित' : 'Pending Approval'}</CtrlBadge>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      {u.assigned_service_id ? (
                        <span className="font-medium text-[var(--qb-text)]">
                          {serviceLookup.get(u.assigned_service_id) || u.assigned_service_id}
                        </span>
                      ) : !u.is_active ? (
                        <select
                          id={`select-service-${u.id}`}
                          data-testid={`select-service-${u.id}`}
                          aria-label={isHi ? `${u.email} के लिए सेवा डेस्क चुनें` : `Assign service desk for ${u.email}`}
                          value={inlineSelectedService[u.id] || ''}
                          onChange={(e) =>
                            setInlineSelectedService((prev) => ({
                              ...prev,
                              [u.id]: e.target.value,
                            }))
                          }
                          className={`${ctrlSelect} h-[32px] text-xs`}
                        >
                          <option value="">{isHi ? 'सेवा डेस्क चुनें…' : 'Select service desk…'}</option>
                          {services.map((svc) => (
                            <option key={svc.id} value={svc.id}>
                              {svc.name} ({facilityLookup.get(svc.location_id) || pt('Facility')})
                            </option>
                          ))}
                        </select>
                      ) : (
                        <span className="text-[var(--qb-text-muted)]">—</span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-right whitespace-nowrap">
                      {!u.is_active ? (
                        <button
                          type="button"
                          id={`btn-approve-${u.id}`}
                          data-testid={`btn-approve-${u.id}`}
                          onClick={() => openApprovalModal(u)}
                          className={ctrlBtnPrimary}
                        >
                          {isHi ? 'मंजूर करें' : 'Approve'}
                        </button>
                      ) : (
                        <span className="text-[var(--qb-ok-ink)] font-medium text-xs">{pt('Active')}</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      {/* Accessible Operator Approval Modal (preserves exact existing IDs/testids) */}
      <Dialog
        isOpen={Boolean(approvingUser)}
        onClose={() => setApprovingUser(null)}
        titleId="approval-modal-title"
        maxWidthClass="max-w-lg"
      >
        {approvingUser && (
          <div className="bg-[var(--qb-surface)] text-[var(--qb-text)]">
            <div className="px-5 py-3.5 border-b border-[var(--qb-border)] flex items-center justify-between gap-2">
              <h3 id="approval-modal-title" className="text-[15px] font-semibold">
                {isHi
                  ? 'स्टाफ़ ऑपरेटर को मंजूर करें और सेवा डेस्क सौंपें'
                  : 'Approve Staff Operator & Assign Service Desk'}
              </h3>
              <button
                type="button"
                id="btn-close-approval-modal"
                onClick={() => setApprovingUser(null)}
                aria-label={pt('Close')}
                className="w-8 h-8 rounded-md border border-[var(--qb-border)] grid place-items-center text-[var(--qb-text-secondary)] hover:bg-[var(--qb-surface-subtle)] cursor-pointer"
              >
                {CtrlIcon.x('w-4 h-4')}
              </button>
            </div>

            <div className="p-5 space-y-4 text-[13px]">
              {modalError && (
                <div
                  id="modal-approval-error"
                  role="alert"
                  className="p-3 rounded-lg bg-[var(--qb-err-bg)] border border-[var(--qb-err-line)] text-[var(--qb-err-ink)] text-xs"
                >
                  {modalError}
                </div>
              )}

              <div className="p-3.5 rounded-lg bg-[var(--qb-surface-subtle)]/70 border border-[var(--qb-border)] space-y-1.5 text-xs">
                <div className="flex justify-between gap-2">
                  <span className="text-[var(--qb-text-muted)]">
                    {isHi ? 'ऑपरेटर का नाम:' : 'Operator name:'}
                  </span>
                  <strong>{approvingUser.full_name?.trim() || (isHi ? 'स्टाफ़ सदस्य' : 'Staff Member')}</strong>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-[var(--qb-text-muted)]">
                    {isHi ? 'ऑपरेटर ईमेल:' : 'Operator email:'}
                  </span>
                  <span className="font-mono-num">{approvingUser.email}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-[var(--qb-text-muted)]">
                    {isHi ? 'सौंपी गई भूमिका:' : 'Assigned role:'}
                  </span>
                  <CtrlBadge tone="info">{approvingUser.role}</CtrlBadge>
                </div>
              </div>

              <div className="space-y-1">
                <label htmlFor="select-operator-service" className="block text-xs font-semibold">
                  {isHi ? 'सेवा डेस्क काउंटर चुनें' : 'Assign service desk counter'}{' '}
                  <span className="text-[var(--qb-err-ink)]">*</span>
                </label>
                <select
                  id="select-operator-service"
                  data-testid="select-operator-service"
                  value={modalServiceId}
                  onChange={(e) => {
                    setModalServiceId(e.target.value)
                    setModalError(null)
                  }}
                  className={`${ctrlSelect} w-full h-[38px]`}
                >
                  <option value="">
                    {isHi ? '-- एक सक्रिय सेवा डेस्क चुनें --' : '-- Select an operational service desk --'}
                  </option>
                  {services.map((svc) => (
                    <option key={svc.id} value={svc.id}>
                      {svc.name} ({facilityLookup.get(svc.location_id) || pt('Facility')})
                    </option>
                  ))}
                </select>
                <p className="text-[11.5px] text-[var(--qb-text-muted)]">
                  {isHi
                    ? 'खाता सक्रियण और सेवा आवंटन एक ही डेटाबेस लेनदेन में पूरा होता है।'
                    : 'Account activation and service assignment are committed in one database transaction.'}
                </p>
              </div>
            </div>

            <div className="px-5 py-3 border-t border-[var(--qb-border)] bg-[var(--qb-surface-subtle)]/40 flex justify-end gap-2">
              <button
                type="button"
                id="btn-cancel-approval"
                onClick={() => setApprovingUser(null)}
                disabled={isApproving}
                className={ctrlBtn}
              >
                {pt('Cancel')}
              </button>
              <button
                type="button"
                id="btn-confirm-approval"
                data-testid="btn-confirm-approval"
                disabled={isApproving}
                onClick={() => void handleConfirmApproval()}
                className={ctrlBtnPrimary}
              >
                {isApproving
                  ? isHi ? 'सक्रिय हो रहा है…' : 'Activating…'
                  : isHi ? 'पुष्टि करें और सक्रिय करें' : 'Confirm & Activate Operator'}
              </button>
            </div>
          </div>
        )}
      </Dialog>
    </div>
  )
}

export default ControlTeamPage
