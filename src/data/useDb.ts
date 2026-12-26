import { useSyncExternalStore } from 'react';
import { getDb, subscribe } from './store';
import type { Database } from './types';

/** React hook: re-renders whenever the database changes. (Kept apart from store.ts so server code can use the store.) */
export function useDb(): Database {
  return useSyncExternalStore(subscribe, getDb, getDb);
}
