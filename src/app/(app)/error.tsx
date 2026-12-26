'use client';
import { useEffect } from 'react';
import { AlertTriangle } from 'lucide-react';
import { reportError } from '@/lib/errors';

/** Shown inside the app when a screen crashes. The error is reported; the rest of the app keeps working. */
export default function ScreenError({ error, retry }: { error: Error & { digest?: string }; retry: () => void }) {
  useEffect(() => reportError(error, 'screen', error.digest), [error]);
  return (
    <div className="empty">
      <AlertTriangle size={28} />
      <h3>Something went wrong on this screen</h3>
      <p>It has been reported. Your saved data is safe.</p>
      <div className="row-gap">
        <button className="btn btn-primary" onClick={() => retry()}>
          Try again
        </button>
        <a className="btn btn-ghost" href="/">
          Go to my dashboard
        </a>
      </div>
    </div>
  );
}
