# QueuelessBharat 2.0 — Draft Privacy Notice (English & Hindi)

> **Status: DRAFT — Pending Legal / Privacy Review and Owner Approval.**
> This notice describes current application behavior honestly. It does **not** claim legal compliance, certification, or finalized data-retention periods under the Digital Personal Data Protection (DPDP) Act, 2023 or any other law. Do **not** onboard real citizen data until retention/deletion procedures and final notice wording are formally approved.

---

## English Draft

### 1. Information Currently Collected
- **Citizen accounts (only when you sign in to join a queue or submit an observation):** Full name, email address, authentication provider identifier (Google OIDC if configured, or password hash for email login), account role, and active status. Public directory browsing requires **no** account.
- **Queue sessions:** Service ID, system-generated token code (`e.g., BN-001`), status (`WAITING`, `CALLED`, `IN_SERVICE`, `COMPLETED`, `CANCELLED`, `NO_SHOW`), timestamps, display label derived from your authenticated profile (or operator-entered walk-in label with **no** citizen account ID required), and immutable status transition events.
- **Crowdsourced observations (authenticated only):** Reported people ahead, optional wait time, observed counters, timestamp, and authenticated reporter ID.
- **Staff & partnership records:** Work email, full name, role, facility membership, counter assignments, and partnership representative contact details provided during onboarding.

### 2. Purposes of Processing
- Issuing and tracking digital queue tokens at participating facilities.
- Enforcing fair FIFO queue order, preventing duplicate active bookings on the same service, and supporting operator counter workflows.
- Producing aggregate, non-personal operational reports and public waiting-room display boards (no citizen names, emails, or account IDs are displayed publicly).
- Protecting the service against abuse, unauthorized access, and fraud (rate limiting, session management, audit logs).

### 3. Access Boundaries
- **Public waiting-room display (`/display`):** Shows only allowlisted non-personal fields (token code, status, counter name). No citizen names, emails, IDs, or notes.
- **Institutional operators:** Scoped strictly to their assigned facility and service.
- **Facility managers:** Scoped strictly to their authorized facility; CSV exports contain aggregate non-personal metrics only.
- **Platform administrators:** Access directory governance, partnership verification, audit logs, and provenance-isolated platform analytics.

### 4. Authentication & Browser Storage
- Refresh tokens are stored in `HttpOnly` cookies (never in `localStorage` or `sessionStorage`).
- Access tokens are kept in memory only.
- `localStorage` stores **only** non-sensitive UI preferences (theme, language, document-checklist ticks, and a selected active token reference ID cleared on logout/account switch).
- Display credentials (`qbd_...`) are held in memory only (stripped from the URL fragment) and never stored in browser storage; SHA-256 hashes only are stored on the server.
- Optional foreground browser notifications display generic text only and never include personal details or tokens.

### 5. Operational Audit Records & Aggregate Analytics
- Administrative actions, membership changes, partnership transitions, and display credential lifecycle events (without secrets or hashes) are recorded in `directory_audit_logs`.
- Queue transitions are recorded in append-only `queue_events`.
- Analytics separate non-simulated operational data from simulated/test records by default.

### 6. Third-Party Services Currently Used
- **Google OIDC (optional, only if configured):** Used exclusively to verify citizen sign-in when enabled.
- **Local / Self-Hosted Fonts & QR Generation:** Fonts and QR codes are generated/served locally without calling external font or QR APIs.
- **Not currently used:** SMS providers, WhatsApp providers, Web Push relays, advertising trackers, or analytics pixels.

### 7. Unresolved Retention & Deletion Decisions *(Approval Required Before Pilot)*
- **Currently automated:** Only expired `auth_sessions` past the replay-detection window can be purged via `AuthService.cleanup_expired_sessions()`.
- **Not yet automated / awaiting owner & legal approval:** Exact retention windows and purge/anonymization procedures for citizen accounts, completed/cancelled `queue_sessions`, `queue_events`, `wait_observations`, `directory_audit_logs`, and `partnership_applications`. No unaudited automatic deletion job has been enabled.

### 8. Contact & Data-Rights Requests
- Facility-level operational contact: Listed on participating facility details (`operational_support_contact`).
- Platform privacy & data-rights contact: **[OWNER TO INSERT VERIFIED EMAIL/ADDRESS BEFORE PILOT]**
- Procedure: Until automated self-service deletion is approved, data access, correction, and deletion requests must be verified and handled manually via the designated contact.

---

## हिंदी प्रारूप (Draft)

