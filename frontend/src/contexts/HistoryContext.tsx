import React from 'react';
import type { ReactNode } from 'react';
import { BirdHistoryContext, useBirdHistoryState } from '../hooks/useBirdHistory';

/** Provides one shared bird-history state to the whole app (synced across tabs via the storage event). */
export const HistoryProvider: React.FC<{ children: ReactNode }> = ({ children }) => {
  const value = useBirdHistoryState();
  return <BirdHistoryContext.Provider value={value}>{children}</BirdHistoryContext.Provider>;
};
