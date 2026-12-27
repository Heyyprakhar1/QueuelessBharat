import type { Language } from './types'

export interface WorkspaceCopy {
  common: {
    loading: string
    skipToMain: string
    skipToWorkspace: string
    citizenPortal: string
    signIn: string
    signOut: string
    lightMode: string
    darkMode: string
    chooseLanguage: string
    openMenu: string
    closeMenu: string
    expandSidebar: string
    collapseSidebar: string
    breadcrumbLabel: string
    activeFacility: string
    simBadge: string
    refresh: string
    retry: string
    cancel: string
    confirm: string
    save: string
    close: string
    errorPrefix: string
    noData: string
  }
  partner: {
    badge: string
    portalName: string
    sidebarLabel: string
    navLabel: string
    groups: {
      operations: string
      facility: string
      insights: string
      configuration: string
      platform: string
    }
    nav: {
      overview: string
      liveQueue: string
      walkIn: string
      counters: string
      services: string
      staff: string
      reports: string
      displays: string
      settings: string
      controlCenter: string
    }
    roles: {
      admin: string
      manager: string
      operator: string
      defaultName: string
    }
    simulatedWarningTitle: string
    simulatedWarningBody: string
    pages: {
      overviewTitle: string
      overviewSubtitle: string
      queueTitle: string
      queueSubtitle: string
      walkInTitle: string
      walkInSubtitle: string
      countersTitle: string
      countersSubtitle: string
      servicesTitle: string
      servicesSubtitle: string
      staffTitle: string
      staffSubtitle: string
      reportsTitle: string
      reportsSubtitle: string
      displaysTitle: string
      displaysSubtitle: string
      settingsTitle: string
      settingsSubtitle: string
      deskTitle: string
    }
  }
  control: {
    badge: string
    portalName: string
    sidebarLabel: string
    navLabel: string
    groups: {
      operations: string
      directory: string
      team: string
      governance: string
    }
    nav: {
      overview: string
      partnerships: string
      analytics: string
      facilities: string
      createFacility: string
      facilityDetail: string
      reviews: string
      publication: string
      services: string
      staff: string
      auditLogs: string
      systemHealth: string
    }
    defaultAdminName: string
    pages: {
      overviewTitle: string
      overviewSubtitle: string
      partnershipsTitle: string
      partnershipsSubtitle: string
      analyticsTitle: string
      analyticsSubtitle: string
      facilitiesTitle: string
      facilitiesSubtitle: string
      reviewsTitle: string
      reviewsSubtitle: string
      publicationTitle: string
      publicationSubtitle: string
      servicesTitle: string
      servicesSubtitle: string
      teamTitle: string
      teamSubtitle: string
      auditTitle: string
      auditSubtitle: string
      healthTitle: string
      healthSubtitle: string
    }
  }
}

