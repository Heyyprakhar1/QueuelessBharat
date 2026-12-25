import type { Language } from './types'

export interface CitizenCopy {
  nav: {
    home: string
    search: string
    tokens: string
    help: string
    account: string
    skipToMain: string
    primaryNavLabel: string
    mobileNavLabel: string
    chooseLanguage: string
    lightMode: string
    darkMode: string
    signIn: string
    signOut: string
    tagline: string
    simulationBadge: string
  }
  home: {
    eyebrow: string
    title: string
    subtitle: string
    searchPlaceholder: string
    allCities: string
    cityLabel: string
    searchCta: string
    categoriesHeading: string
    viewAll: string
    categoryItems: {
      hospital: { title: string; sub: string }
      rto: { title: string; sub: string }
      government_office: { title: string; sub: string }
      municipal_service_centre: { title: string; sub: string }
      bank: { title: string; sub: string }
      university: { title: string; sub: string }
    }
    howHeading: string
    steps: [string, string, string][]
    pillars: [string, string][]
    activeTokenHeading: string
    openTokenBtn: string
    demoPassBadge: string
    demoPassHeading: string
    demoPassCaption: string
    demoPassDesk: string
    demoPassService: string
    helpStripText: string
    helpStripCta: string
    simBanner: string
    simLink: string
    availabilityNote: string
    footerNote: string
  }
  search: {
    heading: string
    subtitle: string
    searchPlaceholder: string
    allCities: string
    allCategories: string
    ownershipLabel: string
    verificationLabel: string
    partnershipLabel: string
    filterAll: string
    gov: string
    private: string
    ppp: string
    unknown: string
    verifiedOnly: string
    unverifiedOnly: string
    activePartnersOnly: string
    searchBtn: string
    clearFilters: string
    loadingTitle: string
    loadingDesc: string
    errorTitle: string
    errorDesc: string
    rateLimitDesc: string
    retryBtn: string
    emptyTitle: string
    emptyDesc: string
    emptyFilteredTitle: string
    emptyFilteredDesc: string
    resultsCount: string
    showingRange: string
    previous: string
    next: string
    checkDetails: string
    listedServices: string
    liveQueueOpen: string
    liveQueueUnavailable: string
    simulatedLabel: string
    verifiedSource: string
    unverified: string
    inReview: string
    needsReverification: string
    rejected: string
    partnerActive: string
    notPartnered: string
    devSimToggle: string
  }
  facility: {
    backToSearch: string
    ownership: string
    infoStatus: string
    onlineQueues: string
    lastReviewed: string
    infoSource: string
    contact: string
    website: string
    directions: string
    notProvided: string
    notPublished: string
    availableServices: string
    noServicesTitle: string
    noServicesDesc: string
    checkDetails: string
    queuePanelTitle: string
    queueAvailableTitle: string
    queueAvailableDesc: string
    queueUnavailableTitle: string
    queueUnavailableDesc: string
    openTokensBtn: string
    tokensUnavailableBtn: string
    shareLink: string
    copyLink: string
    copied: string
    notFoundTitle: string
    notFoundDesc: string
    simulatedBanner: string
    verifiedSourceOnlyNote: string
    openSource: string
  }
  service: {
    backToFacility: string
    journeyLabel: string
    step1Title: string
    step1Desc: string
    step2Title: string
    step2Desc: string
    step3Title: string
    step3DescReady: string
    step3DescUnavailable: string
    checklistHeading: string
    checklistLocalNote: string
    checklistReady: string
    checklistEmpty: string
    mandatory: string
    optional: string
    conditional: string
    original: string
    photocopy: string
    bothDocs: string
    waitHeading: string
    waitUnavailableTitle: string
    waitUnavailableDesc: string
    estimatedWait: string
    peopleAhead: string
    countersOpen: string
    minutes: string
    noBookingNote: string
    checkInBtn: string
    checkInUnavailable: string
    signInToCheckIn: string
    notFoundTitle: string
    notFoundDesc: string
    checklistDisclaimer: string
    simulatedBanner: string
    sourceTitle: string
    reviewDate: string
  }
  pass: {
    tokenLabel: string
    ahead: string
    countersOpen: string
    estWait: string
    lastUpdated: string
    sampleOnly: string
    waiting: string
    called: string
    inService: string
    completed: string
    cancelled: string
    noShow: string
    steps: [string, string, string, string]
    approxNote: string
  }
  tokens: {
    heading: string
    subtitle: string
    signInTitle: string
    signInDesc: string
    signInBtn: string
    emptyTitle: string
    emptyDesc: string
    findServiceBtn: string
    refreshBtn: string
    leaveBtn: string
    leaveConfirmTitle: string
    leaveConfirmDesc: string
    leaveConfirmBtn: string
    keepWaitingBtn: string
    dismissBtn: string
    unavailableTitle: string
    unavailableDesc: string
    expiredNotice: string
    backToDiscover: string
    joinFromSimNote: string
    statusLiveNote: string
    loadingTicket: string
  }
  auth: {
    artHeading: string
    artPoints: [string, string, string]
    title: string
    subtitle: string
    googleTab: string
    emailTab: string
    registerTab: string
    staffRequestTab: string
    googleUnavailable: string
    orUseEmail: string
    emailLabel: string
    passwordLabel: string
    fullNameLabel: string
    signInBtn: string
    signingIn: string
    registerBtn: string
    creating: string
    disclaimer: string
    alreadySignedIn: string
    goHome: string
    goTokens: string
    goPartner: string
    goControl: string
    staffHint: string
    backToHome: string
  }
  help: {
    heading: string
    subtitle: string
    faqs: [string, string][]
    searchCta: string
    homeCta: string
  }
  categories: Record<string, string>
  ownership: Record<string, string>
}

