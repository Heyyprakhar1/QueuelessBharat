import type React from 'react'
import { createContext, useCallback, useContext, useState } from 'react'
import { useOptionalLanguage } from '../i18n'

interface ToastItem {
  id: number
  message: string
  tone: 'success' | 'error' | 'info'
}

interface ControlToastContextValue {
  notify: (message: string, tone?: 'success' | 'error' | 'info') => void
}

const ControlToastContext = createContext<ControlToastContextValue>({
  notify: () => {},
})

let nextToastId = 1

export const ControlToastProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [items, setItems] = useState<ToastItem[]>([])
  const langCtx = useOptionalLanguage()
  const dismissLabel = langCtx?.language === 'hi' ? 'सूचना बंद करें' : 'Dismiss notification'

  const dismiss = useCallback((id: number) => {
    setItems((prev) => prev.filter((item) => item.id !== id))
  }, [])

  const notify = useCallback((message: string, tone: 'success' | 'error' | 'info' = 'success') => {
    const id = nextToastId++
    setItems((prev) => [...prev.slice(-2), { id, message, tone }])
    setTimeout(() => {
      setItems((prev) => prev.filter((item) => item.id !== id))
    }, 4500)
  }, [])

  return (
    <ControlToastContext.Provider value={{ notify }}>
      {children}
      {/* Non-blocking top-right toast stack (does not cover sticky form actions) */}
      <div
        aria-live="polite"
        className="fixed top-16 right-4 z-[70] flex flex-col gap-2 max-w-[360px] w-[calc(100vw-2rem)] pointer-events-none"
      >
        {items.map((item) => {
          const toneCls =
            item.tone === 'error'
              ? 'bg-[var(--qb-err-bg)] border-[var(--qb-err-line)] text-[var(--qb-err-ink)]'
              : item.tone === 'info'
                ? 'bg-[var(--ctrl-info-bg)] border-[var(--ctrl-info-line)] text-[var(--ctrl-info-ink)]'
                : 'bg-[var(--qb-btn-dark-bg)] border-transparent text-[var(--qb-btn-dark-ink)]'
          return (
            <div
              key={item.id}
              role={item.tone === 'error' ? 'alert' : 'status'}
              className={`pointer-events-auto flex items-start justify-between gap-3 px-3.5 py-2.5 rounded-lg border shadow-lg text-[13px] font-medium ${toneCls}`}
            >
              <span className="leading-snug">{item.message}</span>
              <button
                type="button"
                aria-label={dismissLabel}
                onClick={() => dismiss(item.id)}
                className="opacity-75 hover:opacity-100 cursor-pointer text-base leading-none shrink-0"
              >
                &times;
              </button>
            </div>
          )
        })}
      </div>
    </ControlToastContext.Provider>
  )
}

export function useControlToast(): ControlToastContextValue {
  return useContext(ControlToastContext)
}