export const WORKSPACE_COPY: Record<Language, WorkspaceCopy> = {
  en: {
    common: {
      loading: 'Loading...',
      skipToMain: 'Skip to main content',
      skipToWorkspace: 'Skip to main workspace',
      citizenPortal: 'Citizen Portal',
      signIn: 'Sign in',
      signOut: 'Sign out',
      lightMode: 'Switch to light mode',
      darkMode: 'Switch to dark mode',
      chooseLanguage: 'Choose language',
      openMenu: 'Open navigation menu',
      closeMenu: 'Close navigation menu',
      expandSidebar: 'Expand sidebar',
      collapseSidebar: 'Collapse sidebar',
      breadcrumbLabel: 'Breadcrumb',
      activeFacility: 'Active facility context',
      simBadge: 'Sim',
      refresh: 'Refresh',
      retry: 'Retry',
      cancel: 'Cancel',
      confirm: 'Confirm',
      save: 'Save',
      close: 'Close',
      errorPrefix: 'Error',
      noData: 'No records available',
    },
    partner: {
      badge: 'Partner',
      portalName: 'Partner Portal',
      sidebarLabel: 'Partner Portal sidebar',
      navLabel: 'Partner Portal navigation',
      groups: {
        operations: 'Operations',
        facility: 'Facility',
        insights: 'Insights',
        configuration: 'Configuration',
        platform: 'Platform',
      },
      nav: {
        overview: 'Overview',
        liveQueue: 'Live Queue',
        walkIn: 'Walk-in',
        counters: 'Counters',
        services: 'Services',
        staff: 'Staff',
        reports: 'Reports',
        displays: 'Displays',
        settings: 'Settings',
        controlCenter: 'Control Center',
      },
      roles: {
        admin: 'Administrator',
        manager: 'Facility Manager',
        operator: 'Operator',
        defaultName: 'Operator',
      },
      simulatedWarningTitle: 'Development-only simulated fixture:',
      simulatedWarningBody:
        'Isolated from real operational partnerships and live public queues.',
      pages: {
        overviewTitle: 'Facility Overview',
        overviewSubtitle: 'Live counter status, active queues, and operational readiness.',
        queueTitle: 'Live Queue',
        queueSubtitle: 'Call, recall, serve, hand off, and complete tokens in order.',
        walkInTitle: 'Walk-in Registration',
        walkInSubtitle: 'Issue tokens for visitors without a smartphone.',
        countersTitle: 'Counter Management',
        countersSubtitle: 'Manage counter status, staffing, and service assignments.',
        servicesTitle: 'Services & Availability',
        servicesSubtitle: 'Control service availability and operational hours.',
        staffTitle: 'Facility Staff',
        staffSubtitle: 'Manage facility operators, managers, and counter assignments.',
        reportsTitle: 'Operational Reports',
        reportsSubtitle: 'Review persisted outcomes, service metrics, and aggregate CSV exports.',
        displaysTitle: 'Public Queue Displays',
        displaysSubtitle: 'Manage authorized waiting-room screen credentials and live status.',
        settingsTitle: 'Partnership & Operational Settings',
        settingsSubtitle: 'Configure operational rules and facility metadata.',
        deskTitle: 'Operator Desk',
      },
    },
    control: {
      badge: 'Control',
      portalName: 'Control Center',
      sidebarLabel: 'Control Center sidebar',
      navLabel: 'Control Center navigation',
      groups: {
        operations: 'Operations',
        directory: 'Directory',
        team: 'Team',
        governance: 'Governance',
      },
      nav: {
        overview: 'Overview',
        partnerships: 'Partnerships',
        analytics: 'Analytics',
        facilities: 'Facilities',
        createFacility: 'Create Facility',
        facilityDetail: 'Facility Detail',
        reviews: 'Verification Queue',
        publication: 'Publication',
        services: 'Services',
        staff: 'Staff',
        auditLogs: 'Audit Logs',
        systemHealth: 'System Health',
      },
      defaultAdminName: 'Administrator',
      pages: {
        overviewTitle: 'Overview',
        overviewSubtitle: 'Operational health, verification backlog, and pending approvals.',
        partnershipsTitle: 'Partnerships & Onboarding',
        partnershipsSubtitle: 'Verify representatives, review readiness, and activate eligible partners.',
        analyticsTitle: 'Platform Analytics',
        analyticsSubtitle: 'Provenance-isolated operational metrics across facilities.',
        facilitiesTitle: 'Facilities',
        facilitiesSubtitle: 'Manage facility records, verification status, and publication state.',
        reviewsTitle: 'Verification Queue',
        reviewsSubtitle: 'Review pending facility and service submissions before publishing.',
        publicationTitle: 'Publication & Visibility',
        publicationSubtitle: 'Publish or unpublish verified facilities and services.',
        servicesTitle: 'Services',
        servicesSubtitle: 'Govern public service listings and preparation details.',
        teamTitle: 'Team & Staff',
        teamSubtitle: 'Approve pending staff requests and provision authorized accounts.',
        auditTitle: 'Audit Logs',
        auditSubtitle: 'Trace administrative, tenancy, publication, and display actions.',
        healthTitle: 'System Health',
        healthSubtitle: 'API liveness, database connectivity, and runtime environment status.',
      },
    },
  },
  hi: {
    common: {
      loading: 'लोड हो रहा है...',
      skipToMain: 'मुख्य सामग्री पर जाएँ',
      skipToWorkspace: 'मुख्य कार्यक्षेत्र पर जाएँ',
      citizenPortal: 'नागरिक पोर्टल',
      signIn: 'साइन इन',
      signOut: 'साइन आउट',
      lightMode: 'लाइट मोड में बदलें',
      darkMode: 'डार्क मोड में बदलें',
      chooseLanguage: 'भाषा चुनें',
      openMenu: 'नेविगेशन मेनू खोलें',
      closeMenu: 'नेविगेशन मेनू बंद करें',
      expandSidebar: 'साइडबार खोलें',
      collapseSidebar: 'साइडबार छोटा करें',
      breadcrumbLabel: 'पथ',
      activeFacility: 'सक्रिय केंद्र चुनें',
      simBadge: 'सिम',
      refresh: 'रिफ्रेश करें',
      retry: 'पुनः प्रयास करें',
      cancel: 'रद्द करें',
      confirm: 'पुष्टि करें',
      save: 'सहेजें',
      close: 'बंद करें',
      errorPrefix: 'त्रुटि',
      noData: 'कोई रिकॉर्ड उपलब्ध नहीं है',
    },
    partner: {
      badge: 'पार्टनर',
      portalName: 'पार्टनर पोर्टल',
      sidebarLabel: 'पार्टनर पोर्टल साइडबार',
      navLabel: 'पार्टनर पोर्टल नेविगेशन',
      groups: {
        operations: 'संचालन',
        facility: 'केंद्र',
        insights: 'रिपोर्ट व विश्लेषण',
        configuration: 'सेटिंग्स',
        platform: 'प्लेटफ़ॉर्म',
      },
      nav: {
        overview: 'सारांश',
        liveQueue: 'लाइव कतार',
        walkIn: 'वॉक-इन',
        counters: 'काउंटर',
        services: 'सेवाएँ',
        staff: 'स्टाफ़',
        reports: 'रिपोर्ट',
        displays: 'डिस्प्ले',
        settings: 'सेटिंग्स',
        controlCenter: 'कंट्रोल सेंटर',
      },
      roles: {
        admin: 'प्रशासक',
        manager: 'केंद्र प्रबंधक',
        operator: 'ऑपरेटर',
        defaultName: 'ऑपरेटर',
      },
      simulatedWarningTitle: 'केवल डेवलपमेंट सिम्युलेटेड डेटा:',
      simulatedWarningBody:
        'यह वास्तविक साझेदारी और लाइव सार्वजनिक कतारों से पूरी तरह अलग है।',
      pages: {
        overviewTitle: 'केंद्र सारांश',
        overviewSubtitle: 'लाइव काउंटर स्थिति, सक्रिय कतारें और संचालन तैयारी।',
        queueTitle: 'लाइव कतार',
        queueSubtitle: 'टोकन बुलाएँ, दोबारा कॉल करें, सेवा शुरू करें, ट्रांसफ़र करें और पूरा करें।',
        walkInTitle: 'वॉक-इन पंजीकरण',
        walkInSubtitle: 'बिना स्मार्टफ़ोन वाले आगंतुकों के लिए टोकन जारी करें।',
        countersTitle: 'काउंटर',
        countersSubtitle: 'काउंटर की स्थिति, स्टाफ़ तैनाती और सेवा आवंटन प्रबंधित करें।',
        servicesTitle: 'सेवाएँ',
        servicesSubtitle: 'सेवा उपलब्धता और संचालन समय नियंत्रित करें।',
        staffTitle: 'स्टाफ़ व सदस्यता',
        staffSubtitle: 'केंद्र ऑपरेटर, प्रबंधक और काउंटर असाइनमेंट प्रबंधित करें।',
        reportsTitle: 'संचालन रिपोर्ट',
        reportsSubtitle: 'दर्ज परिणाम, सेवा आँकड़े और CSV एक्सपोर्ट देखें।',
        displaysTitle: 'कतार डिस्प्ले',
        displaysSubtitle: 'प्रतीक्षा कक्ष स्क्रीन लिंक और उनकी लाइव स्थिति प्रबंधित करें।',
        settingsTitle: 'केंद्र सेटिंग्स',
        settingsSubtitle: 'संचालन नियम और केंद्र विवरण अपडेट करें।',
        deskTitle: 'ऑपरेटर डेस्क',
      },
    },
    control: {
      badge: 'कंट्रोल',
      portalName: 'कंट्रोल सेंटर',
      sidebarLabel: 'कंट्रोल सेंटर साइडबार',
      navLabel: 'कंट्रोल सेंटर नेविगेशन',
      groups: {
        operations: 'संचालन',
        directory: 'निर्देशिका',
        team: 'टीम',
        governance: 'शासन व लॉग',
      },
      nav: {
        overview: 'सारांश',
        partnerships: 'साझेदारियाँ',
        analytics: 'एनालिटिक्स',
        facilities: 'केंद्र',
        createFacility: 'नया केंद्र जोड़ें',
        facilityDetail: 'केंद्र विवरण',
        reviews: 'सत्यापन कतार',
        publication: 'प्रकाशन',
        services: 'सेवाएँ',
        staff: 'स्टाफ़',
        auditLogs: 'ऑडिट लॉग',
        systemHealth: 'सिस्टम स्वास्थ्य',
      },
      defaultAdminName: 'प्रशासक',
      pages: {
        overviewTitle: 'प्लेटफ़ॉर्म सारांश',
        overviewSubtitle: 'सिस्टम स्थिति, लंबित सत्यापन और स्टाफ़ अनुमोदन।',
        partnershipsTitle: 'साझेदारियाँ',
        partnershipsSubtitle: 'प्रतिनिधियों का सत्यापन करें और पात्र केंद्रों को सक्रिय करें।',
        analyticsTitle: 'प्लेटफ़ॉर्म एनालिटिक्स',
        analyticsSubtitle: 'स्रोत के अनुसार अलग किए गए संचालन आँकड़े।',
        facilitiesTitle: 'निर्देशिका केंद्र',
        facilitiesSubtitle: 'केंद्र रिकॉर्ड, सत्यापन स्थिति और प्रकाशन प्रबंधित करें।',
        reviewsTitle: 'सत्यापन कतार',
        reviewsSubtitle: 'प्रकाशन से पहले लंबित केंद्र और सेवा अनुरोध जाँचें।',
        publicationTitle: 'प्रकाशन नियंत्रण',
        publicationSubtitle: 'सत्यापित केंद्रों और सेवाओं को प्रकाशित या अप्रकाशित करें।',
        servicesTitle: 'निर्देशिका सेवाएँ',
        servicesSubtitle: 'सार्वजनिक सेवा सूची और तैयारी विवरण प्रबंधित करें।',
        teamTitle: 'स्टाफ़ व उपयोगकर्ता',
        teamSubtitle: 'लंबित स्टाफ़ अनुरोध मंजूर करें और अधिकृत खाते बनाएँ।',
        auditTitle: 'ऑडिट लॉग',
        auditSubtitle: 'प्रशासनिक, सदस्यता, प्रकाशन और डिस्प्ले गतिविधियों का रिकॉर्ड देखें।',
        healthTitle: 'सिस्टम स्वास्थ्य',
        healthSubtitle: 'API स्थिति, डेटाबेस कनेक्टिविटी और रनटाइम वातावरण।',
      },
    },
  },
}
