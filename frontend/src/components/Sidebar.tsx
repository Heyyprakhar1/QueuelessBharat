import type React from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { useLanguage } from '../i18n'

export type SidebarTab = 'home' | 'findServices' | 'myTokens' | 'nearbyCenters' | 'citizenGuide'

interface SidebarProps {
  activeTokenCount?: number
}

const scrollToTarget = (targetId: string) => {
  const el = document.getElementById(targetId)
  if (el) {
    el.scrollIntoView({ behavior: 'smooth' })
    return
  }
  let attempts = 0
  const retry = () => {
    attempts += 1
    const target = document.getElementById(targetId)
    if (target) {
      target.scrollIntoView({ behavior: 'smooth' })
    } else if (attempts < 15) {
      requestAnimationFrame(retry)
    }
  }
  requestAnimationFrame(retry)
}

export const Sidebar: React.FC<SidebarProps> = ({ activeTokenCount = 0 }) => {
  const { language, t } = useLanguage()
  const isHi = language === 'hi'
  const location = useLocation()
  const navigate = useNavigate()
  const isTokensRoute = location.pathname === '/tokens'

  const navItems: Array<{
    id: SidebarTab
    label: string
    to: string
    sectionId?: string
    badge?: number
    icon: React.ReactNode
  }> = [
    {
      id: 'findServices',
      label: t('sidebar.findServices'),
      to: '/',
      sectionId: 'service-discovery-heading',
      icon: (
        <svg className="w-4 h-4 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.75} aria-hidden="true">
          <path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
        </svg>
      ),
    },
    {
      id: 'myTokens',
      label: t('sidebar.myTokens'),
      to: '/tokens',
      badge: activeTokenCount > 0 ? activeTokenCount : undefined,
      icon: (
        <svg className="w-4 h-4 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.75} aria-hidden="true">
          <path strokeLinecap="round" strokeLinejoin="round" d="M15 5v2m0 4v2m0 4v2M5 5a2 2 0 00-2 2v3a2 2 0 110 4v3a2 2 0 002 2h14a2 2 0 002-2v-3a2 2 0 110-4V7a2 2 0 00-2-2H5z" />
        </svg>
      ),
    },
    {
      id: 'nearbyCenters',
      label: t('sidebar.nearbyCenters'),
      to: '/',
      sectionId: 'facility-spatial-card',
      icon: (
        <svg className="w-4 h-4 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.75} aria-hidden="true">
          <path strokeLinecap="round" strokeLinejoin="round" d="M17.657 16.657L13.414 20.9a1.998 1.998 0 01-2.827 0l-4.244-4.243a8 8 0 1111.314 0z" />
          <path strokeLinecap="round" strokeLinejoin="round" d="M15 11a3 3 0 11-6 0 3 3 0 016 0z" />
        </svg>
      ),
    },
    {
      id: 'citizenGuide',
      label: t('sidebar.citizenGuide'),
      to: '/',
      sectionId: 'smart-visit-planner-section',
      icon: (
        <svg className="w-4 h-4 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.75} aria-hidden="true">
          <path strokeLinecap="round" strokeLinejoin="round" d="M12 6.253v13m0-13C10.832 5.477 9.246 5 7.5 5S4.168 5.477 3 6.253v13C4.168 18.477 5.754 18 7.5 18s3.332.477 4.5 1.253m0-13C13.168 5.477 14.754 5 16.5 5c1.747 0 3.332.477 4.5 1.253v13C19.832 18.477 18.247 18 16.5 18c-1.746 0-3.332.477-4.5 1.253" />
        </svg>
      ),
    },
  ]

  const isItemActive = (id: SidebarTab) => {
    if (id === 'myTokens') return isTokensRoute
    if (id === 'findServices') return !isTokensRoute
    return false
  }

  const handleClick = (item: (typeof navItems)[number]) => {
    if (location.pathname !== item.to) {
      navigate(item.to)
    }
    if (item.sectionId) {
      scrollToTarget(item.sectionId)
    }
  }

  return (
    <>
      {/* Desktop Left Navigation Rail */}
      <aside
        aria-label={isHi ? 'नागरिक नेविगेशन' : 'Civic Navigation'}
        className="hidden lg:flex flex-col justify-between w-52 xl:w-56 shrink-0 border-r border-[#D8E0DC] dark:border-[#1E354D] bg-white/60 dark:bg-[#0B1B2B]/60 p-4"
      >
        <nav className="space-y-1">
          <div className="text-xs font-medium text-[#5A6778] dark:text-[#8EA3B8] px-3 pb-2">
            {isHi ? 'मेनू' : 'Navigation'}
          </div>
          {navItems.map((item) => {
            const active = isItemActive(item.id)
            return (
              <button
                key={item.id}
                type="button"
                aria-current={active ? 'page' : undefined}
                onClick={() => handleClick(item)}
                className={`w-full flex items-center justify-between h-9 px-3 rounded-lg text-xs font-medium transition-colors cursor-pointer text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#087F78] dark:focus-visible:ring-[#2BB5AC] ${
                  active
                    ? 'bg-[#E6F4F2] dark:bg-[#0D3333] text-[#066761] dark:text-[#7CE0D9] font-semibold'
                    : 'text-[#344054] dark:text-[#9FB2C5] hover:bg-[#F1F4F0] dark:hover:bg-[#12273D] hover:text-[#0B2035] dark:hover:text-[#EDF2F6]'
                }`}
              >
                <span className="flex items-center gap-2.5 truncate">
                  {item.icon}
                  <span className="truncate">{item.label}</span>
                </span>
                {item.badge !== undefined && (
                  <span className="px-1.5 py-0.5 rounded-full text-[10px] font-semibold bg-[#087F78] text-white tabular-nums">
                    {item.badge}
                  </span>
                )}
              </button>
            )
          })}
        </nav>

        <div className="pt-4 border-t border-[#E7ECE9] dark:border-[#1E354D] px-2 space-y-1">
          <div className="flex items-center gap-2 text-[11px] font-medium text-[#5A6778] dark:text-[#8EA3B8]">
            <span className="w-1.5 h-1.5 rounded-full bg-[#D99B45] shrink-0" aria-hidden="true" />
            <span>
              {isHi ? 'डेमो निर्देशिका मोड' : 'Demo catalog mode'}
            </span>
          </div>
          <p className="text-[11px] text-[#5A6778] dark:text-[#6B8299] leading-snug">
            {isHi
              ? 'केवल परीक्षण के लिए सिमुलेटेड डेटा'
              : 'Simulated telemetry for evaluation'}
          </p>
        </div>
      </aside>

      {/* Mobile / Tablet Horizontal Nav Strip */}
      <nav
        aria-label={isHi ? 'मोबाइल नागरिक नेविगेशन' : 'Mobile Civic Navigation'}
        className="flex lg:hidden overflow-x-auto no-scrollbar gap-1.5 px-3 py-2 bg-white dark:bg-[#0D1E30] border-b border-[#D8E0DC] dark:border-[#1E354D]"
      >
        {navItems.map((item) => {
          const active = isItemActive(item.id)
          return (
            <button
              key={item.id}
              type="button"
              aria-current={active ? 'page' : undefined}
              onClick={() => handleClick(item)}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#087F78] ${
                active
                  ? 'bg-[#087F78] text-white font-semibold'
                  : 'bg-[#F1F4F0] dark:bg-[#12273D] text-[#344054] dark:text-[#C4D1DE] border border-[#D8E0DC] dark:border-[#1E354D]'
              }`}
            >
              {item.icon}
              <span>{item.label}</span>
              {item.badge !== undefined && (
                <span className="px-1.5 py-0.5 rounded-full text-[10px] font-semibold bg-white text-[#066761] tabular-nums">
                  {item.badge}
                </span>
              )}
            </button>
          )
        })}
      </nav>
    </>
  )
}

export default Sidebar
