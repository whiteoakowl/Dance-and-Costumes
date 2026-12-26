import { useSyncExternalStore } from 'react';
import { useDb } from '../data/useDb';
import { buildViewer, getViewerId, resolveViewer, subscribeViewer, type Viewer } from './session';

/** React hook: the account whose portal is shown, with its permissions. */
export function useViewer(): Viewer {
  const db = useDb();
  const id = useSyncExternalStore(subscribeViewer, getViewerId, getViewerId);
  return buildViewer(db, resolveViewer(db, id));
}
