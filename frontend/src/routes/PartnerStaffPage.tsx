import type React from 'react'
import { WORKSPACE_COPY, useLanguage, usePortalText } from '../i18n'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { listUsers } from '../api/auth'
import {
  createCounterAssignment,
  createFacilityMembership,
  fetchCounterAssignments,
  fetchFacilityCounters,
  fetchFacilityMemberships,
  fetchFacilityServices,
  releaseCounterAssignment,
  revokeFacilityMembership,
  updateFacilityMembership,
} from '../api/operations'
import {
  formatRoleLabel,
  PartnerBadge,
  PartnerIcon,
  PartnerPanel,
  partnerBtn,
  partnerBtnDanger,
  partnerBtnPrimary,
  partnerBtnSm,
  partnerInput,
  partnerSelect,
} from '../components/partner/PartnerPrimitives'
import { Dialog } from '../components/ui'
import { ActionMenu, type ActionMenuItem } from '../components/ui/ActionMenu'
import { useAppState } from '../context/AppStateContext'
import { usePartner } from '../context/PartnerContext'
import type { User } from '../types/auth'
import type {
  CounterAssignmentItem,
  FacilityCounterSummaryItem,
  FacilityMembershipItem,
  FacilityRole,
  FacilityServiceSummaryItem,
} from '../types/operations'

