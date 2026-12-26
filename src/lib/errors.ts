'use client';
/**
 * Sends errors that happen in people's browsers to the server, so the owner can see them under
 * Settings → System health. At most 10 reports per page load, and each distinct error once.
 * No form contents or personal data are sent: just the message, where it happened and the page address.
 */
const sent = new Set<string>();
let count = 0;

export function reportError(err: unknown, where: string, digest?: string) {
  try {
    if (typeof window === 'undefined' || count >= 10) return;
    const e = err instanceof Error ? err : new Error(typeof err === 'string' ? err : 'Unknown error');
    const key = `${where}:${e.message}`;
    if (sent.has(key)) return;
    sent.add(key);
    count += 1;
    const payload = JSON.stringify({
      message: `${where}: ${e.message}`.slice(0, 500),
      stack: (e.stack ?? '').slice(0, 4000),
      url: location.pathname.slice(0, 300),
      digest: digest ?? null,
    });
    const blob = new Blob([payload], { type: 'application/json' });
    if (!navigator.sendBeacon?.('/api/errors', blob)) void fetch('/api/errors', { method: 'POST', body: payload, headers: { 'Content-Type': 'application/json' }, keepalive: true }).catch(() => {});
  } catch {
    /* reporting must never cause errors itself */
  }
}
