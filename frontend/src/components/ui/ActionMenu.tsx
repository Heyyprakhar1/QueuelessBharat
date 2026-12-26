import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import type React from 'react'
import { createPortal } from 'react-dom'

export interface ActionMenuItem {
  id: string
  label: string
  description?: string
  destructive?: boolean
  disabled?: boolean
  disabledReason?: string
  onSelect: () => void
}

interface ActionMenuProps {
  ariaLabel: string
  items: ActionMenuItem[]
  disabled?: boolean
  testId?: string
}

/**
 * Accessible, portal-positioned contextual overflow menu.
 * Renders outside table scroll containers so menus are never clipped.
 * Supports keyboard navigation (Arrows, Home, End, Escape), focus restoration,
 * touch interaction, and explicit disabled reasons.
 */
export const ActionMenu: React.FC<ActionMenuProps> = ({
  ariaLabel,
  items,
  disabled = false,
  testId,
}) => {
  const menuId = useId()
  const triggerRef = useRef<HTMLButtonElement | null>(null)
  const menuRef = useRef<HTMLDivElement | null>(null)
  const [open, setOpen] = useState(false)
  const [pos, setPos] = useState<{ top: number; left: number; ready: boolean }>({
    top: 0,
    left: 0,
    ready: false,
  })

  const visibleItems = items.filter(Boolean)

  const closeMenu = useCallback((restoreFocus = true) => {
    setOpen(false)
    setPos((prev) => ({ ...prev, ready: false }))
    if (restoreFocus) {
      window.requestAnimationFrame(() => {
        triggerRef.current?.focus()
      })
    }
  }, [])

  const updatePosition = useCallback(() => {
    const trigger = triggerRef.current
    const menu = menuRef.current
    if (!trigger) return
    const rect = trigger.getBoundingClientRect()
    const menuWidth = menu?.offsetWidth || 228
    const menuHeight = menu?.offsetHeight || 180
    const viewportW = window.innerWidth
    const viewportH = window.innerHeight
    const pad = 8

    let left = rect.right - menuWidth
    if (left < pad) left = pad
    if (left + menuWidth > viewportW - pad) left = Math.max(pad, viewportW - menuWidth - pad)

    const spaceBelow = viewportH - rect.bottom
    const openUp = spaceBelow < menuHeight + 12 && rect.top > menuHeight + 12
    const top = openUp
      ? Math.max(pad, rect.top - menuHeight - 6)
      : Math.min(viewportH - menuHeight - pad, rect.bottom + 6)

    setPos({ top, left, ready: true })
  }, [])

  useLayoutEffect(() => {
    if (!open) return
    updatePosition()
    const focusFirst = window.requestAnimationFrame(() => {
      const buttons = menuRef.current?.querySelectorAll<HTMLButtonElement>(
        '[role="menuitem"]:not([disabled])'
      )
      buttons?.[0]?.focus()
    })
    return () => window.cancelAnimationFrame(focusFirst)
  }, [open, updatePosition])

  useEffect(() => {
    if (!open) return
    const onPointerDown = (e: MouseEvent | TouchEvent) => {
      const target = e.target as Node | null
      if (!target) return
      if (triggerRef.current?.contains(target) || menuRef.current?.contains(target)) return
      closeMenu(false)
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        closeMenu(true)
        return
      }
      if (e.key === 'Tab') {
        closeMenu(false)
        return
      }
      const menuEl = menuRef.current
      if (!menuEl) return
      const focusables = Array.from(
        menuEl.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not([disabled])')
      )
      if (focusables.length === 0) return
      const currentIdx = focusables.indexOf(document.activeElement as HTMLButtonElement)
      if (e.key === 'ArrowDown') {
        e.preventDefault()
        focusables[(currentIdx + 1) % focusables.length].focus()
      } else if (e.key === 'ArrowUp') {
        e.preventDefault()
        focusables[(currentIdx - 1 + focusables.length) % focusables.length].focus()
      } else if (e.key === 'Home') {
        e.preventDefault()
        focusables[0].focus()
      } else if (e.key === 'End') {
        e.preventDefault()
        focusables[focusables.length - 1].focus()
      }
    }
    const onScrollOrResize = () => updatePosition()

    document.addEventListener('mousedown', onPointerDown)
    document.addEventListener('touchstart', onPointerDown)
    document.addEventListener('keydown', onKeyDown, true)
    window.addEventListener('resize', onScrollOrResize)
    window.addEventListener('scroll', onScrollOrResize, true)
    return () => {
      document.removeEventListener('mousedown', onPointerDown)
      document.removeEventListener('touchstart', onPointerDown)
      document.removeEventListener('keydown', onKeyDown, true)
      window.removeEventListener('resize', onScrollOrResize)
      window.removeEventListener('scroll', onScrollOrResize, true)
    }
  }, [open, closeMenu, updatePosition])

  if (visibleItems.length === 0) return null

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        data-testid={testId}
        aria-label={ariaLabel}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        disabled={disabled}
        onClick={() => (open ? closeMenu(true) : setOpen(true))}
        className="inline-flex items-center justify-center w-8 h-8 rounded-[7px] border border-[var(--qb-border-strong)] bg-[var(--qb-surface)] hover:bg-[var(--qb-surface-subtle)] text-[var(--qb-text-secondary)] hover:text-[var(--qb-text)] cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--qb-ring)]"
      >
        <svg
          className="w-4 h-4"
          viewBox="0 0 24 24"
          fill="currentColor"
          aria-hidden="true"
        >
          <circle cx="5" cy="12" r="1.75" />
          <circle cx="12" cy="12" r="1.75" />
          <circle cx="19" cy="12" r="1.75" />
        </svg>
      </button>

      {open &&
        createPortal(
          <div
            ref={menuRef}
            id={menuId}
            role="menu"
            aria-label={ariaLabel}
            style={{
              position: 'fixed',
              top: `${pos.top}px`,
              left: `${pos.left}px`,
              visibility: pos.ready ? 'visible' : 'hidden',
            }}
            className="z-[90] w-[240px] py-1.5 rounded-[9px] border border-[var(--qb-border-strong)] bg-[var(--qb-surface)] shadow-[0_12px_32px_rgba(16,20,23,0.18)] dark:shadow-[0_14px_36px_rgba(0,0,0,0.62)] text-left"
          >
            {visibleItems.map((item) => (
              <button
                key={item.id}
                type="button"
                role="menuitem"
                disabled={item.disabled}
                aria-disabled={item.disabled || undefined}
                onClick={() => {
                  if (item.disabled) return
                  closeMenu(true)
                  item.onSelect()
                }}
                className={`w-full px-3 py-2 text-left flex flex-col gap-0.5 transition-colors focus-visible:outline-none focus-visible:bg-[var(--qb-surface-subtle)] ${
                  item.disabled
                    ? 'opacity-55 cursor-not-allowed'
                    : item.destructive
                      ? 'text-[var(--qb-err-ink)] hover:bg-[var(--qb-err-bg)] cursor-pointer'
                      : 'text-[var(--qb-text)] hover:bg-[var(--qb-surface-subtle)] cursor-pointer'
                }`}
              >
                <span className="text-[12.5px] font-medium leading-tight">{item.label}</span>
                {item.disabled && item.disabledReason ? (
                  <span className="text-[11px] leading-snug text-[var(--qb-text-muted)]">
                    {item.disabledReason}
                  </span>
                ) : item.description ? (
                  <span className="text-[11px] leading-snug text-[var(--qb-text-muted)]">
                    {item.description}
                  </span>
                ) : null}
              </button>
            ))}
          </div>,
          document.body
        )}
    </>
  )
}