export const PartnerStaffPage: React.FC = () => {
  const { language } = useLanguage()
  const { pt, isHi } = usePortalText()
  const wc = WORKSPACE_COPY[language].partner.pages
  const { currentUser } = useAppState()
  const { selectedFacilityId, canManageFacility, refreshSummary } = usePartner()
  const isPlatformAdmin = currentUser?.role === 'ADMIN'

  const [memberships, setMemberships] = useState<FacilityMembershipItem[]>([])
  const [assignments, setAssignments] = useState<CounterAssignmentItem[]>([])
  const [services, setServices] = useState<FacilityServiceSummaryItem[]>([])
  const [counters, setCounters] = useState<FacilityCounterSummaryItem[]>([])
  const [platformOperators, setPlatformOperators] = useState<User[]>([])
  const [includeInactive, setIncludeInactive] = useState(false)

  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<{ msg: string; isError: boolean } | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)

  const [addOpen, setAddOpen] = useState(false)
  const [newUserId, setNewUserId] = useState('')
  const [newRole, setNewRole] = useState<FacilityRole>('OPERATOR')
  const [newServiceId, setNewServiceId] = useState('')

  const [editMember, setEditMember] = useState<FacilityMembershipItem | null>(null)
  const [editServiceId, setEditServiceId] = useState('')
  const [assignCounterId, setAssignCounterId] = useState('')

  const [revokeTarget, setRevokeTarget] = useState<FacilityMembershipItem | null>(null)
  const [revokeNote, setRevokeNote] = useState('')

  const loadSeqRef = useRef(0)
  const activeFacilityRef = useRef(selectedFacilityId)
  const abortRef = useRef<AbortController | null>(null)
  const isHiRef = useRef(isHi)

  useEffect(() => {
    activeFacilityRef.current = selectedFacilityId
  }, [selectedFacilityId])

  useEffect(() => {
    isHiRef.current = isHi
  }, [isHi])

  const loadAll = useCallback(async () => {
    abortRef.current?.abort()
    const targetFacilityId = selectedFacilityId
    if (!targetFacilityId || !canManageFacility) {
      setMemberships([])
      setAssignments([])
      setServices([])
      setCounters([])
      setError(null)
      setLoading(false)
      return
    }
    const controller = new AbortController()
    abortRef.current = controller
    const seq = ++loadSeqRef.current
    setLoading(true)
    setError(null)
    try {
      const [mRes, aRes, svcList, ctrList] = await Promise.all([
        fetchFacilityMemberships(targetFacilityId, includeInactive, controller.signal),
        fetchCounterAssignments(targetFacilityId, false, controller.signal),
        fetchFacilityServices(targetFacilityId, controller.signal),
        fetchFacilityCounters(targetFacilityId, controller.signal),
      ])
      if (seq !== loadSeqRef.current || activeFacilityRef.current !== targetFacilityId) return
      setMemberships(mRes.items)
      setAssignments(aRes.items)
      setServices(svcList)
      setCounters(ctrList)
      setNewServiceId((prev) => (svcList.some((s) => s.id === prev) ? prev : svcList[0]?.id || ''))

      if (isPlatformAdmin) {
        try {
          const allUsers = await listUsers()
          if (seq !== loadSeqRef.current || activeFacilityRef.current !== targetFacilityId) return
          setPlatformOperators(allUsers.filter((u) => u.is_active && u.role === 'OPERATOR'))
        } catch {
          if (seq !== loadSeqRef.current || activeFacilityRef.current !== targetFacilityId) return
          setPlatformOperators([])
        }
      }
    } catch (err) {
      if (
        (err instanceof DOMException && err.name === 'AbortError') ||
        (err instanceof Error && err.name === 'AbortError') ||
        seq !== loadSeqRef.current ||
        activeFacilityRef.current !== targetFacilityId
      ) {
        return
      }
      const isHindi = isHiRef.current
      setError(
        err instanceof Error
          ? err.message
          : isHindi
            ? 'स्टाफ़ सूची लोड नहीं हो सकी'
            : 'Unable to load staff roster'
      )
    } finally {
      if (seq === loadSeqRef.current) setLoading(false)
    }
  }, [selectedFacilityId, canManageFacility, includeInactive, isPlatformAdmin])

  useEffect(() => {
    document.title = isHi
      ? 'स्टाफ़ — पार्टनर पोर्टल — QueuelessBharat'
      : 'Staff — Partner Portal — QueuelessBharat'
  }, [isHi])

  useEffect(() => {
    setMemberships([])
    setAssignments([])
    setServices([])
    setCounters([])
    setError(null)
    setNotice(null)
    setEditMember(null)
    setRevokeTarget(null)
    setAddOpen(false)
    void loadAll()
    return () => {
      loadSeqRef.current += 1
      abortRef.current?.abort()
    }
  }, [loadAll])

  const serviceNameMap = useMemo(() => {
    const m = new Map<string, string>()
    services.forEach((s) => m.set(s.id, s.name))
    return m
  }, [services])

  const counterMap = useMemo(() => {
    const m = new Map<string, FacilityCounterSummaryItem>()
    counters.forEach((c) => m.set(c.id, c))
    return m
  }, [counters])

  const activeAssignmentByMembership = useMemo(() => {
    const m = new Map<string, CounterAssignmentItem>()
    assignments.forEach((a) => {
      if (!a.released_at) m.set(a.facility_membership_id, a)
    })
    return m
  }, [assignments])

  if (!canManageFacility) {
    return (
      <div
        role="alert"
        className="p-5 rounded-[10px] border border-[var(--qb-err-line)] bg-[var(--qb-err-bg)] text-[var(--qb-err-ink)] text-[13px]"
      >
        {isHi
          ? 'स्टाफ़ असाइनमेंट प्रबंधित करने के लिए केंद्र प्रबंधक या प्लेटफ़ॉर्म प्रशासक की अनुमति आवश्यक है।'
          : 'Facility manager or platform administrator permissions are required to manage staff assignments.'}
      </div>
    )
  }

  const assignedUserIds = new Set(memberships.map((m) => m.user_id))
  const availableUsersToAdd = platformOperators.filter((u) => !assignedUserIds.has(u.id))

  const handleAddMember = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!selectedFacilityId || !newUserId) return
    setBusyId('add')
    setNotice(null)
    try {
      await createFacilityMembership(selectedFacilityId, {
        user_id: newUserId,
        facility_role: newRole,
        assigned_service_id: newRole === 'OPERATOR' ? newServiceId || null : null,
      })
      setAddOpen(false)
      setNewUserId('')
      setNotice({
        msg: isHi ? 'केंद्र में स्टाफ़ सदस्यता जोड़ी गई।' : 'Staff membership added to facility.',
        isError: false,
      })
      await Promise.all([loadAll(), refreshSummary()])
    } catch (err) {
      setNotice({
        msg:
          err instanceof Error
            ? err.message
            : isHi
              ? 'स्टाफ़ सदस्यता जोड़ी नहीं जा सकी'
              : 'Unable to add staff membership',
        isError: true,
      })
    } finally {
      setBusyId(null)
    }
  }

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!selectedFacilityId || !editMember) return
    setBusyId(editMember.id)
    setNotice(null)
    try {
      if (
        editMember.facility_role === 'OPERATOR' &&
        editServiceId !== (editMember.assigned_service_id || '')
      ) {
        await updateFacilityMembership(selectedFacilityId, editMember.id, {
          assigned_service_id: editServiceId || null,
        })
      }
      if (assignCounterId) {
        const existing = activeAssignmentByMembership.get(editMember.id)
        if (existing && existing.counter_id !== assignCounterId) {
          await releaseCounterAssignment(selectedFacilityId, existing.id)
        }
        if (!existing || existing.counter_id !== assignCounterId) {
          await createCounterAssignment(selectedFacilityId, {
            counter_id: assignCounterId,
            facility_membership_id: editMember.id,
          })
        }
      }
      setEditMember(null)
      setAssignCounterId('')
      setNotice({ msg: `Updated assignment for ${editMember.user_full_name}.`, isError: false })
      await Promise.all([loadAll(), refreshSummary()])
    } catch (err) {
      setNotice({
        msg: err instanceof Error ? err.message : 'Unable to update staff assignment',
        isError: true,
      })
    } finally {
      setBusyId(null)
    }
  }

  const handleReleaseCounter = async (member: FacilityMembershipItem, assignmentId: string) => {
    if (!selectedFacilityId) return
    setBusyId(member.id)
    setNotice(null)
    try {
      await releaseCounterAssignment(selectedFacilityId, assignmentId)
      setNotice({ msg: `Released counter assignment for ${member.user_full_name}.`, isError: false })
      await Promise.all([loadAll(), refreshSummary()])
    } catch (err) {
      setNotice({
        msg: err instanceof Error ? err.message : 'Unable to release counter assignment',
        isError: true,
      })
    } finally {
      setBusyId(null)
    }
  }

  const handleConfirmRevoke = async () => {
    if (!selectedFacilityId || !revokeTarget) return
    setBusyId(revokeTarget.id)
    setNotice(null)
    try {
      await revokeFacilityMembership(
        selectedFacilityId,
        revokeTarget.id,
        revokeNote.trim() || undefined
      )
      setNotice({
        msg: `Revoked facility membership for ${revokeTarget.user_full_name}. Active counter assignments were released.`,
        isError: false,
      })
      setRevokeTarget(null)
      setRevokeNote('')
      await Promise.all([loadAll(), refreshSummary()])
    } catch (err) {
      setNotice({
        msg: err instanceof Error ? err.message : 'Unable to revoke membership',
        isError: true,
      })
    } finally {
      setBusyId(null)
    }
  }

  const describeCounterOption = (c: FacilityCounterSummaryItem, member: FacilityMembershipItem) => {
    const isCurrent = c.assigned_operator?.membership_id === member.id
    const assignedOther = Boolean(c.assigned_operator && !isCurrent)
    const isOccupied = Boolean(c.active_session)
    const statusLabel =
      c.status === 'active'
        ? 'Active'
        : c.status === 'paused'
          ? 'Paused'
          : c.status === 'maintenance'
            ? 'Maintenance'
            : 'Inactive'

    const parts = [c.name, statusLabel]
    if (isCurrent) parts.push('Current assignment')
    else if (assignedOther) parts.push(`Assigned to ${c.assigned_operator?.user_full_name}`)
    else parts.push('Available')
    if (isOccupied) parts.push(`Occupied: ${c.active_session?.token_code}`)
    if (c.status === 'paused' && !assignedOther) parts.push('requires resume for live calls')

    return {
      label: parts.join(' · '),
      disabled: assignedOther || (isOccupied && !isCurrent),
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-[22px] font-semibold tracking-[-0.025em] text-[var(--qb-text)]">
            {wc.staffTitle}
          </h1>
          <p className="text-[13px] text-[var(--qb-text-muted)] mt-1">
            {wc.staffSubtitle}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <label className="inline-flex items-center gap-1.5 text-xs text-[var(--qb-text-secondary)] cursor-pointer mr-1">
            <input
              type="checkbox"
              checked={includeInactive}
              onChange={(e) => setIncludeInactive(e.target.checked)}
              className="accent-[var(--qb-accent)]"
            />
            <span>{pt('Show revoked')}</span>
          </label>
          <button type="button" onClick={() => void loadAll()} className={partnerBtn}>
            {PartnerIcon.refresh('w-3.5 h-3.5')}
            <span>{pt('Refresh')}</span>
          </button>
          {isPlatformAdmin && (
            <button
              id="btn-add-staff-member"
              type="button"
              onClick={() => {
                setNewUserId('')
                setNewRole('OPERATOR')
                setNewServiceId(services[0]?.id || '')
                setAddOpen(true)
              }}
              className={partnerBtnPrimary}
            >
              {PartnerIcon.plus('w-3.5 h-3.5')}
              <span>{pt('Add staff member')}</span>
            </button>
          )}
        </div>
      </div>

      {!isPlatformAdmin && (
        <div className="px-3.5 py-2.5 rounded-lg bg-[var(--ctrl-info-bg)] border border-[var(--ctrl-info-line)] text-[var(--ctrl-info-ink)] text-[12.5px]">
          {pt('Facility managers manage assignments within their own facility. Provisioning or adding new platform staff accounts requires a Platform Admin.')}
        </div>
      )}

      {notice && (
        <div
          role={notice.isError ? 'alert' : 'status'}
          className={`px-3.5 py-2.5 rounded-lg border text-[13px] ${
            notice.isError
              ? 'bg-[var(--qb-err-bg)] border-[var(--qb-err-line)] text-[var(--qb-err-ink)]'
              : 'bg-[var(--qb-ok-bg)] border-[var(--qb-ok-line)] text-[var(--qb-ok-ink)]'
          }`}
        >
          {notice.msg}
        </div>
      )}

      <PartnerPanel>
        {loading ? (
          <div className="p-8 text-center text-[13px] text-[var(--qb-text-muted)]">
            {pt('Loading facility staff…')}
          </div>
        ) : error ? (
          <div className="p-5 flex flex-wrap items-center justify-between gap-2 text-[13px] text-[var(--qb-err-ink)]">
            <span>{error}</span>
            <button type="button" onClick={() => void loadAll()} className={partnerBtn}>
              {pt('Retry')}
            </button>
          </div>
        ) : memberships.length === 0 ? (
          <div className="p-10 text-center text-[13px] text-[var(--qb-text-muted)]">
            {pt('No facility staff memberships are assigned yet.')}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-[13px] border-collapse">
              <thead>
                <tr className="bg-[var(--qb-surface-subtle)]/55 border-b border-[var(--qb-border)] text-left text-[11.5px] font-semibold text-[var(--qb-text-muted)]">
                  <th className="px-4 py-2.5">{pt('Staff member')}</th>
                  <th className="px-4 py-2.5">{pt('Facility role')}</th>
                  <th className="px-4 py-2.5">{pt('Status')}</th>
                  <th className="px-4 py-2.5">{pt('Assigned service')}</th>
                  <th className="px-4 py-2.5">{pt('Assigned counter')}</th>
                  <th className="px-4 py-2.5 text-right">{pt('Actions')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--qb-border)]">
                {memberships.map((m) => {
                  const ca = activeAssignmentByMembership.get(m.id)
                  const assignedCounter = ca ? counterMap.get(ca.counter_id) || null : null
                  const isOccupied = Boolean(assignedCounter?.active_session)
                  const isBusy = busyId === m.id
                  const isSelf = m.user_id === currentUser?.id
                  const canManageRow = m.is_active && !m.revoked_at && (isPlatformAdmin || !isSelf)
                  const canRevoke =
                    m.is_active &&
                    !m.revoked_at &&
                    (isPlatformAdmin || (m.facility_role === 'OPERATOR' && !isSelf))

                  const menuItems: ActionMenuItem[] = []
                  if (ca && m.is_active && !m.revoked_at) {
                    menuItems.push({
                      id: 'release',
                      label: isHi ? 'काउंटर मुक्त करें' : 'Release counter',
                      description: assignedCounter ? assignedCounter.name : undefined,
                      disabled: isOccupied,
                      disabledReason: isOccupied
                        ? isHi
                          ? `टोकन ${assignedCounter?.active_session?.token_code} के साथ व्यस्त है। पहले पूर्ण या हैंड ऑफ़ करें।`
                          : `Occupied with ${assignedCounter?.active_session?.token_code}. Complete or hand off first.`
                        : undefined,
                      destructive: !isOccupied,
                      onSelect: () => void handleReleaseCounter(m, ca.id),
                    })
                  }
                  if (canRevoke) {
                    menuItems.push({
                      id: 'revoke',
                      label: isHi ? 'पहुँच रद्द करें' : 'Revoke access',
                      description: isHi
                        ? 'केंद्र की पहुँच समाप्त करता है और खाली काउंटर मुक्त करता है।'
                        : 'Ends facility access and releases unassigned counter.',
                      disabled: isOccupied,
                      disabledReason: isOccupied
                        ? isHi
                          ? `काउंटर टोकन ${assignedCounter?.active_session?.token_code} के साथ व्यस्त है। पहले हैंड ऑफ़ या पूर्ण करें।`
                          : `Counter occupied with ${assignedCounter?.active_session?.token_code}. Hand off or complete first.`
                        : undefined,
                      destructive: !isOccupied,
                      onSelect: () => {
                        setRevokeTarget(m)
                        setRevokeNote('')
                      },
                    })
                  }

                  return (
                    <tr key={m.id} className="hover:bg-[var(--qb-surface-subtle)]/30">
                      <td className="px-4 py-3 font-semibold text-[var(--qb-text)] whitespace-nowrap">
                        {m.user_full_name}
                        {isSelf && (
                          <span className="ml-1.5 text-[11px] font-normal text-[var(--qb-text-muted)]">
                            {pt('(you)')}
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <PartnerBadge
                          tone={m.facility_role === 'FACILITY_MANAGER' ? 'accent' : 'info'}
                        >
                          {pt(formatRoleLabel(m.facility_role))}
                        </PartnerBadge>
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        {m.is_active && !m.revoked_at ? (
                          <PartnerBadge tone="ok" dot>
                            {pt('Active')}
                          </PartnerBadge>
                        ) : (
                          <PartnerBadge tone="err" dot>
                            {pt('Revoked')}
                          </PartnerBadge>
                        )}
                      </td>
                      <td className="px-4 py-3 text-[var(--qb-text-secondary)]">
                        {m.assigned_service_id
                          ? serviceNameMap.get(m.assigned_service_id) || pt('Assigned service')
                          : m.facility_role === 'FACILITY_MANAGER'
                            ? isHi ? 'केंद्र की सभी सेवाएँ' : 'All facility services'
                            : '—'}
                      </td>
                      <td className="px-4 py-3 text-[var(--qb-text-secondary)] whitespace-nowrap">
                        {assignedCounter ? (
                          <div className="inline-flex items-center gap-1.5">
                            <span className="font-medium text-[var(--qb-text)]">
                              {assignedCounter.name}
                            </span>
                            {assignedCounter.status !== 'active' && (
                              <PartnerBadge tone="warn">{assignedCounter.status}</PartnerBadge>
                            )}
                            {assignedCounter.active_session && (
                              <PartnerBadge tone="accent">
                                {assignedCounter.active_session.token_code}
                              </PartnerBadge>
                            )}
                          </div>
                        ) : (
                          <span className="text-[var(--qb-text-muted)]">{pt('Unassigned')}</span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        {canManageRow || menuItems.length > 0 ? (
                          <div className="inline-flex items-center justify-end gap-1.5">
                            {canManageRow && (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => {
                                  setEditMember(m)
                                  setEditServiceId(m.assigned_service_id || '')
                                  setAssignCounterId(ca?.counter_id || '')
                                }}
                                className={partnerBtnSm}
                              >
                                {pt('Manage')}
                              </button>
                            )}
                            {menuItems.length > 0 && (
                              <ActionMenu
                                ariaLabel={
                                  isHi
                                    ? `${m.user_full_name} के लिए अधिक कार्रवाइयाँ`
                                    : `More actions for ${m.user_full_name}`
                                }
                                disabled={isBusy}
                                items={menuItems}
                              />
                            )}
                          </div>
                        ) : (
                          <span className="text-[11.5px] text-[var(--qb-text-muted)]">—</span>
                        )}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </PartnerPanel>

      {/* Admin Add Staff Membership Modal */}
      <Dialog
        isOpen={addOpen}
        onClose={() => setAddOpen(false)}
        titleId="add-staff-modal-title"
        maxWidthClass="max-w-md"
      >
        <form onSubmit={(e) => void handleAddMember(e)} className="p-6 space-y-4 bg-[var(--qb-surface)]">
          <h3 id="add-staff-modal-title" className="text-[15px] font-semibold">
            {isHi ? 'स्टाफ़ सदस्यता जोड़ें' : 'Add staff membership'}
          </h3>
          {availableUsersToAdd.length === 0 ? (
            <p className="text-[12.5px] text-[var(--qb-warn-ink)] p-3 rounded-lg bg-[var(--qb-warn-bg)] border border-[var(--qb-warn-line)]">
              {isHi
                ? 'सभी सक्रिय ऑपरेटर खातों के पास इस केंद्र की सदस्यता पहले से है। पहले कंट्रोल सेंटर → स्टाफ़ में नया स्टाफ़ खाता बनाएँ।'
                : 'All active operator accounts already have memberships in this facility. Provision a new staff account in Control Center → Staff first.'}
            </p>
          ) : (
            <>
              <div className="space-y-1">
                <label htmlFor="add-member-user" className="block text-xs font-semibold">
                  {isHi ? 'सक्रिय स्टाफ़ खाता *' : 'Active staff account *'}
                </label>
                <select
                  id="add-member-user"
                  value={newUserId}
                  onChange={(e) => setNewUserId(e.target.value)}
                  className={`${partnerSelect} w-full h-[38px]`}
                >
                  <option value="">
                    {isHi ? '-- स्टाफ़ खाता चुनें --' : '-- Select staff account --'}
                  </option>
                  {availableUsersToAdd.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.full_name || u.email} ({u.email})
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1">
                <label htmlFor="add-member-role" className="block text-xs font-semibold">
                  {isHi ? 'केंद्र भूमिका *' : 'Facility role *'}
                </label>
                <select
                  id="add-member-role"
                  value={newRole}
                  onChange={(e) => setNewRole(e.target.value as FacilityRole)}
                  className={`${partnerSelect} w-full h-[38px]`}
                >
                  <option value="OPERATOR">{pt('Operator')}</option>
                  <option value="FACILITY_MANAGER">{pt('Facility Manager')}</option>
                </select>
              </div>
              {newRole === 'OPERATOR' && (
                <div className="space-y-1">
                  <label htmlFor="add-member-service" className="block text-xs font-semibold">
                    {isHi ? 'निर्धारित सेवा *' : 'Assigned service *'}
                  </label>
                  <select
                    id="add-member-service"
                    value={newServiceId}
                    onChange={(e) => setNewServiceId(e.target.value)}
                    className={`${partnerSelect} w-full h-[38px]`}
                  >
                    {services.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </>
          )}
          <div className="flex justify-end gap-2 pt-1">
            <button type="button" onClick={() => setAddOpen(false)} className={partnerBtn}>
              {pt('Cancel')}
            </button>
            <button
              type="submit"
              disabled={!newUserId || busyId === 'add'}
              className={partnerBtnPrimary}
            >
              {isHi ? 'सदस्यता जोड़ें' : 'Add membership'}
            </button>
          </div>
        </form>
      </Dialog>

      {/* Manage Membership Assignment Modal */}
      <Dialog
        isOpen={Boolean(editMember)}
        onClose={() => setEditMember(null)}
        titleId="edit-staff-modal-title"
        maxWidthClass="max-w-md"
      >
        {editMember && (
          <form onSubmit={(e) => void handleSaveEdit(e)} className="p-6 space-y-4 bg-[var(--qb-surface)]">
            <h3 id="edit-staff-modal-title" className="text-[15px] font-semibold">
              {isHi
                ? `असाइनमेंट प्रबंधित करें — ${editMember.user_full_name}`
                : `Manage assignment — ${editMember.user_full_name}`}
            </h3>
            {editMember.facility_role === 'OPERATOR' && (
              <div className="space-y-1">
                <label htmlFor="edit-member-service" className="block text-xs font-semibold">
                  {isHi ? 'निर्धारित सेवा' : 'Assigned service'}
                </label>
                <select
                  id="edit-member-service"
                  value={editServiceId}
                  onChange={(e) => {
                    setEditServiceId(e.target.value)
                    setAssignCounterId('')
                  }}
                  className={`${partnerSelect} w-full h-[38px]`}
                >
                  {services.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </div>
            )}
            <div className="space-y-1">
              <label htmlFor="edit-member-counter" className="block text-xs font-semibold">
                {isHi ? 'निर्धारित काउंटर' : 'Assigned counter'}
              </label>
              <select
                id="edit-member-counter"
                value={assignCounterId}
                onChange={(e) => setAssignCounterId(e.target.value)}
                className={`${partnerSelect} w-full h-[38px]`}
              >
                <option value="">
                  {isHi ? '-- काउंटर में कोई बदलाव नहीं --' : '-- No counter change --'}
                </option>
                {counters
                  .filter(
                    (c) =>
                      editMember.facility_role === 'FACILITY_MANAGER' ||
                      c.service_id === (editServiceId || editMember.assigned_service_id)
                  )
                  .map((c) => {
                    const desc = describeCounterOption(c, editMember)
                    return (
                      <option key={c.id} value={c.id} disabled={desc.disabled}>
                        {desc.label}
                      </option>
                    )
                  })}
              </select>
              <p className="text-[11px] text-[var(--qb-text-muted)]">
                {isHi
                  ? 'विस्थापन रोकने के लिए अन्य ऑपरेटर को असाइन या सक्रिय सत्र वाले काउंटर अक्षम हैं।'
                  : 'Counters assigned to another operator or holding active sessions are disabled to prevent displacement.'}
              </p>
            </div>
            <div className="flex justify-end gap-2 pt-1">
              <button type="button" onClick={() => setEditMember(null)} className={partnerBtn}>
                {pt('Cancel')}
              </button>
              <button type="submit" disabled={busyId === editMember.id} className={partnerBtnPrimary}>
                {isHi ? 'असाइनमेंट सहेजें' : 'Save assignment'}
              </button>
            </div>
          </form>
        )}
      </Dialog>

      {/* Revoke Membership Confirmation */}
      <Dialog
        isOpen={Boolean(revokeTarget)}
        onClose={() => setRevokeTarget(null)}
        titleId="revoke-staff-modal-title"
        maxWidthClass="max-w-sm"
      >
        {revokeTarget && (
          <div className="p-6 space-y-4 bg-[var(--qb-surface)]">
            <h3 id="revoke-staff-modal-title" className="text-[15px] font-semibold">
              {isHi
                ? `${revokeTarget.user_full_name} की पहुँच रद्द करें?`
                : `Revoke access for ${revokeTarget.user_full_name}?`}
            </h3>
            <p className="text-[12.5px] text-[var(--qb-text-muted)]">
              {isHi
                ? 'इस केंद्र की पहुँच तुरंत रद्द हो जाती है और कोई भी सक्रिय काउंटर असाइनमेंट सुरक्षित रूप से मुक्त कर दिया जाता है।'
                : 'Access to this facility is revoked immediately and any active counter assignment is released non-destructively.'}
            </p>
            <div className="space-y-1">
              <label htmlFor="revoke-reason-input" className="block text-xs font-semibold">
                {pt('Reason (optional)')}
              </label>
              <input
                id="revoke-reason-input"
                type="text"
                value={revokeNote}
                onChange={(e) => setRevokeNote(e.target.value)}
                placeholder={isHi ? 'उदा. शिफ्ट ट्रांसफ़र पूरा हुआ' : 'e.g. Shift transfer completed'}
                className={partnerInput}
              />
            </div>
            <div className="flex justify-end gap-2 pt-1">
              <button type="button" onClick={() => setRevokeTarget(null)} className={partnerBtn}>
                {pt('Cancel')}
              </button>
              <button
                type="button"
                disabled={busyId === revokeTarget.id}
                onClick={() => void handleConfirmRevoke()}
                className={partnerBtnDanger}
              >
                {isHi ? 'रद्द करने की पुष्टि करें' : 'Confirm revoke'}
              </button>
            </div>
          </div>
        )}
      </Dialog>
    </div>
  )
}

export default PartnerStaffPage
