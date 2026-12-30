import type { Language } from './types'

export interface DisplayCopy {
  pageTitle: string
  defaultTitle: string
  defaultSubtitle: string
  chooseLanguage: string
  lightMode: string
  darkMode: string
  statusPreview: string
  statusLive: string
  statusConnecting: string
  statusPaused: (seconds: number | null) => string
  statusUnavailable: string
  statusDisconnected: string
  previewBanner: string
  nonProdBanner: (env: string) => string
  nowCalling: string
  inService: string
  nextWaiting: string
  noCallsNow: string
  noInServiceNow: string
  noWaitingNow: string
  proceedTo: string
  defaultCounter: string
  overflowCalling: (shown: number, total: number, more: number) => string
  overflowInService: (shown: number, total: number, more: number) => string
  overflowWaiting: (shown: number, total: number, more: number) => string
  stateConnectingTitle: string
  stateMissingTitle: string
  stateAuthErrorTitle: string
  stateIneligibleTitle: string
  stateRateLimitedTitle: string
  stateDisconnectedTitle: string
  msgMissingCredential: string
  msgMissingHint: string
  msgInvalidFormat: string
  msgAuthError: string
  msgIneligible: string
  msgRateLimited: (seconds: number) => string
  msgServiceUnavailable: (seconds: number) => string
  msgDisconnectedStale: string
  msgDisconnectedRetrying: string
  msgStaleCleared: string
  msgWaitingSnapshot: string
  lastUpdate: string
  openCountersSuffix: string
  reloadNotice: string
}

