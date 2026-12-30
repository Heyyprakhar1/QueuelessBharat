import { useEffect } from 'react'
import type React from 'react'
import { Link } from 'react-router-dom'
import { useLanguage } from '../i18n'

/**
 * Concise, factually accurate DRAFT English–Hindi privacy notice.
 * Does NOT claim legal compliance, certification, or finalized DPDP retention windows.
 */
export const CitizenPrivacyPage: React.FC = () => {
  const { language } = useLanguage()
  const isHi = language === 'hi'

  useEffect(() => {
    document.title = isHi
      ? 'गोपनीयता सूचना (प्रारूप) — QueuelessBharat'
      : 'Privacy Notice (Draft) — QueuelessBharat'
  }, [isHi])

  return (
    <article className="max-w-3xl mx-auto space-y-6">
      <header className="space-y-2">
        <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-[var(--qb-warn-bg)] border border-[var(--qb-warn-line)] text-[var(--qb-warn-ink)] text-xs font-semibold">
          {isHi
            ? 'प्रारूप (DRAFT) — कानूनी समीक्षा लंबित'
            : 'DRAFT — Pending Legal Review & Approval'}
        </div>
        <h1 className="font-display text-3xl sm:text-[34px] font-medium text-[var(--qb-text)]">
          {isHi ? 'गोपनीयता सूचना' : 'Privacy Notice'}
        </h1>
        <p className="text-sm sm:text-[15px] text-[var(--qb-text-secondary)] leading-relaxed">
          {isHi
            ? 'यह पृष्ठ QueuelessBharat के वर्तमान व्यवहार का तथ्यात्मक विवरण देता है। यह किसी कानूनी अनुपालन या अंतिम डेटा-धारण अवधि का दावा नहीं करता।'
            : 'This page factually describes current QueuelessBharat behavior. It does not claim legal compliance, certification, or finalized data-retention periods.'}
        </p>
      </header>

      <div className="rounded-2xl bg-[var(--qb-surface)] border border-[var(--qb-border)] p-6 space-y-5 text-sm leading-relaxed text-[var(--qb-text-secondary)]">
        <section className="space-y-1.5">
          <h2 className="text-base font-semibold text-[var(--qb-text)]">
            {isHi ? '1. एकत्र की जाने वाली जानकारी' : '1. Information Currently Collected'}
          </h2>
          <p>
            {isHi
              ? 'सार्वजनिक निर्देशिका देखने के लिए किसी खाते की आवश्यकता नहीं है। साइन इन करने पर नाम, ईमेल और प्रमाणीकरण पहचान; कतार में जुड़ने पर टोकन कोड, सेवा ID, स्थिति और समय-चिह्न; तथा वॉक-इन के लिए बिना खाते वाला सामान्य डेस्क लेबल उपयोग होता है।'
              : 'Public directory browsing requires no account. When you sign in, we process your name, email, and authentication identity; when joining a queue, your token code, service ID, status, and timestamps; walk-in entries require no citizen account ID.'}
          </p>
        </section>

        <section className="space-y-1.5">
          <h2 className="text-base font-semibold text-[var(--qb-text)]">
            {isHi ? '2. पहुँच सीमाएँ और सार्वजनिक डिस्प्ले' : '2. Access Boundaries & Public Display'}
          </h2>
          <p>
            {isHi
              ? 'सार्वजनिक प्रतीक्षा स्क्रीन (/display) पर केवल टोकन कोड, स्थिति और काउंटर का नाम दिखता है — कोई नाम, ईमेल या व्यक्तिगत नोट नहीं। स्टाफ़ पहुँच केवल उनकी अधिकृत फ़ैसिलिटी तक सीमित है और CSV निर्यात में व्यक्तिगत डेटा नहीं होता।'
              : 'Public waiting-room screens (/display) show only allowlisted non-personal fields (token code, status, counter name). Staff access is scoped strictly to their authorized facility, and CSV exports contain aggregate non-personal data only.'}
          </p>
        </section>

        <section className="space-y-1.5">
          <h2 className="text-base font-semibold text-[var(--qb-text)]">
            {isHi ? '3. प्रमाणीकरण और ब्राउज़र स्टोरेज' : '3. Authentication & Browser Storage'}
          </h2>
          <p>
            {isHi
              ? 'रिफ्रेश टोकन HttpOnly कुकी में सुरक्षित रहते हैं और एक्सेस टोकन केवल मेमोरी में। ब्राउज़र स्टोरेज में केवल भाषा, थीम, दस्तावेज़ चेकलिस्ट और लॉगआउट पर हटने वाला सक्रिय टोकन संदर्भ रहता है।'
              : 'Refresh tokens live in HttpOnly cookies and access tokens stay in memory only. Browser storage holds only non-sensitive preferences (language, theme, document checklist ticks, and an active token reference cleared on logout).'}
          </p>
        </section>

        <section className="space-y-1.5">
          <h2 className="text-base font-semibold text-[var(--qb-text)]">
            {isHi ? '4. तृतीय-पक्ष सेवाएँ' : '4. Third-Party Services'}
          </h2>
          <p>
            {isHi
              ? 'केवल कॉन्फ़िगर होने पर Google OIDC साइन-इन उपयोग होता है। फ़ॉन्ट और QR कोड स्थानीय रूप से दिए जाते हैं। वर्तमान में कोई SMS, WhatsApp, Web Push या विज्ञापन ट्रैकर उपयोग नहीं होता।'
              : 'Google OIDC is used for sign-in only when configured. Fonts and QR codes are served/generated locally. No SMS, WhatsApp, Web Push, or advertising trackers are currently used.'}
          </p>
        </section>

        <section className="space-y-1.5">
          <h2 className="text-base font-semibold text-[var(--qb-text)]">
            {isHi
              ? '5. डेटा-धारण और विलोपन (स्वीकृति लंबित)'
              : '5. Retention & Deletion (Approval Pending)'}
          </h2>
          <p>
            {isHi
              ? 'अभी केवल समय-सीमा समाप्त auth सत्रों की स्वचालित सफ़ाई उपलब्ध है। नागरिक खातों, कतार इतिहास, अवलोकनों और ऑडिट लॉग के लिए अंतिम धारण अवधि तथा विलोपन व अनामीकरण (anonymization) प्रक्रिया पायलट से पहले मालिक और कानूनी अनुमोदन हेतु लंबित है।'
              : 'Only expired auth-session cleanup is currently automated. Final retention windows and deletion/anonymization procedures for citizen accounts, queue history, observations, and audit logs remain pending owner and legal approval before any real pilot.'}
          </p>
        </section>
      </div>

      <div className="flex flex-wrap gap-3">
        <Link
          to="/help"
          className="inline-flex items-center justify-center min-h-[44px] px-5 rounded-[10px] border border-[var(--qb-border-strong)] bg-[var(--qb-surface)] text-sm font-medium text-[var(--qb-text)] hover:bg-[var(--qb-surface-subtle)]"
        >
          {isHi ? 'सहायता पृष्ठ पर लौटें' : 'Back to Help'}
        </Link>
        <Link
          to="/discover"
          className="inline-flex items-center justify-center min-h-[44px] px-5 rounded-[10px] bg-[var(--qb-accent)] text-[var(--qb-accent-ink)] text-sm font-semibold hover:bg-[var(--qb-accent-hover)]"
        >
          {isHi ? 'निर्देशिका देखें' : 'Browse directory'}
        </Link>
      </div>
    </article>
  )
}
