import type React from 'react'

export const DataTableShell: React.FC<React.HTMLAttributes<HTMLDivElement>> = ({
  className = '',
  children,
  ...props
}) => (
  <div
    className={`overflow-x-auto border border-[#D8E0DC] dark:border-[#1E354D] rounded-xl bg-white dark:bg-[#0D1E30] ${className}`}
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
  <table className={`w-full text-xs text-left border-collapse ${className}`} {...props}>
    {children}
  </table>
)

export const DataTableHead: React.FC<React.HTMLAttributes<HTMLTableSectionElement>> = ({
  className = '',
  children,
  ...props
}) => (
  <thead
    className={`bg-[#F1F4F0] dark:bg-[#12273D] text-[#344054] dark:text-[#C4D1DE] font-semibold border-b border-[#D8E0DC] dark:border-[#1E354D] ${className}`}
    {...props}
  >
    {children}
  </thead>
)
