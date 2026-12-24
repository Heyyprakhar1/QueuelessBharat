import type React from 'react'
import { useLanguage } from '../i18n'
import { BrandMark } from './ui'

export const Footer: React.FC = () => {
  const { t } = useLanguage()

  return (
    <footer className="border-t border-[#D8E0DC] dark:border-[#1E354D] bg-white dark:bg-[#0D1E30] py-6 transition-colors">
      <div className="max-w-[1440px] mx-auto px-4 sm:px-6 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-[#5A6778] dark:text-[#8EA3B8]">
        <div className="flex items-center gap-2">
          <BrandMark size={20} />
          <span className="font-medium text-[#344054] dark:text-[#C4D1DE]">
            {t('footer.title')}
          </span>
        </div>
        <div className="text-[11px] text-center sm:text-right leading-relaxed">
          {t('footer.subtitle')}
        </div>
      </div>
    </footer>
  )
}
