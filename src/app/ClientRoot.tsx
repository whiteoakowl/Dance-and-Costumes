'use client';
import { Suspense, useEffect, useState, type ReactNode } from 'react';
import { usePathname } from 'next/navigation';
import { FeedbackProvider } from '@/components/feedback';
import { EditorProvider } from '@/components/editors';
import { SetupScreen, SignInScreen, WelcomeScreen } from '@/components/auth';
import { processScheduled, releasePendingNotifications, runReminders } from '@/data/commsActions';
import { collectGarbage } from '@/lib/images';
import { collectFileGarbage } from '@/lib/files';
import { getDb, loadServerDb } from '@/data/store';
import { initCloud, useCloud } from '@/data/cloud';
import { initPwa } from '@/lib/pwa';
import { reportError } from '@/lib/errors';
import type { Database } from '@/data/types';

// Background jobs (they run while the app is open).
function backgroundJobs(reminders: boolean) {
  try {
    processScheduled();
    releasePendingNotifications();
    if (reminders) runReminders();
  } catch {
    /* never block the app on housekeeping */
  }
}

let started = false;
function startOnce(runJobs: boolean) {
  if (started) return;
  started = true;
  if (runJobs) {
    setTimeout(() => backgroundJobs(true), 1500);
    setInterval(() => backgroundJobs(false), 60_000);
    setInterval(() => backgroundJobs(true), 15 * 60_000);
  }
  // Tidy up stored photo files that no longer belong to any record.
  setTimeout(() => collectGarbage(new Set((getDb().photos ?? []).map((p) => p.id))), 3000);
  setTimeout(() => collectFileGarbage(new Set((getDb().media ?? []).map((m) => m.id))), 4000);
  // Installable app: service worker, install button, offline notice.
  initPwa();
}

const PUBLIC_PATHS = [/^\/site(\/|$)/, /^\/register$/];
const OFFICE_ROLES = new Set(['owner', 'office_admin', 'office_assistant']);

/**
 * Decides what to show:
 * - Browser-only mode: the app, with data on this device (as before).
 * - Online mode, signed in: the app, with this person's data from the server.
 * - Online mode, not signed in: the public website / registration form, the invite-link page,
 *   first-time setup, or the sign-in screen. Nothing private is loaded.
 */
export function ClientRoot({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  const [publicReady, setPublicReady] = useState(false);
  const cloud = useCloud();
  const pathname = usePathname() ?? '/';
  const isPublic = PUBLIC_PATHS.some((r) => r.test(pathname));

  useEffect(() => {
    // Old bookmarks from before the switch to Next.js look like /#/costumes: open that page.
    if (window.location.hash.startsWith('#/')) window.location.replace(window.location.hash.slice(1));
    const onError = (e: ErrorEvent) => reportError(e.error ?? e.message, 'window.onerror');
    const onRejection = (e: PromiseRejectionEvent) => reportError(e.reason, 'unhandledrejection');
    window.addEventListener('error', onError);
    window.addEventListener('unhandledrejection', onRejection);
    initCloud()
      .then((s) => startOnce(s.mode === 'local' || (!!s.account && OFFICE_ROLES.has(s.account.role))))
      .catch(() => startOnce(false))
      .finally(() => setReady(true));
    return () => {
      window.removeEventListener('error', onError);
      window.removeEventListener('unhandledrejection', onRejection);
    };
  }, []);

  // Visitors who aren't signed in only ever get the public website's data.
  const anonymousCloud = ready && cloud.mode === 'cloud' && !cloud.account;
  useEffect(() => {
    if (!anonymousCloud || !isPublic || publicReady) return;
    fetch('/api/public/site', { cache: 'no-store' })
      .then((r) => r.json() as Promise<{ db?: Database }>)
      .then((b) => b.db && loadServerDb(b.db))
      .catch(() => {})
      .finally(() => setPublicReady(true));
  }, [anonymousCloud, isPublic, publicReady]);

  if (!ready) return <div className="app-loading" aria-label="Loading" />;

  let content: ReactNode = children;
  if (pathname === '/welcome') content = <WelcomeScreen />;
  else if (anonymousCloud) {
    if (isPublic) content = publicReady ? children : <div className="app-loading" aria-label="Loading" />;
    else if (!cloud.setUp) content = <SetupScreen />;
    else content = <SignInScreen />;
  }

  return (
    <Suspense fallback={<div className="app-loading" aria-label="Loading" />}>
      <FeedbackProvider>
        <EditorProvider>{content}</EditorProvider>
      </FeedbackProvider>
    </Suspense>
  );
}
