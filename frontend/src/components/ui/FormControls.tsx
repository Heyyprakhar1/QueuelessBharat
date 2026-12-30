import type React from 'react'
import { useOptionalLanguage } from '../../i18n'

export const controlClassName =
  'w-full text-sm min-h-[40px] border border-[var(--qb-border-strong)] rounded-[9px] px-3 py-2 bg-[var(--qb-surface)] text-[var(--qb-text)] placeholder:text-[var(--qb-text-muted)] transition-colors duration-[var(--qb-motion-fast)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--qb-ring)] focus-visible:border-[var(--qb-accent)] disabled:bg-[var(--qb-surface-subtle)] disabled:text-[var(--qb-text-muted)] disabled:cursor-not-allowed'

export interface FieldLabelProps extends React.LabelHTMLAttributes<HTMLLabelElement> {
  children: React.ReactNode
}

export const FieldLabel: React.FC<FieldLabelProps> = ({ className = '', children, ...props }) => (
  <label
    className={`block text-[13px] font-medium text-[var(--qb-text-secondary)] mb-1.5 ${className}`}
    {...props}
  >
    {children}
  </label>
)

export interface InputProps extends React.InputHTMLAttributes<HTMLInputElement> {}

export const Input: React.FC<InputProps> = ({ className = '', ...props }) => (
  <input className={`${controlClassName} ${className}`} {...props} />
)

export interface SelectProps extends React.SelectHTMLAttributes<HTMLSelectElement> {
  children: React.ReactNode
}

export const Select: React.FC<SelectProps> = ({ className = '', children, ...props }) => (
  <select className={`${controlClassName} cursor-pointer ${className}`} {...props}>
    {children}
  </select>
)

export interface SearchInputProps extends Omit<React.InputHTMLAttributes<HTMLInputElement>, 'type'> {
  onClear?: () => void
}

export const SearchInput: React.FC<SearchInputProps> = ({
  className = '',
  value,
  onClear,
  ...props
}) => {
  const langCtx = useOptionalLanguage()
  const clearLabel = langCtx?.language === 'hi' ? 'खोज साफ़ करें' : 'Clear search'
  return (
    <div className="relative">
      <svg
        className="w-4 h-4 text-[var(--qb-text-muted)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
        fill="none"
        viewBox="0 0 24 24"
        stroke="currentColor"
        strokeWidth={1.85}
        aria-hidden="true"
      >
        <path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
      </svg>
      <input
        type="search"
        value={value}
        className={`${controlClassName} pl-9 ${value && onClear ? 'pr-9' : ''} ${className}`}
        {...props}
      />
      {value && onClear && (
        <button
          type="button"
          onClick={onClear}
          aria-label={clearLabel}
          className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-[var(--qb-text-muted)] hover:text-[var(--qb-text)] cursor-pointer rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--qb-ring)]"
        >
          <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
          </svg>
        </button>
      )}
    </div>
  )
}
