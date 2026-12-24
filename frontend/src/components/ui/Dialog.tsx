import type React from 'react'
import { useEffect, useRef } from 'react'

export interface DialogProps {
  isOpen: boolean
  onClose: () => void
  titleId: string
  children: React.ReactNode
  maxWidthClass?: string
  closeOnBackdrop?: boolean
}

const FOCUSABLE_SELECTOR =
  'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])'

/**
 * Accessible modal dialog with Escape key dismissal, initial focus,
 * Tab/Shift+Tab focus trap, and focus return to the invoking control.
 */
export const Dialog: React.FC<DialogProps> = ({
  isOpen,
  onClose,
  titleId,
  children,
  maxWidthClass = 'max-w-md',
  closeOnBackdrop = true,
}) => {
  const containerRef = useRef<HTMLDivElement>(null)
  const previousFocusRef = useRef<HTMLElement | null>(null)
  const onCloseRef = useRef(onClose)

  useEffect(() => {
    onCloseRef.current = onClose
  }, [onClose])

  useEffect(() => {
    if (!isOpen) return

    previousFocusRef.current = document.activeElement as HTMLElement | null
    const prevOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'

    const focusFirst = () => {
      const el = containerRef.current
      if (!el) return
      const focusables = el.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)
      if (focusables.length > 0) {
        focusables[0].focus()
      } else {
        el.focus()
      }
    }
    const rafId = requestAnimationFrame(focusFirst)

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        onCloseRef.current()
        return
      }
      if (event.key === 'Tab' && containerRef.current) {
        const focusables = Array.from(
          containerRef.current.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)
        ).filter((node) => node.offsetParent !== null)
        if (focusables.length === 0) return
        const first = focusables[0]
        const last = focusables[focusables.length - 1]
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault()
          last.focus()
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault()
          first.focus()
        }
      }
    }

    document.addEventListener('keydown', handleKeyDown)
    return () => {
      cancelAnimationFrame(rafId)
      document.removeEventListener('keydown', handleKeyDown)
      document.body.style.overflow = prevOverflow
      const prev = previousFocusRef.current
      if (prev && typeof prev.focus === 'function' && document.contains(prev)) {
        prev.focus()
      }
    }
  }, [isOpen])

  if (!isOpen) return null

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      className="fixed inset-0 bg-[#0B2035]/60 backdrop-blur-[2px] flex items-center justify-center z-50 p-4 overflow-y-auto"
      onMouseDown={(e) => {
        if (closeOnBackdrop && e.target === e.currentTarget) {
          onClose()
        }
      }}
    >
      <div
        ref={containerRef}
        tabIndex={-1}
        className={`bg-white dark:bg-[#0D1E30] rounded-xl shadow-xl border border-[#D8E0DC] dark:border-[#1E354D] ${maxWidthClass} w-full overflow-hidden text-[#0B2035] dark:text-[#EDF2F6] focus:outline-none`}
      >
        <div className="qb-brand-rule" aria-hidden="true" />
        {children}
      </div>
    </div>
  )
}
