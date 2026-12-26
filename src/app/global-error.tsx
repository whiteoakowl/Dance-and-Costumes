'use client';
import { useEffect } from 'react';
import { reportError } from '@/lib/errors';

/** Last-resort error page if the whole app fails to load. It must bring its own html, body and styles. */
export default function GlobalError({ error, retry }: { error: Error & { digest?: string }; retry: () => void }) {
  useEffect(() => reportError(error, 'app', error.digest), [error]);
  return (
    <html lang="en">
      <body style={{ margin: 0, minHeight: '100vh', display: 'grid', placeItems: 'center', background: '#fbf6f1', color: '#4a4245', fontFamily: 'system-ui, sans-serif', textAlign: 'center', padding: 24 }}>
        <title>Something went wrong · Dance Studio &amp; Costumes</title>
        <div style={{ maxWidth: 380, background: '#fffdfb', border: '1px solid #eee2de', borderRadius: 20, padding: '32px 24px' }}>
          <h1 style={{ fontFamily: 'Georgia, serif', fontWeight: 600, color: '#2f2a2c' }}>Something went wrong</h1>
          <p>The problem has been reported. Your saved data is safe.</p>
          <button onClick={() => retry()} style={{ font: 'inherit', fontWeight: 600, color: '#fff', border: 0, borderRadius: 999, padding: '12px 26px', background: '#a8676d', cursor: 'pointer' }}>
            Try again
          </button>
        </div>
      </body>
    </html>
  );
}