> **स्थिति: प्रारूप (DRAFT) — कानूनी/गोपनीयता समीक्षा एवं स्वीकृति लंबित।**
> यह सूचना केवल वर्तमान ऐप व्यवहार का तथ्यात्मक विवरण देती है। यह किसी कानूनी अनुपालन, प्रमाणन या अंतिम डेटा-धारण अवधि का दावा नहीं करती। वास्तविक नागरिक डेटा लेने से पहले स्वामी व कानूनी स्वीकृति आवश्यक है।

### 1. वर्तमान में एकत्र की जाने वाली जानकारी
- **नागरिक खाते (केवल कतार में जुड़ने या अवलोकन भेजने पर):** पूरा नाम, ईमेल पता, लॉगिन प्रदाता पहचान या पासवर्ड हैश, भूमिका और सक्रिय स्थिति। सार्वजनिक जानकारी देखने के लिए खाते की आवश्यकता **नहीं** है।
- **कतार सत्र:** सेवा ID, सिस्टम टोकन कोड, स्थिति, समय-चिह्न और प्रमाणीकरण प्रोफ़ाइल से लिया गया नाम (या वॉक-इन हेतु बिना खाते वाला सामान्य लेबल)।
- **क्राउडसोर्स अवलोकन (केवल लॉग-इन नागरिक):** आगे खड़े लोगों की संख्या, वैकल्पिक प्रतीक्षा समय, देखे गए काउंटर और रिपोर्टर ID।
- **स्टाफ़ और साझेदारी रिकॉर्ड:** कार्य ईमेल, नाम, भूमिका, केंद्र सदस्यता, काउंटर आवंटन और प्रतिनिधि संपर्क विवरण।

### 2. उपयोग का उद्देश्य
- सहभागी केंद्रों पर डिजिटल टोकन जारी करना और बारी ट्रैक करना।
- निष्पक्ष FIFO क्रम बनाए रखना और एक ही सेवा पर डुप्लिकेट सक्रिय बुकिंग रोकना।
- बिना व्यक्तिगत डेटा वाले समग्र संचालन रिपोर्ट और प्रतीक्षा कक्ष स्क्रीन दिखाना।
- रेट लिमिटिंग, सुरक्षा और ऑडिट लॉग द्वारा दुरुपयोग रोकना।

### 3. पहुँच सीमाएँ
- **सार्वजनिक प्रतीक्षा स्क्रीन (`/display`):** केवल टोकन कोड, स्थिति और काउंटर का नाम। कोई नाम, ईमेल या व्यक्तिगत नोट नहीं।
- **ऑपरेटर/प्रबंधक/प्रशासक:** केवल अपनी अधिकृत फ़ैसिलिटी और भूमिका की सीमा में पहुँच। CSV निर्यात में व्यक्तिगत नागरिक डेटा नहीं होता।

### 4. प्रमाणीकरण और ब्राउज़र स्टोरेज
- रिफ्रेश टोकन `HttpOnly` कुकी में रहते हैं (`localStorage` में नहीं)। एक्सेस टोकन केवल मेमोरी में रहते हैं।
- `localStorage` में केवल सामान्य प्राथमिकताएँ (भाषा, थीम, दस्तावेज़ चेकलिस्ट, और चयनित टोकन संदर्भ जो लॉगआउट पर हटता है) सहेजी जाती हैं।
- डिस्प्ले क्रेडेंशियल (`qbd_...`) केवल मेमोरी में रहते हैं; सर्वर पर केवल SHA-256 हैश संग्रहीत होता है।

### 5. तृतीय-पक्ष सेवाएँ
- केवल कॉन्फ़िगर होने पर Google OIDC साइन-इन। फ़ॉन्ट और QR कोड स्थानीय रूप से बनाए/दिए जाते हैं। कोई SMS, WhatsApp, Web Push या विज्ञापन ट्रैकर वर्तमान में उपयोग नहीं होता।

### 6. अनिर्णीत डेटा-धारण और विलोपन निर्णय *(पायलट से पहले स्वीकृति आवश्यक)*
- वर्तमान में केवल समय-सीमा समाप्त `auth_sessions` सफ़ाई सुविधा उपलब्ध है। नागरिक खातों, पूर्ण कतार सत्रों, ऑडिट लॉग और अवलोकनों के लिए अंतिम डेटा-धारण अवधि और विलोपन/गुमनामीकरण प्रक्रिया अभी स्वीकृति के लिए लंबित है।

### 7. संपर्क और डेटा अधिकार अनुरोध
- गोपनीयता संपर्क: **[पायलट से पहले सत्यापित ईमेल/पता जोड़ें]**
- स्वचालित विलोपन स्वीकृत होने तक पहुँच, सुधार और विलोपन अनुरोध निर्धारित संपर्क के माध्यम से मैन्युअल रूप से सत्यापित व निष्पादित किए जाएँगे।
