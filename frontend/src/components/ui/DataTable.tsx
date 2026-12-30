import type React from 'react'

export const DataTableShell: React.FC<React.HTMLAttributes<HTMLDivElement>> = ({
  className = '',
  children,
  ...props
}) => (
  <div
    className={`overflow-x-auto border border-[var(--qb-border)] rounded-xl bg-[var(--qb-surface)] ${className}`}
    {...props}
  >
    {children}
  </div>
)

export const DataTable: React.FC<React.TableHTMLAttributes<HTMLTableElement>> = ({
  className = '',
  children,
  ...props
}) => (
  <table className={`w-full text-[13px] text-left border-collapse ${className}`} {...props}>
    {children}
  </table>
)

export const DataTableHead: React.FC<React.HTMLAttributes<HTMLTableSectionElement>> = ({
  className = '',
  children,
  ...props
}) => (
  <thead
    className={`bg-[var(--qb-surface-subtle)] text-[var(--qb-text-secondary)] font-semibold border-b border-[var(--qb-border)] ${className}`}
    {...props}
  >
    {children}
  </thead>
)