export const CITIZEN_COPY: Record<Language, CitizenCopy> = {
  en: {
    nav: {
      home: 'Home',
      search: 'Search',
      tokens: 'My Tokens',
      help: 'Help',
      account: 'Account',
      skipToMain: 'Skip to main content',
      primaryNavLabel: 'Primary navigation',
      mobileNavLabel: 'Mobile navigation',
      chooseLanguage: 'Choose language',
      lightMode: 'Switch to light mode',
      darkMode: 'Switch to dark mode',
      signIn: 'Sign in',
      signOut: 'Sign out',
      tagline: 'Know before you go',
      simulationBadge: 'Simulation Lab',
    },
    home: {
      eyebrow: 'Know before you go',
      title: 'Arrive prepared. Spend less time waiting.',
      subtitle:
        'Search by service — like a licence, clinic, or certificate — see what documents to bring, and check whether online queues are available.',
      searchPlaceholder: 'Search service, licence, clinic',
      allCities: 'All available cities',
      cityLabel: 'City',
      searchCta: 'Search',
      categoriesHeading: 'Common services',
      viewAll: 'View directory',
      categoryItems: {
        hospital: { title: 'Hospitals', sub: 'Clinics & tests' },
        rto: { title: 'Transport / RTO', sub: 'Licences & RC' },
        government_office: { title: 'Govt offices', sub: 'Certificates' },
        municipal_service_centre: { title: 'Municipal', sub: 'Local offices' },
        bank: { title: 'Banks', sub: 'Branch desks' },
        university: { title: 'Universities', sub: 'Student help' },
      },
      howHeading: 'How to use QueuelessBharat',
      steps: [
        [
          '01',
          'Search by service or place',
          'Type what you need in plain words — you do not need to know official department names.',
        ],
        [
          '02',
          'Check documents & details',
          'Review the address, information source, and required items before leaving home.',
        ],
        [
          '03',
          'Track your turn where supported',
          'Get an online token only at participating centers, and follow your place in line.',
        ],
      ],
      pillars: [
        [
          'Clear information sources',
          'Every listing shows where the details came from. Directory verification does not mean online queues are active.',
        ],
        [
          'Prepared before travel',
          'Tick off documents privately on your phone. Missing or unverified checklists are clearly labeled.',
        ],
        [
          'Honest waiting times',
          'If live waiting data is not available, we say so directly instead of guessing.',
        ],
      ],
      activeTokenHeading: 'Your active token',
      openTokenBtn: 'Open My Tokens',
      demoPassBadge: 'Sample pass · Not live',
      demoPassHeading: 'How an online token looks',
      demoPassCaption:
        'Illustrative example only — not an active ticket or live queue. Real tokens appear in My Tokens after joining a participating center.',
      demoPassDesk: 'Example Service Center',
      demoPassService: 'Sample queue pass layout',
      helpStripText: 'New here or visiting for the first time?',
      helpStripCta: 'Read the simple guide',
      simBanner: 'Developer simulation sandbox is available separately from the public directory.',
      simLink: 'Open simulation sandbox',
      availabilityNote:
        'Public directory listings appear as cities are published. Online queues open only at participating centers.',
      footerNote: 'Independent civic-tech platform · Not affiliated with any government body',
    },
    search: {
      heading: 'Find a service or facility',
      subtitle: 'Search published centers by name, address, or service. No sign-in required.',
      searchPlaceholder: 'Search service, office, or street',
      allCities: 'All available cities',
      allCategories: 'All categories',
      ownershipLabel: 'Ownership',
      verificationLabel: 'Information status',
      partnershipLabel: 'Online queues',
      filterAll: 'All',
      gov: 'Government',
      private: 'Private',
      ppp: 'Public-Private',
      unknown: 'Unknown',
      verifiedOnly: 'Verified source',
      unverifiedOnly: 'Unverified',
      activePartnersOnly: 'Online queue open',
      searchBtn: 'Search',
      clearFilters: 'Clear filters',
      loadingTitle: 'Loading facilities…',
      loadingDesc: 'Checking the directory for matching centers.',
      errorTitle: 'Could not load facilities right now',
      errorDesc: 'Please check your internet connection and try again.',
      rateLimitDesc: 'Too many requests in a short time. Please wait a moment and try again.',
      retryBtn: 'Try again',
      emptyTitle: 'No centers published here yet',
      emptyDesc:
        'Online listings will appear as participating cities are added. QueuelessBharat does not show placeholder offices as live public centers.',
      emptyFilteredTitle: 'No matching facilities found',
      emptyFilteredDesc: 'Try a simpler keyword like "clinic" or "licence", or clear your filters.',
      resultsCount: '{count} listings',
      showingRange: 'Showing {start}–{end} of {total}',
      previous: 'Previous',
      next: 'Next',
      checkDetails: 'Check facility details',
      listedServices: '{count} listed services',
      liveQueueOpen: 'Online queue open',
      liveQueueUnavailable: 'Live waiting time unavailable',
      simulatedLabel: 'Sample listing (not real)',
      verifiedSource: 'Verified source',
      unverified: 'Unverified',
      inReview: 'In review',
      needsReverification: 'Needs review',
      rejected: 'Not verified',
      partnerActive: 'Participating center',
      notPartnered: 'Online queue not open',
      devSimToggle: 'Include isolated demo records (dev only)',
    },
    facility: {
      backToSearch: 'Back to search results',
      ownership: 'Ownership',
      infoStatus: 'Information status',
      onlineQueues: 'Online queues',
      lastReviewed: 'Last reviewed',
      infoSource: 'Information source',
      contact: 'Contact',
      website: 'Official website',
      directions: 'Get directions',
      notProvided: 'Not provided yet',
      notPublished: 'Not yet reviewed',
      availableServices: 'Available services',
      noServicesTitle: 'No published services listed yet',
      noServicesDesc: 'Service details have not been published for this facility yet.',
      checkDetails: 'Check details',
      queuePanelTitle: 'Online queue availability',
      queueAvailableTitle: 'Online queue open',
      queueAvailableDesc:
        'You can view estimated waiting times and request an online token where eligible.',
      queueUnavailableTitle: 'Live waiting time unavailable',
      queueUnavailableDesc:
        'Information verification confirms published details only. This center is not currently offering online queue tokens through QueuelessBharat.',
      openTokensBtn: 'View services to join',
      tokensUnavailableBtn: 'Online tokens unavailable',
      shareLink: 'Shareable link',
      copyLink: 'Copy link',
      copied: 'Copied',
      notFoundTitle: 'Facility not found',
      notFoundDesc:
        'This facility could not be found in the public directory. It may have been removed or is not yet published.',
      simulatedBanner: 'Sample data notice: this facility is a simulated record for testing only.',
      verifiedSourceOnlyNote: 'Confirmed published details only — not an online-queue partnership.',
      openSource: 'View source',
    },
    service: {
      backToFacility: 'Back to {facility}',
      journeyLabel: 'Steps to prepare your visit',
      step1Title: 'Check facility details',
      step1Desc: 'Source info shown on facility page',
      step2Title: 'Prepare documents',
      step2Desc: 'Saved privately on your device',
      step3Title: 'Online queue',
      step3DescReady: 'Available for check-in',
      step3DescUnavailable: 'Not available here yet',
      checklistHeading: 'Document checklist',
      checklistLocalNote: 'Saved only on your phone or computer. Never uploaded to any server.',
      checklistReady: '{done} of {total} ready',
      checklistEmpty:
        'No verified document checklist has been published for this service yet. Please confirm required items directly with the center.',
      mandatory: 'Mandatory',
      optional: 'Optional',
      conditional: 'Conditional',
      original: 'Original required',
      photocopy: 'Photocopy required',
      bothDocs: 'Original + photocopy',
      waitHeading: 'Estimated waiting time',
      waitUnavailableTitle: 'Live waiting time unavailable',
      waitUnavailableDesc: 'No live counter data is available for this service yet.',
      estimatedWait: 'Estimated waiting time',
      peopleAhead: 'People ahead',
      countersOpen: 'Counters open',
      minutes: 'min',
      noBookingNote: 'We do not guess waiting times or offer advance appointment booking here.',
      checkInBtn: 'Get online token',
      checkInUnavailable: 'Online check-in unavailable',
      signInToCheckIn: 'Sign in to get a token',
      notFoundTitle: 'Service not found at this facility',
      notFoundDesc:
        'This service does not belong to the facility shown in this address, or it is no longer published.',
      checklistDisclaimer:
        'Completing a checklist helps you prepare — it does not guarantee approval or faster service.',
      simulatedBanner: 'Sample data notice: queue figures shown here are simulated for testing only.',
      sourceTitle: 'Information source',
      reviewDate: 'Last reviewed',
    },
    pass: {
      tokenLabel: 'Token number',
      ahead: 'People ahead',
      countersOpen: 'Counters open',
      estWait: 'Estimated waiting time',
      lastUpdated: 'Last updated',
      sampleOnly: 'Sample only',
      waiting: 'Waiting',
      called: 'Called · Go to counter',
      inService: 'At counter · In service',
      completed: 'Completed',
      cancelled: 'Cancelled',
      noShow: 'No-show',
      steps: ['Issued', 'Waiting', 'Counter', 'Done'],
      approxNote:
        'Estimated waiting times are approximate ranges based on recent counter pace — not guaranteed times.',
    },
    tokens: {
      heading: 'My Tokens',
      subtitle: 'Track your active queue token at participating centers.',
      signInTitle: 'Sign in to view your token',
      signInDesc:
        'Public directory browsing does not need an account. Sign in only to issue or track an online queue token.',
      signInBtn: 'Sign in',
      emptyTitle: 'No active tokens',
      emptyDesc:
        'When you join an online queue at a participating center, your digital token and turn updates will appear here.',
      findServiceBtn: 'Find a service',
      refreshBtn: 'Refresh status',
      leaveBtn: 'Leave queue',
      leaveConfirmTitle: 'Leave this queue?',
      leaveConfirmDesc:
        'Your current place in line will be cancelled. You can join again later if the queue is still open.',
      leaveConfirmBtn: 'Yes, leave queue',
      keepWaitingBtn: 'Keep waiting',
      dismissBtn: 'Clear completed ticket',
      unavailableTitle: 'Queue status temporarily unavailable',
      unavailableDesc:
        'We could not reach live queue updates right now. Please try refreshing in a moment.',
      expiredNotice: 'Your session ended. Please sign in again to view or manage your token.',
      backToDiscover: 'Browse directory',
      joinFromSimNote: 'Looking for development simulation?',
      statusLiveNote: 'Updates automatically while your token is active.',
      loadingTicket: 'Loading your token status…',
    },
    auth: {
      artHeading: 'Prepare your visit in one calm place.',
      artPoints: [
        'Browse public information without signing in.',
        'Sign in only when joining an online queue.',
        'Neither Google nor email sign-in verifies citizenship or government ID.',
      ],
      title: 'Sign in to QueuelessBharat',
      subtitle: 'Use Google or your email to manage online queue tokens at participating centers.',
      googleTab: 'Google',
      emailTab: 'Email sign in',
      registerTab: 'Create account',
      staffRequestTab: 'Request staff access',
      googleUnavailable:
        'Google sign-in is not available right now. You can continue with email or try again later.',
      orUseEmail: 'or use email',
      emailLabel: 'Email address',
      passwordLabel: 'Password',
      fullNameLabel: 'Full name',
      signInBtn: 'Sign in',
      signingIn: 'Signing in…',
      registerBtn: 'Create account',
      creating: 'Creating account…',
      disclaimer:
        'Email sign-in accesses your account; it does not confirm email ownership unless a verification step is completed. Neither method verifies citizenship or government identity.',
      alreadySignedIn: 'You are signed in as {name}.',
      goHome: 'Go to homepage',
      goTokens: 'Open My Tokens',
      goPartner: 'Open Facility Portal',
      goControl: 'Open Control Center',
      staffHint: 'Authorized staff accounts are redirected to their workspace after sign-in.',
      backToHome: 'Back to home',
    },
    help: {
      heading: 'Help & Citizen Guide',
      subtitle: 'Plain answers for first-time visitors — no account required.',
      faqs: [
        [
          'How do I find a service?',
          'Type what you need (for example, "clinic", "licence", or "certificate") in the search bar, or tap one of the common service categories. You do not need to know official department names.',
        ],
        [
          'How should I prepare before visiting?',
          'Open a facility and service page to review the address, information source, and document checklist. You can tick items off on your own phone; nothing is uploaded.',
        ],
        [
          'How do online tokens work?',
          'Online tokens work only at centers that actively participate with QueuelessBharat. A listing marked "Verified source" confirms published information only — it does not mean online queuing is open.',
        ],
        [
          'What does an estimated waiting time mean?',
          'It is an approximate range based on recent counter pace, not a guaranteed appointment time. Real waiting times can change quickly.',
        ],
        [
          'What if information is unavailable?',
          'If a contact number, official website, checklist, or live waiting time is missing, we show it as unavailable instead of guessing. Please confirm directly with the center before traveling.',
        ],
        [
          'How do I change the language?',
          'Use the language selector (EN / हिं / मरा) at the top of any page to switch between English, Hindi, and Marathi at any time.',
        ],
        [
          'How do I manage or cancel my token?',
          'Open My Tokens while signed in to check your live position, manually refresh status, or cancel your queue token. Cancelling asks for confirmation first so you cannot cancel by accident.',
        ],
      ],
      searchCta: 'Search services',
      homeCta: 'Back to home',
    },
    categories: {
      hospital: 'Hospital',
      government_office: 'Government office',
      rto: 'Transport / RTO',
      municipal_service_centre: 'Municipal center',
      university: 'University',
      college: 'College',
      diagnostic_centre: 'Diagnostic center',
      bank: 'Bank',
      restaurant: 'Restaurant',
      cafeteria: 'Cafeteria',
      hotel: 'Hotel',
      public_service_centre: 'Public service center',
    },
    ownership: {
      government: 'Government',
      private: 'Private',
      ppp: 'Public-Private',
      unknown: 'Ownership unknown',
    },
  },
  hi: {
    nav: {
      home: 'होम',
      search: 'खोजें',
      tokens: 'मेरे टोकन',
      help: 'सहायता',
      account: 'खाता',
      skipToMain: 'मुख्य सामग्री पर जाएँ',
      primaryNavLabel: 'मुख्य नेविगेशन',
      mobileNavLabel: 'मोबाइल नेविगेशन',
      chooseLanguage: 'भाषा चुनें',
      lightMode: 'लाइट मोड में बदलें',
      darkMode: 'डार्क मोड में बदलें',
      signIn: 'साइन इन',
      signOut: 'साइन आउट',
      tagline: 'निकलने से पहले जानें',
      simulationBadge: 'सिमुलेशन लैब',
    },
    home: {
      eyebrow: 'निकलने से पहले जानें',
      title: 'तैयार होकर पहुँचें। लाइन में कम समय लगाएँ।',
      subtitle:
        'ज़रूरत के अनुसार सेवा खोजें (जैसे लाइसेंस, क्लिनिक या प्रमाण पत्र), आवश्यक दस्तावेज़ देखें और ऑनलाइन कतार उपलब्ध है या नहीं यह जाँचें।',
      searchPlaceholder: 'कौन सी सेवा? (लाइसेंस, क्लिनिक)',
      allCities: 'सभी उपलब्ध शहर',
      cityLabel: 'शहर',
      searchCta: 'खोजें',
      categoriesHeading: 'सामान्य सेवाएँ',
      viewAll: 'निर्देशिका देखें',
      categoryItems: {
        hospital: { title: 'अस्पताल', sub: 'ओपीडी व जांच' },
        rto: { title: 'परिवहन / RTO', sub: 'लाइसेंस व RC' },
        government_office: { title: 'सरकारी दफ़्तर', sub: 'प्रमाण पत्र' },
        municipal_service_centre: { title: 'नगर निगम', sub: 'स्थानीय कार्यालय' },
        bank: { title: 'बैंक', sub: 'शाखा डेस्क' },
        university: { title: 'विश्वविद्यालय', sub: 'छात्र सहायता' },
      },
      howHeading: 'QueuelessBharat का उपयोग कैसे करें',
      steps: [
        [
          '01',
          'सेवा या स्थान खोजें',
          'सरल शब्दों में लिखें कि आपको क्या काम है — सरकारी विभाग का पूरा नाम जानना ज़रूरी नहीं है।',
        ],
        [
          '02',
          'दस्तावेज़ और विवरण देखें',
          'घर से निकलने से पहले पता, जानकारी का स्रोत और आवश्यक कागज़ात जाँचें।',
        ],
        [
          '03',
          'जहाँ उपलब्ध हो वहाँ टोकन लें',
          'केवल सहभागी केंद्रों पर ऑनलाइन टोकन लेकर अपनी बारी देखें।',
        ],
      ],
      pillars: [
        [
          'जानकारी का स्पष्ट स्रोत',
          'हर केंद्र पर बताया जाता है कि जानकारी कहाँ से ली गई है। सत्यापन का अर्थ ऑनलाइन कतार सक्रिय होना नहीं है।',
        ],
        [
          'जाने से पहले तैयारी',
          'दस्तावेज़ सूची अपने फ़ोन पर ही चेक करें। अधूरी या असत्यापित सूची साफ़ तौर पर दिखाई जाती है।',
        ],
        [
          'ईमानदार प्रतीक्षा समय',
          'लाइव प्रतीक्षा समय उपलब्ध न होने पर हम अनुमान नहीं लगाते, सीधे अनुपलब्ध बताते हैं।',
        ],
      ],
      activeTokenHeading: 'आपका सक्रिय टोकन',
      openTokenBtn: 'मेरे टोकन खोलें',
      demoPassBadge: 'नमूना टोकन · लाइव नहीं',
      demoPassHeading: 'ऑनलाइन टोकन कैसा दिखता है',
      demoPassCaption:
        'केवल उदाहरण लेआउट — यह कोई सक्रिय टिकट या लाइव कतार नहीं है। वास्तविक टोकन सहभागी केंद्र से जुड़ने के बाद "मेरे टोकन" में दिखते हैं।',
      demoPassDesk: 'उदाहरण सेवा केंद्र',
      demoPassService: 'नमूना टोकन लेआउट',
      helpStripText: 'पहली बार उपयोग कर रहे हैं?',
      helpStripCta: 'सरल मार्गदर्शिका देखें',
      simBanner: 'डेवलपर सिमुलेशन सैंडबॉक्स सार्वजनिक निर्देशिका से अलग उपलब्ध है।',
      simLink: 'सिमुलेशन सैंडबॉक्स खोलें',
      availabilityNote:
        'नए शहर जुड़ने पर सार्वजनिक निर्देशिका प्रविष्टियाँ दिखाई देंगी। ऑनलाइन कतारें केवल सहभागी केंद्रों पर खुलती हैं।',
      footerNote: 'स्वतंत्र नागरिक-तकनीक मंच · किसी सरकारी संस्था से संबद्ध नहीं',
    },
    search: {
      heading: 'सेवा या केंद्र खोजें',
      subtitle: 'नाम, पते या सेवा के अनुसार प्रकाशित केंद्र खोजें। साइन इन आवश्यक नहीं।',
      searchPlaceholder: 'सेवा, दफ़्तर या पता खोजें',
      allCities: 'सभी उपलब्ध शहर',
      allCategories: 'सभी श्रेणियाँ',
      ownershipLabel: 'स्वामित्व',
      verificationLabel: 'जानकारी स्थिति',
      partnershipLabel: 'ऑनलाइन कतारें',
      filterAll: 'सभी',
      gov: 'सरकारी',
      private: 'निजी',
      ppp: 'सार्वजनिक-निजी',
      unknown: 'अज्ञात',
      verifiedOnly: 'सत्यापित स्रोत',
      unverifiedOnly: 'असत्यापित',
      activePartnersOnly: 'ऑनलाइन कतार शुरू',
      searchBtn: 'खोजें',
      clearFilters: 'फ़िल्टर हटाएँ',
      loadingTitle: 'केंद्र लोड हो रहे हैं…',
      loadingDesc: 'निर्देशिका में मेल खाने वाले केंद्र खोजे जा रहे हैं।',
      errorTitle: 'अभी केंद्र लोड नहीं हो पाए',
      errorDesc: 'कृपया इंटरनेट कनेक्शन जाँचें और फिर से प्रयास करें।',
      rateLimitDesc: 'थोड़े समय में बहुत अधिक अनुरोध भेजे गए। कृपया कुछ देर बाद फिर प्रयास करें।',
      retryBtn: 'फिर से प्रयास करें',
      emptyTitle: 'यहाँ अभी कोई केंद्र प्रकाशित नहीं है',
      emptyDesc:
        'नए शहर जुड़ने पर वास्तविक केंद्र यहाँ दिखाई देंगे। QueuelessBharat उदाहरण केंद्रों को लाइव नहीं दिखाता।',
      emptyFilteredTitle: 'कोई मिलता-जुलता केंद्र नहीं मिला',
      emptyFilteredDesc: 'सरल शब्द (जैसे "clinic" या "licence") आज़माएँ या फ़िल्टर हटाएँ।',
      resultsCount: '{count} प्रविष्टियाँ',
      showingRange: '{total} में से {start}–{end} दिखाए गए',
      previous: 'पिछला',
      next: 'अगला',
      checkDetails: 'केंद्र का विवरण देखें',
      listedServices: '{count} सूचीबद्ध सेवाएँ',
      liveQueueOpen: 'ऑनलाइन कतार शुरू',
      liveQueueUnavailable: 'लाइव प्रतीक्षा समय अनुपलब्ध',
      simulatedLabel: 'नमूना प्रविष्टि (वास्तविक नहीं)',
      verifiedSource: 'सत्यापित स्रोत',
      unverified: 'असत्यापित',
      inReview: 'समीक्षा में',
      needsReverification: 'पुनः समीक्षा आवश्यक',
      rejected: 'सत्यापित नहीं',
      partnerActive: 'सहभागी केंद्र',
      notPartnered: 'ऑनलाइन कतार शुरू नहीं',
      devSimToggle: 'अलग रखे गए डेमो रिकॉर्ड दिखाएँ (केवल देव)',
    },
    facility: {
      backToSearch: 'खोज परिणामों पर लौटें',
      ownership: 'स्वामित्व',
      infoStatus: 'जानकारी स्थिति',
      onlineQueues: 'ऑनलाइन कतारें',
      lastReviewed: 'अंतिम समीक्षा',
      infoSource: 'जानकारी का स्रोत',
      contact: 'संपर्क',
      website: 'आधिकारिक वेबसाइट',
      directions: 'रास्ता देखें',
      notProvided: 'अभी उपलब्ध नहीं',
      notPublished: 'अभी समीक्षा नहीं हुई',
      availableServices: 'उपलब्ध सेवाएँ',
      noServicesTitle: 'अभी कोई प्रकाशित सेवा सूचीबद्ध नहीं है',
      noServicesDesc: 'इस केंद्र के लिए सेवा विवरण अभी प्रकाशित नहीं हुए हैं।',
      checkDetails: 'विवरण देखें',
      queuePanelTitle: 'ऑनलाइन कतार उपलब्धता',
      queueAvailableTitle: 'ऑनलाइन कतार शुरू',
      queueAvailableDesc:
        'जहाँ पात्र हो वहाँ अनुमानित प्रतीक्षा समय देखें और ऑनलाइन टोकन प्राप्त करें।',
      queueUnavailableTitle: 'लाइव प्रतीक्षा समय अनुपलब्ध',
      queueUnavailableDesc:
        'जानकारी का सत्यापन केवल प्रकाशित विवरण की पुष्टि करता है। यह केंद्र अभी QueuelessBharat पर ऑनलाइन टोकन नहीं देता।',
      openTokensBtn: 'सेवा चुनें',
      tokensUnavailableBtn: 'ऑनलाइन टोकन अनुपलब्ध',
      shareLink: 'साझा करने योग्य लिंक',
      copyLink: 'लिंक कॉपी करें',
      copied: 'कॉपी हो गया',
      notFoundTitle: 'केंद्र नहीं मिला',
      notFoundDesc: 'यह केंद्र सार्वजनिक निर्देशिका में नहीं मिला। यह अभी प्रकाशित नहीं हो सकता है।',
      simulatedBanner: 'नमूना डेटा सूचना: यह केंद्र केवल परीक्षण के लिए सिमुलेटेड रिकॉर्ड है।',
      verifiedSourceOnlyNote: 'केवल प्रकाशित जानकारी सत्यापित — सक्रिय कतार साझेदारी नहीं।',
      openSource: 'स्रोत देखें',
    },
    service: {
      backToFacility: '{facility} पर लौटें',
      journeyLabel: 'यात्रा की तैयारी के चरण',
      step1Title: 'केंद्र का विवरण देखें',
      step1Desc: 'स्रोत जानकारी केंद्र पृष्ठ पर दिखाई गई है',
      step2Title: 'दस्तावेज़ तैयार करें',
      step2Desc: 'केवल आपके फ़ोन पर सहेजा जाता है',
      step3Title: 'ऑनलाइन कतार',
      step3DescReady: 'चेक-इन के लिए उपलब्ध',
      step3DescUnavailable: 'यहाँ अभी उपलब्ध नहीं',
      checklistHeading: 'दस्तावेज़ सूची',
      checklistLocalNote: 'केवल आपके फ़ोन या कंप्यूटर पर सहेजी जाती है। किसी सर्वर पर अपलोड नहीं होती।',
      checklistReady: '{total} में से {done} तैयार',
      checklistEmpty:
        'इस सेवा के लिए अभी सत्यापित दस्तावेज़ सूची प्रकाशित नहीं हुई है। कृपया केंद्र से सीधे पुष्टि करें।',
      mandatory: 'अनिवार्य',
      optional: 'वैकल्पिक',
      conditional: 'शर्तों पर आधारित',
      original: 'मूल प्रति आवश्यक',
      photocopy: 'फ़ोटोकॉपी आवश्यक',
      bothDocs: 'मूल प्रति + फ़ोटोकॉपी',
      waitHeading: 'अनुमानित प्रतीक्षा समय',
      waitUnavailableTitle: 'लाइव प्रतीक्षा समय अनुपलब्ध',
      waitUnavailableDesc: 'इस सेवा के लिए अभी लाइव काउंटर डेटा उपलब्ध नहीं है।',
      estimatedWait: 'अनुमानित प्रतीक्षा समय',
      peopleAhead: 'आपसे आगे लोग',
      countersOpen: 'खुले काउंटर',
      minutes: 'मिनट',
      noBookingNote: 'हम प्रतीक्षा समय का अनुमान नहीं लगाते और अग्रिम अपॉइंटमेंट बुकिंग नहीं देते।',
      checkInBtn: 'ऑनलाइन टोकन लें',
      checkInUnavailable: 'ऑनलाइन चेक-इन अनुपलब्ध',
      signInToCheckIn: 'टोकन के लिए साइन इन करें',
      notFoundTitle: 'इस केंद्र पर यह सेवा नहीं मिली',
      notFoundDesc: 'यह सेवा इस केंद्र से संबंधित नहीं है या अभी प्रकाशित नहीं है।',
      checklistDisclaimer:
        'सूची पूरी करने से तैयारी आसान होती है — यह स्वीकृति या तेज़ सेवा की गारंटी नहीं है।',
      simulatedBanner: 'नमूना डेटा सूचना: यहाँ दिखाए गए आँकड़े केवल परीक्षण के लिए सिमुलेटेड हैं।',
      sourceTitle: 'जानकारी का स्रोत',
      reviewDate: 'अंतिम समीक्षा',
    },
    pass: {
      tokenLabel: 'टोकन नंबर',
      ahead: 'आपसे आगे लोग',
      countersOpen: 'खुले काउंटर',
      estWait: 'अनुमानित प्रतीक्षा समय',
      lastUpdated: 'अंतिम अपडेट',
      sampleOnly: 'केवल नमूना',
      waiting: 'प्रतीक्षा में',
      called: 'बुलाया गया · काउंटर पर जाएँ',
      inService: 'काउंटर पर · सेवा जारी',
      completed: 'पूर्ण',
      cancelled: 'रद्द',
      noShow: 'अनुपस्थित',
      steps: ['जारी', 'प्रतीक्षा', 'काउंटर', 'पूर्ण'],
      approxNote:
        'अनुमानित प्रतीक्षा समय हाल की काउंटर गति पर आधारित है — यह निश्चित समय की गारंटी नहीं है।',
    },
    tokens: {
      heading: 'मेरे टोकन',
      subtitle: 'सहभागी केंद्रों पर अपना सक्रिय कतार टोकन ट्रैक करें।',
      signInTitle: 'अपना टोकन देखने के लिए साइन इन करें',
      signInDesc:
        'सार्वजनिक जानकारी देखने के लिए खाते की ज़रूरत नहीं है। ऑनलाइन टोकन लेने या देखने के लिए ही साइन इन करें।',
      signInBtn: 'साइन इन',
      emptyTitle: 'कोई सक्रिय टोकन नहीं',
      emptyDesc:
        'जब आप किसी सहभागी केंद्र की ऑनलाइन कतार से जुड़ेंगे, तो आपका डिजिटल टोकन यहाँ दिखेगा।',
      findServiceBtn: 'सेवा खोजें',
      refreshBtn: 'स्थिति ताज़ा करें',
      leaveBtn: 'कतार छोड़ें',
      leaveConfirmTitle: 'क्या आप यह कतार छोड़ना चाहते हैं?',
      leaveConfirmDesc:
        'लाइन में आपकी वर्तमान बारी रद्द हो जाएगी। कतार खुली रहने पर आप बाद में फिर जुड़ सकते हैं।',
      leaveConfirmBtn: 'हाँ, कतार छोड़ें',
      keepWaitingBtn: 'प्रतीक्षा जारी रखें',
      dismissBtn: 'पूर्ण टिकट हटाएँ',
      unavailableTitle: 'कतार स्थिति अभी उपलब्ध नहीं है',
      unavailableDesc:
        'अभी लाइव अपडेट प्राप्त नहीं हो सके। कृपया थोड़ी देर बाद फिर प्रयास करें।',
      expiredNotice: 'आपका सत्र समाप्त हो गया। टोकन देखने के लिए कृपया फिर से साइन इन करें।',
      backToDiscover: 'निर्देशिका देखें',
      joinFromSimNote: 'डेवलपमेंट सिमुलेशन खोलना चाहते हैं?',
      statusLiveNote: 'टोकन सक्रिय रहने पर स्थिति स्वतः अपडेट होती रहती है।',
      loadingTicket: 'आपकी टोकन स्थिति लोड हो रही है…',
    },
    auth: {
      artHeading: 'अपनी हर यात्रा की शांत और सरल तैयारी।',
      artPoints: [
        'सार्वजनिक जानकारी देखने के लिए साइन इन ज़रूरी नहीं है।',
        'ऑनलाइन टोकन लेने के लिए ही साइन इन करें।',
        'Google या ईमेल साइन इन नागरिकता या सरकारी आईडी सत्यापित नहीं करता।',
      ],
      title: 'QueuelessBharat में साइन इन करें',
      subtitle: 'सहभागी केंद्रों पर टोकन प्रबंधित करने के लिए Google या ईमेल का उपयोग करें।',
      googleTab: 'Google',
      emailTab: 'ईमेल साइन इन',
      registerTab: 'खाता बनाएँ',
      staffRequestTab: 'स्टाफ एक्सेस अनुरोध',
      googleUnavailable:
        'Google साइन-इन अभी उपलब्ध नहीं है। आप ईमेल से जारी रख सकते हैं या बाद में प्रयास करें।',
      orUseEmail: 'या ईमेल से',
      emailLabel: 'ईमेल पता',
      passwordLabel: 'पासवर्ड',
      fullNameLabel: 'पूरा नाम',
      signInBtn: 'साइन इन',
      signingIn: 'साइन इन हो रहा है…',
      registerBtn: 'खाता बनाएँ',
      creating: 'खाता बन रहा है…',
      disclaimer:
        'ईमेल साइन-इन केवल आपके खाते में प्रवेश देता है — जब तक सत्यापन चरण पूरा न हो, यह ईमेल स्वामित्व की पुष्टि नहीं करता। कोई भी तरीका नागरिकता या सरकारी पहचान की पुष्टि नहीं करता।',
      alreadySignedIn: 'आप {name} के रूप में साइन इन हैं।',
      goHome: 'होम पेज पर जाएँ',
      goTokens: 'मेरे टोकन खोलें',
      goPartner: 'फ़ैसिलिटी पोर्टल खोलें',
      goControl: 'कंट्रोल सेंटर खोलें',
      staffHint: 'अधिकृत स्टाफ खाते साइन इन के बाद सीधे अपने कार्यस्थल पर जाते हैं।',
      backToHome: 'होम पर लौटें',
    },
    help: {
      heading: 'सहायता और नागरिक मार्गदर्शिका',
      subtitle: 'पहली बार आने वाले नागरिकों के लिए सरल उत्तर — बिना खाते के।',
      faqs: [
        [
          'सेवा कैसे खोजें?',
          'खोज बॉक्स में सरल शब्दों में लिखें या नीचे दी गई श्रेणी चुनें। विभाग का आधिकारिक नाम जानना ज़रूरी नहीं है।',
        ],
        [
          'जाने से पहले कैसे तैयारी करें?',
          'केंद्र और सेवा पेज पर पता, जानकारी का स्रोत और दस्तावेज़ सूची देखें। आप अपने फ़ोन पर ही चेक कर सकते हैं; कुछ भी अपलोड नहीं होता।',
        ],
        [
          'ऑनलाइन टोकन कैसे काम करते हैं?',
          'ऑनलाइन टोकन केवल उन्हीं केंद्रों पर काम करते हैं जो सक्रिय रूप से QueuelessBharat से जुड़े हैं। "सत्यापित स्रोत" का अर्थ केवल प्रकाशित जानकारी की पुष्टि है।',
        ],
        [
          'अनुमानित प्रतीक्षा समय का क्या अर्थ है?',
          'यह हाल की काउंटर गति पर आधारित अनुमान है, पक्का अपॉइंटमेंट समय नहीं। वास्तविक समय बदल सकता है।',
        ],
        [
          'यदि जानकारी उपलब्ध न हो तो क्या करें?',
          'जहाँ संपर्क नंबर, वेबसाइट या लाइव समय उपलब्ध नहीं है वहाँ अनुमान लगाने के बजाय "अनुपलब्ध" दिखाया जाता है। जाने से पहले केंद्र से सीधे पुष्टि करें।',
        ],
        [
          'भाषा कैसे बदलें?',
          'किसी भी पृष्ठ के ऊपर भाषा विकल्प (EN / हिं / मरा) से अंग्रेज़ी, हिन्दी और मराठी में कभी भी बदलें।',
        ],
        [
          'टोकन कैसे प्रबंधित या रद्द करें?',
          'साइन इन होने पर "मेरे टोकन" खोलकर अपनी स्थिति देखें, रिफ्रेश करें या कतार रद्द करें। रद्द करने से पहले पुष्टि पूछी जाती है।',
        ],
      ],
      searchCta: 'सेवाएँ खोजें',
      homeCta: 'होम पर लौटें',
    },
    categories: {
      hospital: 'अस्पताल',
      government_office: 'सरकारी दफ़्तर',
      rto: 'परिवहन / RTO',
      municipal_service_centre: 'नगर निगम केंद्र',
      university: 'विश्वविद्यालय',
      college: 'कॉलेज',
      diagnostic_centre: 'जांच केंद्र',
      bank: 'बैंक',
      restaurant: 'रेस्तरां',
      cafeteria: 'कैफ़ेटेरिया',
      hotel: 'होटल',
      public_service_centre: 'जन सेवा केंद्र',
    },
    ownership: {
      government: 'सरकारी',
      private: 'निजी',
      ppp: 'सार्वजनिक-निजी',
      unknown: 'स्वामित्व अज्ञात',
    },
  },
  mr: {
    nav: {
      home: 'होम',
      search: 'शोधा',
      tokens: 'माझे टोकन',
      help: 'मदत',
      account: 'खाते',
      skipToMain: 'मुख्य मजकुराकडे जा',
      primaryNavLabel: 'मुख्य नेव्हिगेशन',
      mobileNavLabel: 'मोबाइल नेव्हिगेशन',
      chooseLanguage: 'भाषा निवडा',
      lightMode: 'लाइट मोड सुरू करा',
      darkMode: 'डार्क मोड सुरू करा',
      signIn: 'साइन इन',
      signOut: 'साइन आउट',
      tagline: 'निघण्यापूर्वी जाणून घ्या',
      simulationBadge: 'सिम्युलेशन लॅब',
    },
    home: {
      eyebrow: 'निघण्यापूर्वी जाणून घ्या',
      title: 'तयार होऊन पोहोचा. रांगेतला वेळ वाचवा.',
      subtitle:
        'हवी असलेली सेवा शोधा (उदा. परवाना, क्लिनिक किंवा प्रमाणपत्र), आवश्यक कागदपत्रे पहा आणि ऑनलाइन रांग उपलब्ध आहे का ते तपासा.',
      searchPlaceholder: 'कोणती सेवा? (परवाना, क्लिनिक)',
      allCities: 'सर्व उपलब्ध शहरे',
      cityLabel: 'शहर',
      searchCta: 'शोधा',
      categoriesHeading: 'सामान्य सेवा',
      viewAll: 'निर्देशिका पहा',
      categoryItems: {
        hospital: { title: 'रुग्णालये', sub: 'ओपीडी व तपासणी' },
        rto: { title: 'परिवहन / RTO', sub: 'परवाना व RC' },
        government_office: { title: 'शासकीय कार्यालये', sub: 'प्रमाणपत्रे' },
        municipal_service_centre: { title: 'महापालिका', sub: 'स्थानिक कार्यालये' },
        bank: { title: 'बँका', sub: 'शाखा कक्ष' },
        university: { title: 'विद्यापीठे', sub: 'विद्यार्थी मदत' },
      },
      howHeading: 'QueuelessBharat कसे वापरावे',
      steps: [
        [
          '01',
          'सेवा किंवा ठिकाण शोधा',
          'सोप्या शब्दांत टाइप करा — शासकीय विभागाचे अधिकृत नाव माहीत असणे आवश्यक नाही.',
        ],
        [
          '02',
          'कागदपत्रे व माहिती पहा',
          'निघण्यापूर्वी पत्ता, माहितीचा स्रोत आणि आवश्यक कागदपत्रे तपासा.',
        ],
        [
          '03',
          'उपलब्ध ठिकाणी टोकन घ्या',
          'फक्त सहभागी केंद्रांवर ऑनलाइन टोकन घेऊन तुमचा क्रमांक पहा.',
        ],
      ],
      pillars: [
        [
          'माहितीचा स्पष्ट स्रोत',
          'प्रत्येक नोंदीत माहिती कोठून आली ते दाखवले जाते. पडताळणी म्हणजे ऑनलाइन रांग सुरू आहे असा अर्थ नाही.',
        ],
        [
          'भेटीपूर्वी पूर्ण तयारी',
          'कागदपत्रांची यादी स्वतःच्या फोनवर तपासा. अपूर्ण माहिती स्पष्टपणे दर्शवली जाते.',
        ],
        [
          'प्रामाणिक प्रतीक्षा वेळ',
          'लाइव्ह वेळ उपलब्ध नसल्यास अंदाज न लावता थेट उपलब्ध नाही असे दाखवले जाते.',
        ],
      ],
      activeTokenHeading: 'तुमचे सक्रिय टोकन',
      openTokenBtn: 'माझे टोकन उघडा',
      demoPassBadge: 'नमुना टोकन · लाइव्ह नाही',
      demoPassHeading: 'ऑनलाइन टोकन कसे दिसते',
      demoPassCaption:
        'हा फक्त नमुना लेआउट आहे — सक्रिय तिकीट किंवा लाइव्ह रांग नाही. सहभागी केंद्रावर सामील झाल्यावर खरे टोकन "माझे टोकन" मध्ये दिसतात.',
      demoPassDesk: 'उदाहरण सेवा केंद्र',
      demoPassService: 'नमुना टोकन लेआउट',
      helpStripText: 'पहिल्यांदाच वापरत आहात?',
      helpStripCta: 'सोपी मार्गदर्शिका वाचा',
      simBanner: 'डेव्हलपर सिम्युलेशन सँडबॉक्स सार्वजनिक निर्देशिकेपासून वेगळे उपलब्ध आहे.',
      simLink: 'सिम्युलेशन सँडबॉक्स उघडा',
      availabilityNote:
        'नवीन शहरे जोडली जातील तसे सार्वजनिक नोंदी दिसतील. ऑनलाइन रांगा फक्त सहभागी केंद्रांवर सुरू होतात.',
      footerNote: 'स्वतंत्र नागरी-तंत्रज्ञान मंच · कोणत्याही शासकीय संस्थेशी संलग्न नाही',
    },
    search: {
      heading: 'सेवा किंवा केंद्र शोधा',
      subtitle: 'नाव, पत्ता किंवा सेवेनुसार प्रकाशित केंद्रे शोधा. साइन इन आवश्यक नाही.',
      searchPlaceholder: 'सेवा, कार्यालय किंवा रस्ता शोधा',
      allCities: 'सर्व उपलब्ध शहरे',
      allCategories: 'सर्व प्रकार',
      ownershipLabel: 'मालकी',
      verificationLabel: 'माहिती स्थिती',
      partnershipLabel: 'ऑनलाइन रांगा',
      filterAll: 'सर्व',
      gov: 'शासकीय',
      private: 'खाजगी',
      ppp: 'सार्वजनिक-खाजगी',
      unknown: 'अज्ञात',
      verifiedOnly: 'सत्यापित स्रोत',
      unverifiedOnly: 'असत्यापित',
      activePartnersOnly: 'ऑनलाइन रांग सुरू',
      searchBtn: 'शोधा',
      clearFilters: 'फिल्टर काढा',
      loadingTitle: 'केंद्रे लोड होत आहेत…',
      loadingDesc: 'निर्देशिकेत योग्य केंद्रे शोधली जात आहेत.',
      errorTitle: 'केंद्रे सध्या लोड करता आली नाहीत',
      errorDesc: 'कृपया इंटरनेट कनेक्शन तपासून पुन्हा प्रयत्न करा.',
      rateLimitDesc: 'थोड्या वेळात खूप विनंत्या आल्या आहेत. कृपया थोड्या वेळाने पुन्हा प्रयत्न करा.',
      retryBtn: 'पुन्हा प्रयत्न करा',
      emptyTitle: 'इथे अद्याप कोणतीही केंद्रे प्रकाशित नाहीत',
      emptyDesc:
        'नवीन शहरे जोडली जातील तसे खरी केंद्रे येथे दिसतील. QueuelessBharat नमुना कार्यालये लाइव्ह म्हणून दाखवत नाही.',
      emptyFilteredTitle: 'जुळणारी केंद्रे सापडली नाहीत',
      emptyFilteredDesc: 'सोपा शब्द (उदा. "clinic" किंवा "licence") वापरा किंवा फिल्टर काढा.',
      resultsCount: '{count} नोंदी',
      showingRange: '{total} पैकी {start}–{end}',
      previous: 'मागील',
      next: 'पुढील',
      checkDetails: 'केंद्राचा तपशील पहा',
      listedServices: '{count} सूचीबद्ध सेवा',
      liveQueueOpen: 'ऑनलाइन रांग सुरू',
      liveQueueUnavailable: 'लाइव्ह प्रतीक्षा वेळ उपलब्ध नाही',
      simulatedLabel: 'नमुना नोंद (प्रत्यक्ष नाही)',
      verifiedSource: 'सत्यापित स्रोत',
      unverified: 'असत्यापित',
      inReview: 'पुनरावलोकनाधीन',
      needsReverification: 'पुन्हा तपासणी आवश्यक',
      rejected: 'सत्यापित नाही',
      partnerActive: 'सहभागी केंद्र',
      notPartnered: 'ऑनलाइन रांग सुरू नाही',
      devSimToggle: 'वेगळ्या डेमो नोंदी दाखवा (फक्त देव)',
    },
    facility: {
      backToSearch: 'शोध निकालांवर परत जा',
      ownership: 'मालकी',
      infoStatus: 'माहिती स्थिती',
      onlineQueues: 'ऑनलाइन रांगा',
      lastReviewed: 'शेवटची तपासणी',
      infoSource: 'माहितीचा स्रोत',
      contact: 'संपर्क',
      website: 'अधिकृत वेबसाइट',
      directions: 'मार्ग पहा',
      notProvided: 'अद्याप उपलब्ध नाही',
      notPublished: 'अद्याप तपासलेले नाही',
      availableServices: 'उपलब्ध सेवा',
      noServicesTitle: 'अद्याप प्रकाशित सेवा नाहीत',
      noServicesDesc: 'या केंद्रासाठी सेवा तपशील अद्याप प्रकाशित झालेले नाहीत.',
      checkDetails: 'तपशील पहा',
      queuePanelTitle: 'ऑनलाइन रांग उपलब्धता',
      queueAvailableTitle: 'ऑनलाइन रांग सुरू',
      queueAvailableDesc:
        'पात्र सेवांसाठी अंदाजे प्रतीक्षा वेळ पहा आणि ऑनलाइन टोकन घ्या.',
      queueUnavailableTitle: 'लाइव्ह प्रतीक्षा वेळ उपलब्ध नाही',
      queueUnavailableDesc:
        'माहितीची पडताळणी फक्त प्रसिद्ध तपशिलाची खात्री करते. हे केंद्र सध्या QueuelessBharat वर ऑनलाइन टोकन देत नाही.',
      openTokensBtn: 'सेवा निवडा',
      tokensUnavailableBtn: 'ऑनलाइन टोकन उपलब्ध नाहीत',
      shareLink: 'शेअर करण्यायोग्य लिंक',
      copyLink: 'लिंक कॉपी करा',
      copied: 'कॉपी झाली',
      notFoundTitle: 'केंद्र सापडले नाही',
      notFoundDesc: 'हे केंद्र सार्वजनिक निर्देशिकेत सापडले नाही.',
      simulatedBanner: 'नमुना डेटा सूचना: हे केंद्र फक्त चाचणीसाठी सिम्युलेटेड नोंद आहे.',
      verifiedSourceOnlyNote: 'फक्त प्रसिद्ध माहितीची पडताळणी — सक्रिय रांग भागीदारी नाही.',
      openSource: 'स्रोत पहा',
    },
    service: {
      backToFacility: '{facility} वर परत जा',
      journeyLabel: 'भेटीच्या तयारीचे टप्पे',
      step1Title: 'केंद्राचा तपशील पहा',
      step1Desc: 'स्रोत माहिती केंद्र पानावर दाखवली आहे',
      step2Title: 'कागदपत्रे तयार करा',
      step2Desc: 'फक्त तुमच्या फोनवर जतन होते',
      step3Title: 'ऑनलाइन रांग',
      step3DescReady: 'चेक-इनसाठी उपलब्ध',
      step3DescUnavailable: 'येथे अद्याप उपलब्ध नाही',
      checklistHeading: 'कागदपत्र यादी',
      checklistLocalNote: 'फक्त तुमच्या फोन किंवा कॉम्प्युटरवर जतन होते. सर्व्हरवर अपलोड होत नाही.',
      checklistReady: '{total} पैकी {done} तयार',
      checklistEmpty:
        'या सेवेसाठी अद्याप सत्यापित कागदपत्र यादी प्रकाशित नाही. कृपया थेट केंद्राशी खात्री करा.',
      mandatory: 'आवश्यक',
      optional: 'ऐच्छिक',
      conditional: 'अटींवर आधारित',
      original: 'मूळ प्रत आवश्यक',
      photocopy: 'छायाप्रत आवश्यक',
      bothDocs: 'मूळ प्रत + छायाप्रत',
      waitHeading: 'अंदाजित प्रतीक्षा वेळ',
      waitUnavailableTitle: 'लाइव्ह प्रतीक्षा वेळ उपलब्ध नाही',
      waitUnavailableDesc: 'या सेवेसाठी अद्याप लाइव्ह काउंटर डेटा उपलब्ध नाही.',
      estimatedWait: 'अंदाजित प्रतीक्षा वेळ',
      peopleAhead: 'पुढे असलेले लोक',
      countersOpen: 'सुरू असलेले काउंटर',
      minutes: 'मिनिटे',
      noBookingNote: 'आम्ही प्रतीक्षा वेळेचा अंदाज लावत नाही किंवा आगाऊ बुकिंग देत नाही.',
      checkInBtn: 'ऑनलाइन टोकन घ्या',
      checkInUnavailable: 'ऑनलाइन चेक-इन उपलब्ध नाही',
      signInToCheckIn: 'टोकनसाठी साइन इन करा',
      notFoundTitle: 'या केंद्रावर ही सेवा सापडली नाही',
      notFoundDesc: 'ही सेवा या केंद्राची नाही किंवा अद्याप प्रकाशित नाही.',
      checklistDisclaimer:
        'यादी पूर्ण केल्याने तयारी सोपी होते — ती मंजुरी किंवा जलद सेवेची हमी देत नाही.',
      simulatedBanner: 'नमुना डेटा सूचना: येथील आकडे फक्त चाचणीसाठी सिम्युलेटेड आहेत.',
      sourceTitle: 'माहितीचा स्रोत',
      reviewDate: 'शेवटची तपासणी',
    },
    pass: {
      tokenLabel: 'टोकन क्रमांक',
      ahead: 'पुढे असलेले लोक',
      countersOpen: 'सुरू असलेले काउंटर',
      estWait: 'अंदाजित प्रतीक्षा वेळ',
      lastUpdated: 'शेवटचे अपडेट',
      sampleOnly: 'फक्त नमुना',
      waiting: 'प्रतीक्षेत',
      called: 'बोलावले · काउंटरवर या',
      inService: 'काउंटरवर · सेवा सुरू',
      completed: 'पूर्ण',
      cancelled: 'रद्द',
      noShow: 'अनुपस्थित',
      steps: ['जारी', 'प्रतीक्षा', 'काउंटर', 'पूर्ण'],
      approxNote:
        'अंदाजित प्रतीक्षा वेळ अलीकडच्या काउंटर गतीवर आधारित आहे — ती निश्चित वेळ नाही.',
    },
    tokens: {
      heading: 'माझे टोकन',
      subtitle: 'सहभागी केंद्रांवर तुमचे सक्रिय टोकन ट्रॅक करा.',
      signInTitle: 'टोकन पाहण्यासाठी साइन इन करा',
      signInDesc:
        'सार्वजनिक माहिती पाहण्यासाठी खात्याची गरज नाही. ऑनलाइन टोकन घेण्यासाठीच साइन इन करा.',
      signInBtn: 'साइन इन',
      emptyTitle: 'कोणतेही सक्रिय टोकन नाही',
      emptyDesc:
        'सहभागी केंद्राच्या ऑनलाइन रांगेत सामील झाल्यावर तुमचे डिजिटल टोकन येथे दिसेल.',
      findServiceBtn: 'सेवा शोधा',
      refreshBtn: 'स्थिती ताजी करा',
      leaveBtn: 'रांग सोडा',
      leaveConfirmTitle: 'तुम्हाला ही रांग सोडायची आहे का?',
      leaveConfirmDesc:
        'रांगेतील तुमचा सध्याचा क्रमांक रद्द होईल. रांग सुरू असल्यास तुम्ही नंतर पुन्हा सामील होऊ शकता.',
      leaveConfirmBtn: 'होय, रांग सोडा',
      keepWaitingBtn: 'प्रतीक्षा सुरू ठेवा',
      dismissBtn: 'पूर्ण तिकीट काढा',
      unavailableTitle: 'रांग स्थिती सध्या उपलब्ध नाही',
      unavailableDesc: 'सध्या लाइव्ह अपडेट मिळाले नाहीत. कृपया थोड्या वेळाने पुन्हा प्रयत्न करा.',
      expiredNotice: 'तुमचे सत्र संपले आहे. टोकन पाहण्यासाठी कृपया पुन्हा साइन इन करा.',
      backToDiscover: 'निर्देशिका पहा',
      joinFromSimNote: 'डेव्हलपमेंट सिम्युलेशन उघडायचे आहे का?',
      statusLiveNote: 'टोकन सक्रिय असताना स्थिती आपोआप अपडेट होते.',
      loadingTicket: 'टोकन स्थिती लोड होत आहे…',
    },
    auth: {
      artHeading: 'प्रत्येक भेटीची शांत आणि सोपी तयारी.',
      artPoints: [
        'सार्वजनिक माहिती पाहण्यासाठी साइन इन आवश्यक नाही.',
        'फक्त ऑनलाइन टोकन घेण्यासाठी साइन इन करा.',
        'Google किंवा ईमेल साइन इन नागरिकत्व किंवा ओळखपत्र पडताळत नाही.',
      ],
      title: 'QueuelessBharat मध्ये साइन इन करा',
      subtitle: 'सहभागी केंद्रांवरील टोकन व्यवस्थापित करण्यासाठी Google किंवा ईमेल वापरा.',
      googleTab: 'Google',
      emailTab: 'ईमेल साइन इन',
      registerTab: 'खाते तयार करा',
      staffRequestTab: 'स्टाफ प्रवेश विनंती',
      googleUnavailable:
        'Google साइन-इन सध्या उपलब्ध नाही. तुम्ही ईमेलने पुढे जाऊ शकता किंवा नंतर पुन्हा प्रयत्न करा.',
      orUseEmail: 'किंवा ईमेल वापरा',
      emailLabel: 'ईमेल पत्ता',
      passwordLabel: 'पासवर्ड',
      fullNameLabel: 'पूर्ण नाव',
      signInBtn: 'साइन इन',
      signingIn: 'साइन इन होत आहे…',
      registerBtn: 'खाते तयार करा',
      creating: 'खाते तयार होत आहे…',
      disclaimer:
        'ईमेल साइन-इन फक्त खात्यात प्रवेश देते — पडताळणी टप्पा पूर्ण झाल्याशिवाय ते ईमेल मालकीची खात्री करत नाही. कोणतीही पद्धत नागरिकत्व किंवा शासकीय ओळखपत्र पडताळत नाही.',
      alreadySignedIn: 'तुम्ही {name} म्हणून साइन इन आहात.',
      goHome: 'होमवर जा',
      goTokens: 'माझे टोकन उघडा',
      goPartner: 'फॅसिलिटी पोर्टल उघडा',
      goControl: 'कंट्रोल सेंटर उघडा',
      staffHint: 'अधिकृत कर्मचारी साइन इननंतर थेट त्यांच्या पोर्टलवर जातात.',
      backToHome: 'होमवर परत जा',
    },
    help: {
      heading: 'मदत आणि नागरिक मार्गदर्शिका',
      subtitle: 'पहिल्यांदा येणाऱ्या नागरिकांसाठी सोपी उत्तरे — खात्याशिवाय.',
      faqs: [
        [
          'सेवा कशी शोधावी?',
          'शोध बॉक्समध्ये सोप्या शब्दांत टाइप करा किंवा खालील श्रेणी निवडा. विभागाचे अधिकृत नाव आवश्यक नाही.',
        ],
        [
          'भेटीपूर्वी तयारी कशी करावी?',
          'केंद्र आणि सेवा पानावर पत्ता, माहितीचा स्रोत आणि कागदपत्र यादी पहा. तुम्ही स्वतःच्या फोनवर टिक करू शकता; कोणतीही माहिती अपलोड होत नाही.',
        ],
        [
          'ऑनलाइन टोकन कसे काम करतात?',
          'फक्त QueuelessBharat सोबत सक्रियपणे सहभागी असलेल्या केंद्रांवरच ऑनलाइन टोकन चालतात. "सत्यापित स्रोत" म्हणजे फक्त प्रसिद्ध माहितीची पडताळणी.',
        ],
        [
          'अंदाजित प्रतीक्षा वेळ म्हणजे काय?',
          'ती अलीकडच्या काउंटर गतीवर आधारित अंदाजे वेळ आहे, निश्चित अपॉइंटमेंट नाही. प्रत्यक्ष वेळ बदलू शकते.',
        ],
        [
          'माहिती उपलब्ध नसेल तर काय करावे?',
          'संपर्क क्रमांक, वेबसाइट किंवा लाइव्ह वेळ नसल्यास अंदाज न लावता "उपलब्ध नाही" दाखवले जाते. जाण्यापूर्वी थेट केंद्राशी खात्री करा.',
        ],
        [
          'भाषा कशी बदलावी?',
          'कोणत्याही पानाच्या वरच्या भागात असलेल्या भाषा निवडीने (EN / हिं / मरा) इंग्रजी, हिंदी आणि मराठी कधीही बदला.',
        ],
        [
          'टोकन कसे व्यवस्थापित किंवा रद्द करावे?',
          'साइन इन करून "माझे टोकन" उघडा, स्थिती ताजी करा किंवा रांग सोडा. चूक होऊ नये म्हणून आधी खात्री विचारली जाते.',
        ],
      ],
      searchCta: 'सेवा शोधा',
      homeCta: 'होमवर परत जा',
    },
    categories: {
      hospital: 'रुग्णालय',
      government_office: 'शासकीय कार्यालय',
      rto: 'परिवहन / RTO',
      municipal_service_centre: 'महापालिका केंद्र',
      university: 'विद्यापीठ',
      college: 'महाविद्यालय',
      diagnostic_centre: 'तपासणी केंद्र',
      bank: 'बँक',
      restaurant: 'रेस्टॉरंट',
      cafeteria: 'कॅफेटेरिया',
      hotel: 'हॉटेल',
      public_service_centre: 'जन सेवा केंद्र',
    },
    ownership: {
      government: 'शासकीय',
      private: 'खाजगी',
      ppp: 'सार्वजनिक-खाजगी',
      unknown: 'मालकी अज्ञात',
    },
  },
}
