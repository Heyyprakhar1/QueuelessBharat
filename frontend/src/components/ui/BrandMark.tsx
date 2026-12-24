import type React from 'react'

interface BrandMarkProps {
  size?: number
  className?: string
  title?: string
}

/**
 * Original QueuelessBharat geometric mark: three ordered queue lines resolving
 * into a single open forward slot, anchored by a restrained saffron dot.
 * Contains no official government emblems.
 */
export const BrandMark: React.FC<BrandMarkProps> = ({
  size = 32,
  className = '',
  title,
}) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 32 32"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    className={`shrink-0 ${className}`}
    role={title ? 'img' : undefined}
    aria-label={title}
    aria-hidden={title ? undefined : true}
  >
    <rect width="32" height="32" rx="8" fill="#0B2035" />
    <rect x="6.5" y="9" width="11" height="2.6" rx="1.3" fill="#F8FAF7" />
    <rect x="6.5" y="14.7" width="14.5" height="2.6" rx="1.3" fill="#2BB5AC" />
    <rect x="6.5" y="20.4" width="11" height="2.6" rx="1.3" fill="#F8FAF7" fillOpacity="0.72" />
    <path
      d="M20.5 10.3L25.5 16L20.5 21.7"
      stroke="#F8FAF7"
      strokeWidth="2.4"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <circle cx="25.2" cy="8.2" r="2" fill="#D99B45" />
  </svg>
)

export default BrandMark
