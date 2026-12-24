import type React from 'react'
import { Link } from 'react-router-dom'

interface CategoryCardProps {
  to: string
  icon: React.ReactNode
  dotColor: string
  title: string
  subtitle: string
}

/**
 * Approachable, recognizable service category card (Civic Path warmth)
 * with tightly paired line icon + muted mineral dot (Wayfinder craft).
 */
export const CategoryCard: React.FC<CategoryCardProps> = ({
  to,
  icon,
  dotColor,
  title,
  subtitle,
}) => {
  return (
    <Link
      to={to}
      className="group flex flex-col gap-2.5 p-3.5 sm:px-3 sm:py-3.5 min-h-[84px] sm:min-h-[88px] rounded-xl bg-[var(--qb-surface)] sm:bg-transparent border border-[var(--qb-border)] sm:border-transparent hover:bg-[var(--qb-surface)] hover:border-[var(--qb-border)] hover:shadow-[0_4px_16px_rgba(16,20,23,0.06)] dark:hover:shadow-[0_6px_18px_rgba(0,0,0,0.35)] transition-[background-color,border-color,box-shadow] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--qb-ring)]"
    >
      <div className="inline-flex items-center gap-2 text-[var(--qb-text-secondary)] group-hover:text-[var(--qb-accent)] transition-colors">
        {icon}
        <span
          aria-hidden="true"
          className="w-1.5 h-1.5 rounded-full shrink-0"
          style={{ backgroundColor: dotColor }}
        />
      </div>
      <div className="min-w-0">
        <div className="text-sm font-semibold text-[var(--qb-text)] leading-snug">{title}</div>
        <div className="text-xs text-[var(--qb-text-muted)] mt-0.5 leading-snug">{subtitle}</div>
      </div>
    </Link>
  )
}
