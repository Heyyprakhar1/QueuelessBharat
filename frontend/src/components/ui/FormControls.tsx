import type React from 'react'

export const controlClassName =
  'w-full text-sm border border-[#C9D3CE] dark:border-[#2D4A66] rounded-lg px-3 py-2 bg-white dark:bg-[#12273D] text-[#0B2035] dark:text-[#EDF2F6] placeholder-[#7B8794] dark:placeholder-[#6B8299] transition-colors focus:outline-none focus:ring-2 focus:ring-[#087F78] dark:focus:ring-[#2BB5AC] focus:border-transparent disabled:bg-[#F1F4F0] dark:disabled:bg-[#0A1828] disabled:text-[#667085] dark:disabled:text-[#5C738A] disabled:cursor-not-allowed'

export interface FieldLabelProps extends React.LabelHTMLAttributes<HTMLLabelElement> {
  children: React.ReactNode
}

export const FieldLabel: React.FC<FieldLabelProps> = ({ className = '', children, ...props }) => (
  <label
    className={`block text-xs font-medium text-[#344054] dark:text-[#C4D1DE] mb-1.5 ${className}`}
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
}) => (
  <div className="relative">
    <svg
      className="w-4 h-4 text-[#5A6778] dark:text-[#8EA3B8] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
      fill="none"
      viewBox="0 0 24 24"
      stroke="currentColor"
      strokeWidth={1.75}
      aria-hidden="true"
    >
      <path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
    </svg>
    <input
      type="search"
      value={value}
      className={`${controlClassName} pl-9 ${value && onClear ? 'pr-8' : ''} ${className}`}
      {...props}
    />
    {value && onClear && (
      <button
        type="button"
        onClick={onClear}
        aria-label="Clear search"
        className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-[#5A6778] hover:text-[#0B2035] dark:text-[#8EA3B8] dark:hover:text-[#EDF2F6] cursor-pointer rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#087F78]"
      >
        <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
        </svg>
      </button>
    )}
  </div>
)
