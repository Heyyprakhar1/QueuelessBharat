import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { activateUser, createPrivilegedUser, listUsers } from '../api/auth'
import { fetchHealth } from '../api/health'
import { fetchServices } from '../api/queue'
import { useLanguage } from '../i18n'
import type { User, UserRole } from '../types/auth'
import type { HealthResponse } from '../types/health'
import type { Location, Service } from '../types/queue'
import { HealthPanel } from './HealthPanel'
import {
  Alert,
  Badge,
  Button,
  Card,
  DataTable,
  DataTableHead,
  DataTableShell,
  Dialog,
  FieldLabel,
  Input,
  Select,
} from './ui'

interface AdminWorkspaceProps {
  currentUser: User
  cities: string[]
  facilities: Location[]
  selectedCity: string
  onSelectCity: (city: string) => void
  onRefreshData: () => void
}

export const AdminWorkspace: React.FC<AdminWorkspaceProps> = ({
  currentUser,
  cities,
  facilities,
  selectedCity,
  onSelectCity,
  onRefreshData,
}) => {
  const { t, language } = useLanguage()
  const isHi = language === 'hi'

  const [users, setUsers] = useState<User[]>([])
  const [loadingUsers, setLoadingUsers] = useState(false)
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

  const [health, setHealth] = useState<HealthResponse | null>(null)
  const [healthLoading, setHealthLoading] = useState<boolean>(true)
  const [healthError, setHealthError] = useState<string | null>(null)
  const [lastChecked, setLastChecked] = useState<Date | null>(null)

  const checkHealth = useCallback(async () => {
    setHealthLoading(true)
    setHealthError(null)
    try {
      const data = await fetchHealth()
      setHealth(data)
      setLastChecked(new Date())
    } catch (err) {
      setHealthError(err instanceof Error ? err.message : 'Unable to connect to backend')
      setHealth(null)
    } finally {
      setHealthLoading(false)
    }
  }, [])

  useEffect(() => {
    void checkHealth()
    const interval = setInterval(() => void checkHealth(), 15000)
    return () => clearInterval(interval)
  }, [checkHealth])

  const loadServices = useCallback(async () => {
    try {
      const data = await fetchServices()
      setServices(data)
    } catch {
      // Best-effort load
    }
  }, [])

  useEffect(() => {
    void loadServices()
  }, [loadServices])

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
    void loadUsers()
  }, [loadUsers])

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
      setSuccessMessage(
        `Operator ${approvingUser.full_name || approvingUser.email} successfully approved and assigned to ${serviceName}.`
      )
      setTimeout(() => setSuccessMessage(null), 5000)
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
      setSuccessMessage(t('admin.provisionSuccess'))
      setTimeout(() => setSuccessMessage(null), 4000)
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
    <Card className="space-y-6 min-w-0 overflow-hidden">
      {/* Header */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 border-b border-[#D8E0DC] dark:border-[#1E354D] pb-4">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-xl font-semibold text-[#0B2035] dark:text-[#EDF2F6]">
              {t('admin.heading')}
            </h2>
            <Badge variant="warning" size="xs">
              {t('admin.badge')}
            </Badge>
          </div>
          <p className="text-xs sm:text-sm text-[#5A6778] dark:text-[#8EA3B8] mt-0.5">
            {t('admin.subheading')}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <span className="text-xs text-[#5A6778] dark:text-[#8EA3B8]">
            {t('admin.loggedInAs')}{' '}
            <strong className="text-[#0B2035] dark:text-[#EDF2F6]">
              {currentUser.full_name || currentUser.email}
            </strong>
          </span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              onRefreshData()
              void loadUsers()
              void loadServices()
              void checkHealth()
            }}
          >
            {t('admin.refreshTelemetry')}
          </Button>
        </div>
      </div>

      {/* System KPIs */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="p-4 rounded-xl border border-[#D8E0DC] dark:border-[#1E354D] bg-[#F8FAF7] dark:bg-[#12273D]/60 space-y-1">
          <span className="text-xs font-medium text-[#5A6778] dark:text-[#8EA3B8]">
            {t('admin.marketsCovered')}
          </span>
          <div className="text-2xl font-semibold text-[#087F78] dark:text-[#2BB5AC] tabular-nums">
            {cities.length}
          </div>
          <span className="text-[11px] text-[#5A6778] dark:text-[#8EA3B8]">
            {t('admin.tier1Tier2')}
          </span>
        </div>

        <div className="p-4 rounded-xl border border-[#D8E0DC] dark:border-[#1E354D] bg-[#F8FAF7] dark:bg-[#12273D]/60 space-y-1">
          <span className="text-xs font-medium text-[#5A6778] dark:text-[#8EA3B8]">
            {t('admin.facilitiesActive')}
          </span>
          <div className="text-2xl font-semibold text-[#0B2035] dark:text-[#EDF2F6] tabular-nums">
            {facilities.length > 0 ? facilities.length : '—'}
          </div>
          <span className="text-[11px] text-[#5A6778] dark:text-[#8EA3B8]">
            {t('admin.inSelectedCity', { city: selectedCity })}
          </span>
        </div>

        <div className="p-4 rounded-xl border border-[#D8E0DC] dark:border-[#1E354D] bg-[#F8FAF7] dark:bg-[#12273D]/60 space-y-1">
          <span className="text-xs font-medium text-[#5A6778] dark:text-[#8EA3B8]">
            {t('admin.deterministicEngine')}
          </span>
          <div className="text-2xl font-semibold text-[#067647] dark:text-[#75E0A7]">
            {t('admin.active')}
          </div>
          <span className="text-[11px] text-[#5A6778] dark:text-[#8EA3B8]">
            {t('admin.empiricalWeighted')}
          </span>
        </div>

        <div className="p-4 rounded-xl border border-[#D8E0DC] dark:border-[#1E354D] bg-[#F8FAF7] dark:bg-[#12273D]/60 space-y-1">
          <span className="text-xs font-medium text-[#5A6778] dark:text-[#8EA3B8]">
            {t('admin.securityRbac')}
          </span>
          <div className="text-2xl font-semibold text-[#0B2035] dark:text-[#EDF2F6]">
            {t('admin.strict')}
          </div>
          <span className="text-[11px] text-[#5A6778] dark:text-[#8EA3B8]">
            {t('admin.bolaEnforced')}
          </span>
        </div>
      </div>

      {/* Staff Provisioning & Approvals */}
      <div className="space-y-4 rounded-xl border border-[#D8E0DC] dark:border-[#1E354D] p-5 bg-[#F8FAF7] dark:bg-[#12273D]/40">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <h3 className="text-base font-semibold text-[#0B2035] dark:text-[#EDF2F6]">
                {t('admin.staffManagementHeading')}
              </h3>
              {pendingCount > 0 && (
                <Badge variant="warning" size="xs" className="tabular-nums">
                  {pendingCount}
                </Badge>
              )}
            </div>
            <p className="text-xs text-[#5A6778] dark:text-[#8EA3B8] mt-0.5">
              {t('admin.staffManagementSubheading')}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setFilterPendingOnly(!filterPendingOnly)}
            >
              {filterPendingOnly
                ? isHi ? 'केवल लंबित दिख रहे हैं' : 'Showing pending only'
                : isHi ? `लंबित दिखाएँ (${pendingCount})` : `Show pending (${pendingCount})`}
            </Button>
            <Button
              type="button"
              variant="primary"
              size="sm"
              onClick={() => setShowProvisionForm(!showProvisionForm)}
            >
              {showProvisionForm ? t('common.cancel') : t('admin.provisionStaffBtn')}
            </Button>
          </div>
        </div>

        {successMessage && (
          <Alert id="admin-success-banner" variant="success">
            {successMessage}
          </Alert>
        )}
        {userError && (
          <Alert id="admin-error-banner" variant="error">
            {userError}
          </Alert>
        )}

        {/* Direct Provisioning Form (fixed broken auth.* -> authModal.* keys & explicit labels) */}
        {showProvisionForm && (
          <form
            onSubmit={handleProvision}
            className="p-4 rounded-xl border border-[#B7DFDB] dark:border-[#1C5552] bg-white dark:bg-[#0D1E30] space-y-4"
          >
            <h4 className="text-xs font-semibold text-[#087F78] dark:text-[#2BB5AC]">
              {t('admin.provisionStaffBtn')}
            </h4>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div>
                <FieldLabel htmlFor="provision-full-name">
                  {t('authModal.fullNameLabel')}
                </FieldLabel>
                <Input
                  id="provision-full-name"
                  type="text"
                  required
                  value={newFullName}
                  onChange={(e) => setNewFullName(e.target.value)}
                  placeholder={isHi ? 'उदा. अधिकारी शर्मा' : 'e.g. Officer Sharma'}
                />
              </div>
              <div>
                <FieldLabel htmlFor="provision-email">
                  {t('authModal.staffEmailLabel')}
                </FieldLabel>
                <Input
                  id="provision-email"
                  type="email"
                  required
                  value={newEmail}
                  onChange={(e) => setNewEmail(e.target.value)}
                  placeholder="officer@morth.gov.in"
                />
              </div>
              <div>
                <FieldLabel htmlFor="provision-password">
                  {t('authModal.passwordMinChars')}
                </FieldLabel>
                <Input
                  id="provision-password"
                  type="password"
                  required
                  minLength={8}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="••••••••"
                />
              </div>
              <div>
                <FieldLabel htmlFor="provision-role">
                  {t('admin.provisionRoleLabel')}
                </FieldLabel>
                <Select
                  id="provision-role"
                  value={newRole}
                  onChange={(e) => setNewRole(e.target.value as UserRole)}
                >
                  <option value="OPERATOR">OPERATOR</option>
                  <option value="CITIZEN">CITIZEN</option>
                </Select>
              </div>
            </div>

            {newRole === 'OPERATOR' && (
              <div>
                <FieldLabel htmlFor="provision-service-desk">
                  {isHi ? 'निर्धारित सेवा डेस्क काउंटर' : 'Assigned service desk counter'}
                </FieldLabel>
                <Select
                  id="provision-service-desk"
                  value={provisionServiceId}
                  onChange={(e) => setProvisionServiceId(e.target.value)}
                >
                  <option value="">
                    {isHi ? '-- सेवा डेस्क चुनें (वैकल्पिक) --' : '-- Select service desk (optional) --'}
                  </option>
                  {services.map((svc) => (
                    <option key={svc.id} value={svc.id}>
                      {svc.name} ({facilityLookup.get(svc.location_id) || (isHi ? 'नागरिक केंद्र' : 'Civic Center')})
                    </option>
                  ))}
                </Select>
              </div>
            )}

            <div className="flex justify-end gap-2 pt-1">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setShowProvisionForm(false)}
              >
                {t('common.cancel')}
              </Button>
              <Button
                type="submit"
                variant="primary"
                size="sm"
                disabled={isProvisioning}
                isLoading={isProvisioning}
                loadingText={isHi ? 'बनाया जा रहा है…' : 'Creating...'}
              >
                {isHi ? 'स्टाफ़ खाता बनाएँ' : 'Provision staff account'}
              </Button>
            </div>
          </form>
        )}

        {/* Users Table */}
        <DataTableShell>
          <DataTable>
            <DataTableHead>
              <tr>
                <th className="px-4 py-2.5">{t('admin.colStaffUser')}</th>
                <th className="px-4 py-2.5">{t('admin.colStaffEmail')}</th>
                <th className="px-4 py-2.5">{t('admin.colStaffRole')}</th>
                <th className="px-4 py-2.5">{t('admin.colStaffStatus')}</th>
                <th className="px-4 py-2.5">{isHi ? 'निर्धारित सेवा डेस्क' : 'Assigned service desk'}</th>
                <th className="px-4 py-2.5">{t('admin.colStaffAction')}</th>
              </tr>
            </DataTableHead>
            <tbody className="divide-y divide-[#D8E0DC] dark:divide-[#1E354D]">
              {loadingUsers ? (
                <tr>
                  <td colSpan={6} className="px-4 py-6 text-center text-[#5A6778] dark:text-[#8EA3B8]">
                    {isHi ? 'खाते लोड हो रहे हैं…' : 'Loading accounts...'}
                  </td>
                </tr>
              ) : displayedUsers.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-6 text-center text-[#5A6778] dark:text-[#8EA3B8]">
                    {t('admin.noStaffUsers')}
                  </td>
                </tr>
              ) : (
                displayedUsers.map((u) => (
                  <tr
                    key={u.id}
                    className="hover:bg-[#F8FAF7] dark:hover:bg-[#12273D]/50 transition-colors"
                  >
                    <td className="px-4 py-2.5 font-medium text-[#0B2035] dark:text-[#EDF2F6]">
                      {u.full_name?.trim() ||
                        (u.role === 'OPERATOR'
                          ? isHi ? 'ऑपरेटर' : 'Operator'
                          : u.role === 'ADMIN'
                            ? isHi ? 'प्रशासक' : 'Administrator'
                            : '—')}
                    </td>
                    <td className="px-4 py-2.5 text-[#5A6778] dark:text-[#8EA3B8] font-mono text-[11px]">
                      {u.email}
                    </td>
                    <td className="px-4 py-2.5">
                      <Badge
                        variant={
                          u.role === 'ADMIN'
                            ? 'navy'
                            : u.role === 'OPERATOR'
                              ? 'primary'
                              : 'neutral'
                        }
                        size="xs"
                      >
                        {u.role}
                      </Badge>
                    </td>
                    <td className="px-4 py-2.5 whitespace-nowrap">
                      {u.is_active ? (
                        <Badge variant="success" size="xs" dot className="whitespace-nowrap">
                          {t('admin.statusActive')}
                        </Badge>
                      ) : (
                        <Badge variant="warning" size="xs" dot className="whitespace-nowrap">
                          {t('admin.statusPending')}
                        </Badge>
                      )}
                    </td>
                    <td className="px-4 py-2.5">
                      {u.assigned_service_id ? (
                        <span className="font-medium text-[#0B2035] dark:text-[#EDF2F6]">
                          {serviceLookup.get(u.assigned_service_id) || u.assigned_service_id}
                        </span>
                      ) : !u.is_active ? (
                        <Select
                          id={`select-service-${u.id}`}
                          data-testid={`select-service-${u.id}`}
                          aria-label={
                            isHi ? `${u.email} के लिए सेवा डेस्क असाइन करें` : `Assign service desk for ${u.email}`
                          }
                          value={inlineSelectedService[u.id] || ''}
                          onChange={(e) =>
                            setInlineSelectedService((prev) => ({
                              ...prev,
                              [u.id]: e.target.value,
                            }))
                          }
                          className="text-xs py-1 px-2"
                        >
                          <option value="">{isHi ? 'सेवा डेस्क चुनें…' : 'Select service desk...'}</option>
                          {services.map((svc) => (
                            <option key={svc.id} value={svc.id}>
                              {svc.name} ({facilityLookup.get(svc.location_id) || (isHi ? 'नागरिक केंद्र' : 'Civic Center')})
                            </option>
                          ))}
                        </Select>
                      ) : (
                        <span className="text-[#5A6778] dark:text-[#8EA3B8]">—</span>
                      )}
                    </td>
                    <td className="px-4 py-2.5 whitespace-nowrap">
                      {!u.is_active ? (
                        <Button
                          type="button"
                          id={`btn-approve-${u.id}`}
                          data-testid={`btn-approve-${u.id}`}
                          variant="success"
                          size="sm"
                          onClick={() => openApprovalModal(u)}
                          className="text-[11px] py-1 px-2.5 h-auto whitespace-nowrap"
                        >
                          {t('admin.approveStaffBtn')}
                        </Button>
                      ) : (
                        <span className="text-[#067647] dark:text-[#75E0A7] font-medium text-[11px]">
                          {isHi ? 'सक्रिय' : 'Active'}
                        </span>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </DataTable>
        </DataTableShell>
      </div>

      {/* Configured Facilities Table */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-[#0B2035] dark:text-[#EDF2F6]">
            {t('admin.configuredFacilities', { city: selectedCity })}
          </h3>
          <Select
            aria-label={isHi ? 'शहर के अनुसार केंद्र फ़िल्टर करें' : 'Filter facilities by city'}
            value={selectedCity}
            onChange={(e) => onSelectCity(e.target.value)}
            disabled={cities.length === 0}
            className="w-auto min-w-[140px] text-xs py-1.5"
          >
            {cities.length === 0 ? (
              <option value="" disabled>
                {isHi ? 'कोई पंजीकृत शहर नहीं' : 'No registered cities'}
              </option>
            ) : (
              cities.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))
            )}
          </Select>
        </div>

        <DataTableShell>
          <DataTable>
            <DataTableHead>
              <tr>
                <th className="px-4 py-2.5">{t('admin.colFacility')}</th>
                <th className="px-4 py-2.5">{t('admin.colCategory')}</th>
                <th className="px-4 py-2.5">{t('admin.colAddress')}</th>
                <th className="px-4 py-2.5">{t('admin.colStatus')}</th>
              </tr>
            </DataTableHead>
            <tbody className="divide-y divide-[#D8E0DC] dark:divide-[#1E354D]">
              {facilities.length === 0 ? (
                <tr>
                  <td colSpan={4} className="px-4 py-6 text-center text-[#5A6778] dark:text-[#8EA3B8]">
                    {isHi
                      ? `${selectedCity} में कोई पंजीकृत केंद्र नहीं है।`
                      : `No registered facilities in ${selectedCity}.`}
                  </td>
                </tr>
              ) : (
                facilities.map((fac) => (
                  <tr
                    key={fac.id}
                    className="hover:bg-[#F8FAF7] dark:hover:bg-[#12273D]/50 transition-colors"
                  >
                    <td className="px-4 py-2.5 font-medium text-[#0B2035] dark:text-[#EDF2F6]">
                      {fac.name}
                    </td>
                    <td className="px-4 py-2.5 capitalize text-[#344054] dark:text-[#C4D1DE]">
                      {t(`categories.${fac.category}`) !== `categories.${fac.category}`
                        ? t(`categories.${fac.category}`)
                        : fac.category.replace(/_/g, ' ')}
                    </td>
                    <td className="px-4 py-2.5 text-[#5A6778] dark:text-[#8EA3B8]">{fac.address}</td>
                    <td className="px-4 py-2.5">
                      <Badge
                        variant={fac.status?.toUpperCase() === 'ACTIVE' ? 'success' : 'neutral'}
                        size="xs"
                      >
                        {fac.status}
                      </Badge>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </DataTable>
        </DataTableShell>
      </div>

      {/* Infrastructure Health & Diagnostics */}
      <div className="pt-2 border-t border-[#D8E0DC] dark:border-[#1E354D]">
        <HealthPanel
          health={health}
          healthLoading={healthLoading}
          healthError={healthError}
          lastChecked={lastChecked}
          onCheckHealth={() => void checkHealth()}
        />
      </div>

      {/* Accessible Operator Approval Modal */}
      <Dialog
        isOpen={Boolean(approvingUser)}
        onClose={() => setApprovingUser(null)}
        titleId="approval-modal-title"
        maxWidthClass="max-w-lg"
      >
        {approvingUser && (
          <div className="p-6 space-y-5">
            <div className="flex items-center justify-between border-b border-[#D8E0DC] dark:border-[#1E354D] pb-3">
              <h3
                id="approval-modal-title"
                className="text-base font-semibold text-[#0B2035] dark:text-[#EDF2F6]"
              >
                {isHi
                  ? 'स्टाफ़ ऑपरेटर स्वीकृत करें और सेवा डेस्क असाइन करें'
                  : 'Approve Staff Operator & Assign Service Desk'}
              </h3>
              <button
                type="button"
                id="btn-close-approval-modal"
                onClick={() => setApprovingUser(null)}
                aria-label={t('common.close')}
                className="p-1.5 rounded-lg text-[#5A6778] hover:text-[#0B2035] hover:bg-[#F1F4F0] dark:text-[#8EA3B8] dark:hover:text-[#EDF2F6] dark:hover:bg-[#12273D] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#087F78]"
              >
                <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            </div>

            {modalError && (
              <Alert id="modal-approval-error" variant="error">
                {modalError}
              </Alert>
            )}

            <div className="p-3.5 rounded-lg bg-[#F8FAF7] dark:bg-[#12273D]/60 border border-[#D8E0DC] dark:border-[#1E354D] space-y-2 text-xs">
              <div className="flex justify-between gap-2">
                <span className="text-[#5A6778] dark:text-[#8EA3B8]">
                  {isHi ? 'ऑपरेटर का नाम:' : 'Operator name:'}
                </span>
                <strong className="text-[#0B2035] dark:text-[#EDF2F6]">
                  {approvingUser.full_name?.trim() || (isHi ? 'स्टाफ़ सदस्य' : 'Staff Member')}
                </strong>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-[#5A6778] dark:text-[#8EA3B8]">
                  {isHi ? 'ऑपरेटर ईमेल:' : 'Operator email:'}
                </span>
                <span className="font-mono text-[#344054] dark:text-[#C4D1DE]">
                  {approvingUser.email}
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-[#5A6778] dark:text-[#8EA3B8]">
                  {isHi ? 'निर्धारित भूमिका:' : 'Assigned role:'}
                </span>
                <Badge variant="primary" size="xs">
                  {approvingUser.role}
                </Badge>
              </div>
            </div>

            <div className="space-y-1.5">
              <FieldLabel htmlFor="select-operator-service">
                {isHi ? 'सेवा डेस्क काउंटर असाइन करें' : 'Assign service desk counter'}{' '}
                <span className="text-[#B42318]">*</span>
              </FieldLabel>
              <Select
                id="select-operator-service"
                data-testid="select-operator-service"
                value={modalServiceId}
                onChange={(e) => {
                  setModalServiceId(e.target.value)
                  setModalError(null)
                }}
              >
                <option value="">
                  {isHi ? '-- एक संचालन सेवा डेस्क चुनें --' : '-- Select an operational service desk --'}
                </option>
                {services.map((svc) => (
                  <option key={svc.id} value={svc.id}>
                    {svc.name} ({facilityLookup.get(svc.location_id) || (isHi ? 'नागरिक केंद्र' : 'Civic Center')})
                  </option>
                ))}
              </Select>
              <p className="text-[11px] text-[#5A6778] dark:text-[#8EA3B8]">
                {isHi
                  ? 'खाता सक्रियण और सेवा असाइनमेंट एक ही डेटाबेस लेनदेन में दर्ज किए जाते हैं।'
                  : 'Account activation and service assignment are committed in one database transaction.'}
              </p>
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-[#D8E0DC] dark:border-[#1E354D]">
              <Button
                type="button"
                id="btn-cancel-approval"
                variant="outline"
                size="sm"
                onClick={() => setApprovingUser(null)}
                disabled={isApproving}
              >
                {t('common.cancel')}
              </Button>
              <Button
                type="button"
                id="btn-confirm-approval"
                data-testid="btn-confirm-approval"
                variant="success"
                size="sm"
                disabled={isApproving}
                isLoading={isApproving}
                loadingText={isHi ? 'सक्रिय किया जा रहा है…' : 'Activating...'}
                onClick={() => void handleConfirmApproval()}
              >
                {isHi ? 'पुष्टि करें और ऑपरेटर सक्रिय करें' : 'Confirm & Activate Operator'}
              </Button>
            </div>
          </div>
        )}
      </Dialog>
    </Card>
  )
}
