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
      className="group flex flex-col gap-2.5 p-3.5 sm:p-4 min-h-[88px] sm:min-h-[96px] rounded-xl bg-[var(--qb-surface)] border border-[var(--qb-border)] hover:border-[var(--qb-accent)]/55 hover:shadow-[var(--qb-shadow-card)] transition-[background-color,border-color,box-shadow] duration-[var(--qb-motion-fast)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--qb-ring)]"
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
