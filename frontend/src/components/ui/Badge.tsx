import type React from 'react'

export interface BadgeProps extends React.HTMLAttributes<HTMLSpanElement> {
  variant?: 'neutral' | 'primary' | 'success' | 'warning' | 'danger' | 'navy'
  size?: 'xs' | 'sm' | 'md'
  dot?: boolean
  children: React.ReactNode
}

export const Badge: React.FC<BadgeProps> = ({
  variant = 'neutral',
  size = 'md',
  dot = false,
  className = '',
  children,
  ...props
}) => {
  const sizeStyles = {
    xs: 'text-[10px] px-1.5 py-0.5 rounded font-semibold tracking-wide gap-1',
    sm: 'text-[11px] px-2 py-0.5 rounded-md font-medium gap-1.5',
    md: 'text-xs px-2.5 py-1 rounded-md font-medium gap-1.5',
  }[size]

  const variantStyles = {
    neutral:
      'bg-[#F1F4F0] text-[#344054] border border-[#D8E0DC] dark:bg-[#12273D] dark:text-[#C4D1DE] dark:border-[#1E354D]',
    primary:
      'bg-[#E6F4F2] text-[#066761] border border-[#B7DFDB] dark:bg-[#0D3333] dark:text-[#7CE0D9] dark:border-[#1C5552]',
    navy:
      'bg-[#E8EEF4] text-[#0B2035] border border-[#C6D4E2] dark:bg-[#132B44] dark:text-[#D1DFEC] dark:border-[#244363]',
    success:
      'bg-[#ECFDF3] text-[#067647] border border-[#ABEFC6] dark:bg-[#0B2E20] dark:text-[#75E0A7] dark:border-[#165438]',
    warning:
      'bg-[#FBF4E6] text-[#8A5A12] border border-[#EAD09B] dark:bg-[#2F230E] dark:text-[#F0C878] dark:border-[#5C441A]',
    danger:
      'bg-[#FEF3F2] text-[#B42318] border border-[#FECDCA] dark:bg-[#331614] dark:text-[#FDA29B] dark:border-[#5E2622]',
  }[variant]

  const dotStyles = {
    neutral: 'bg-[#667085] dark:bg-[#8EA3B8]',
    primary: 'bg-[#087F78] dark:bg-[#2BB5AC]',
    navy: 'bg-[#0B2035] dark:bg-[#7FA1C3]',
    success: 'bg-[#079455] dark:bg-[#47CD89]',
    warning: 'bg-[#D99B45]',
    danger: 'bg-[#D92D20] dark:bg-[#F97066]',
  }[variant]

  return (
    <span
      className={`inline-flex items-center shrink-0 ${sizeStyles} ${variantStyles} ${className}`}
      {...props}
    >
      {dot && (
        <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${dotStyles}`} aria-hidden="true" />
      )}
      <span>{children}</span>
    </span>
  )
}
