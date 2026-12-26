import { useSyncExternalStore } from 'react';

/**
 * Installable app (PWA) support: registers the service worker and keeps the
 * browser's "install" prompt so an "Install app" button can show it later.
 */

interface InstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

let deferred: InstallPromptEvent | null = null;
let installed = false;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

export function isStandalone() {
  if (typeof window === 'undefined') return false;
  return window.matchMedia?.('(display-mode: standalone)').matches || (navigator as unknown as { standalone?: boolean }).standalone === true;
}

export function isIOS() {
  if (typeof navigator === 'undefined') return false;
  return /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}

export function setupPwa() {
  if (typeof window === 'undefined') return;
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferred = e as InstallPromptEvent;
    emit();
  });
  window.addEventListener('appinstalled', () => {
    installed = true;
    deferred = null;
    emit();
  });
  // Only in the built site: the dev server serves changing files that shouldn't be cached.
  if (import.meta.env.PROD && 'serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('./sw.js').catch(() => {
        /* the app works fine without it */
      });
    });
  }
}

export async function promptInstall(): Promise<boolean> {
  if (!deferred) return false;
  const e = deferred;
  deferred = null;
  emit();
  await e.prompt();
  const { outcome } = await e.userChoice;
  if (outcome === 'accepted') installed = true;
  emit();
  return outcome === 'accepted';
}

const OFFER_KEY = 'studio-manager/install-offer';

/** Called on log in: queue the one-time install offer if this device hasn't had it yet. */
export function queueInstallOffer() {
  try {
    if (!localStorage.getItem(OFFER_KEY)) localStorage.setItem(OFFER_KEY, 'pending');
  } catch {
    /* ignore */
  }
}

/** True once, after the first log in on this device; later calls return false. */
export function consumeInstallOffer() {
  try {
    if (localStorage.getItem(OFFER_KEY) !== 'pending') return false;
    localStorage.setItem(OFFER_KEY, 'shown');
    return true;
  } catch {
    return false;
  }
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => listeners.delete(l);
}

const snapshot = () => `${deferred ? 1 : 0}${installed || isStandalone() ? 1 : 0}`;

/** canPrompt: the browser offers one-click install. installed: already running as the app. */
export function useInstall() {
  const s = useSyncExternalStore(subscribe, snapshot, snapshot);
  return { canPrompt: s[0] === '1', installed: s[1] === '1', ios: isIOS() };
}