export const DISPLAY_COPY: Record<Language, DisplayCopy> = {
  en: {
    pageTitle: 'Queue Display — QueuelessBharat',
    defaultTitle: 'QueuelessBharat Queue Display',
    defaultSubtitle: 'Standalone Waiting Room Display',
    chooseLanguage: 'Choose display language',
    lightMode: 'Switch display to light mode',
    darkMode: 'Switch display to dark mode',
    statusPreview: 'Preview',
    statusLive: 'Live',
    statusConnecting: 'Connecting…',
    statusPaused: (s) => (s ? `Paused (${s}s)` : 'Paused'),
    statusUnavailable: 'Unavailable',
    statusDisconnected: 'Disconnected',
    previewBanner: 'SIMULATED PREVIEW — TEST DATA ONLY · DO NOT USE FOR REAL VISITOR CALLS',
    nonProdBanner: (env) =>
      `NON-PRODUCTION ENVIRONMENT (${env.toUpperCase()}) — VERIFICATION DATA ONLY`,
    nowCalling: 'Now Calling',
    inService: 'In Service',
    nextWaiting: 'Next Waiting',
    noCallsNow: 'No tokens are being called right now.',
    noInServiceNow: 'No active counter sessions right now.',
    noWaitingNow: 'No tokens currently waiting.',
    proceedTo: 'Proceed to',
    defaultCounter: 'Desk',
    overflowCalling: (shown, total, more) =>
      `Showing ${shown} of ${total} active calls — ${more} more not shown`,
    overflowInService: (shown, total, more) =>
      `Showing ${shown} of ${total} in service — ${more} more not shown`,
    overflowWaiting: (shown, total, more) =>
      `Showing ${shown} of ${total} waiting — ${more} more in queue`,
    stateConnectingTitle: 'Connecting to Queue Display…',
    stateMissingTitle: 'Open Authorized Display Link',
    stateAuthErrorTitle: 'Display Link Invalid or Revoked',
    stateIneligibleTitle: 'Display Temporarily Unavailable',
    stateRateLimitedTitle: 'Display Refresh Paused',
    stateDisconnectedTitle: 'Display Disconnected — Data Cleared',
    msgMissingCredential:
      'No active display credential is loaded in memory. Because display links are not stored in browser storage, reloading this page requires reopening the authorized display link.',
    msgMissingHint:
      'For security, display links are held only in memory and are never saved in browser storage. If this screen reloaded, reopen the link issued from the Partner Portal (Displays).',
    msgInvalidFormat:
      'The display link format is invalid. Open a valid link generated from the Partner Portal.',
    msgAuthError:
      'This display link is invalid, expired, or has been revoked. Open a newly authorized link from the Partner Portal.',
    msgIneligible:
      'Queue display is paused because this facility or service is not currently eligible for public display.',
    msgRateLimited: (s) => `Display refresh rate limited. Retrying in ${s}s.`,
    msgServiceUnavailable: (s) => `Display service temporarily unavailable. Retrying in ${s}s.`,
    msgDisconnectedStale:
      'Unable to reach the queue server for more than 20 seconds. Outdated calls have been cleared for accuracy.',
    msgDisconnectedRetrying: 'Connection interrupted — attempting to reconnect…',
    msgStaleCleared:
      'Live feed has not refreshed for more than 20 seconds. Outdated queue calls were cleared so visitors do not follow old instructions.',
    msgWaitingSnapshot: 'Waiting for the next verified queue snapshot from the server.',
    lastUpdate: 'Last update',
    openCountersSuffix: 'open',
    reloadNotice: 'Reloading this screen requires reopening the authorized display link.',
  },
  hi: {
    pageTitle: 'कतार डिस्प्ले — QueuelessBharat',
    defaultTitle: 'QueuelessBharat कतार डिस्प्ले',
    defaultSubtitle: 'प्रतीक्षा कक्ष लाइव स्क्रीन',
    chooseLanguage: 'डिस्प्ले भाषा चुनें',
    lightMode: 'डिस्प्ले लाइट मोड में बदलें',
    darkMode: 'डिस्प्ले डार्क मोड में बदलें',
    statusPreview: 'प्रीव्यू',
    statusLive: 'लाइव',
    statusConnecting: 'जुड़ रहा है…',
    statusPaused: (s) => (s ? `रुका हुआ (${s} से.)` : 'रुका हुआ'),
    statusUnavailable: 'अनुपलब्ध',
    statusDisconnected: 'कनेक्शन टूटा',
    previewBanner: 'सिम्युलेटेड प्रीव्यू — केवल परीक्षण डेटा · वास्तविक टोकन कॉल के लिए उपयोग न करें',
    nonProdBanner: (env) =>
      `गैर-प्रोडक्शन वातावरण (${env.toUpperCase()}) — केवल सत्यापन डेटा`,
    nowCalling: 'अभी बुलाया जा रहा है',
    inService: 'सेवा में',
    nextWaiting: 'अगली बारी',
    noCallsNow: 'इस समय कोई टोकन नहीं बुलाया जा रहा है।',
    noInServiceNow: 'इस समय किसी काउंटर पर सक्रिय सेवा नहीं है।',
    noWaitingNow: 'अभी कोई टोकन प्रतीक्षा में नहीं है।',
    proceedTo: 'यहाँ जाएँ',
    defaultCounter: 'काउंटर',
    overflowCalling: (shown, total, more) =>
      `${total} सक्रिय कॉल में से ${shown} दिखाए जा रहे हैं — ${more} अन्य अभी छिपे हैं`,
    overflowInService: (shown, total, more) =>
      `सेवा में कुल ${total} में से ${shown} दिखाए जा रहे हैं — ${more} अन्य अभी छिपे हैं`,
    overflowWaiting: (shown, total, more) =>
      `प्रतीक्षा में कुल ${total} में से ${shown} दिखाए जा रहे हैं — ${more} और कतार में हैं`,
    stateConnectingTitle: 'कतार डिस्प्ले से जुड़ रहा है…',
    stateMissingTitle: 'अधिकृत डिस्प्ले लिंक खोलें',
    stateAuthErrorTitle: 'डिस्प्ले लिंक अमान्य या रद्द है',
    stateIneligibleTitle: 'डिस्प्ले अस्थायी रूप से अनुपलब्ध है',
    stateRateLimitedTitle: 'डिस्प्ले रिफ्रेश अस्थायी रूप से रुका है',
    stateDisconnectedTitle: 'कनेक्शन टूटा — पुराना डेटा हटा दिया गया',
    msgMissingCredential:
      'इस समय मेमोरी में कोई सक्रिय डिस्प्ले लिंक लोड नहीं है। सुरक्षा कारणों से डिस्प्ले लिंक ब्राउज़र में सहेजे नहीं जाते, इसलिए पेज रीलोड होने पर अधिकृत लिंक दोबारा खोलना पड़ता है।',
    msgMissingHint:
      'सुरक्षा के लिए डिस्प्ले लिंक केवल मेमोरी में रखा जाता है और ब्राउज़र स्टोरेज में कभी सहेजा नहीं जाता। यदि स्क्रीन रीलोड हुई हो, तो पार्टनर पोर्टल (डिस्प्ले) से जारी लिंक फिर से खोलें।',
    msgInvalidFormat:
      'डिस्प्ले लिंक का प्रारूप अमान्य है। कृपया पार्टनर पोर्टल से बनाया गया सही लिंक खोलें।',
    msgAuthError:
      'यह डिस्प्ले लिंक अमान्य, समाप्त या रद्द हो चुका है। कृपया पार्टनर पोर्टल से नया अधिकृत लिंक खोलें।',
    msgIneligible:
      'कतार डिस्प्ले अस्थायी रूप से रोक दिया गया है क्योंकि यह केंद्र या सेवा अभी सार्वजनिक डिस्प्ले के लिए पात्र नहीं है।',
    msgRateLimited: (s) => `डिस्प्ले रिफ्रेश सीमा पार हो गई है। ${s} सेकंड में पुनः प्रयास होगा।`,
    msgServiceUnavailable: (s) =>
      `डिस्प्ले सेवा अस्थायी रूप से अनुपलब्ध है। ${s} सेकंड में पुनः प्रयास होगा।`,
    msgDisconnectedStale:
      '20 सेकंड से अधिक समय से कतार सर्वर से संपर्क नहीं हो पाया। सही जानकारी के लिए पुरानी कॉल हटा दी गई हैं।',
    msgDisconnectedRetrying: 'कनेक्शन बाधित हुआ — दोबारा जुड़ने का प्रयास जारी है…',
    msgStaleCleared:
      '20 सेकंड से अधिक समय से लाइव डेटा अपडेट नहीं हुआ। पुरानी कतार कॉल हटा दी गई हैं ताकि आगंतुकों को गलत निर्देश न मिलें।',
    msgWaitingSnapshot: 'सर्वर से अगले सत्यापित कतार अपडेट की प्रतीक्षा है।',
    lastUpdate: 'अंतिम अपडेट',
    openCountersSuffix: 'खुले',
    reloadNotice: 'इस स्क्रीन को रीलोड करने पर अधिकृत डिस्प्ले लिंक दोबारा खोलना होगा।',
  },
}
