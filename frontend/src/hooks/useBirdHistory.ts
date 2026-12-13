import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import type { BirdDetection } from '../types';

export interface SightingPoint {
  lat: number;
  lon: number;
  detected_at: string;
}

export interface BirdHistoryEntry {
  scientific_name: string;
  common_name: string;
  first_detected_at: string;
  last_detected_at: string;
  detection_count: number;
  /** Highest confidence ever observed. Missing on entries stored by older versions. */
  max_confidence?: number;
  /** Recorded GPS sightings (capped per species). */
  sightings?: SightingPoint[];
  /** 24-bucket histogram of detections by local hour of day (0..23). */
  detection_hours?: number[];
  image_url?: string;
  description?: string;
  order?: string;
  family?: string;
  gbif_taxon_key?: number;
  iucn_category?: string;
}

/** Shape returned by GET /api/v1/species/info/{name}. Fields may be null. */
export interface SpeciesInfo {
  image_url?: string | null;
  description?: string | null;
  order?: string | null;
  family?: string | null;
  gbif_taxon_key?: number | null;
  iucn_category?: string | null;
}

type HistoryMap = Record<string, BirdHistoryEntry>;

export interface DetectionMeta {
  lat?: number | null;
  lon?: number | null;
}

export interface BirdHistoryContextValue {
  historyList: BirdHistoryEntry[];
  historyMap: HistoryMap;
  addDetections: (detections: BirdDetection[], meta?: DetectionMeta) => void;
  updateSpeciesInfo: (scientificName: string, info: SpeciesInfo) => void;
  clearHistory: () => void;
  isLoaded: boolean;
}

export const HISTORY_KEY = 'chirpcheck_bird_history';

const METADATA_FIELDS = ['image_url', 'description', 'order', 'family', 'gbif_taxon_key', 'iucn_category'] as const;
type MetadataField = (typeof METADATA_FIELDS)[number];
type Metadata = Pick<BirdHistoryEntry, MetadataField>;

const isPresent = (v: unknown) => v !== undefined && v !== null && v !== '';

/**
 * Returns a new object where any missing metadata field of `target` is filled from `source`.
 * Returns the original `target` if nothing changed (keeps referential equality).
 */
export function backfillMetadata<T extends Metadata>(target: T, source: SpeciesInfo | Metadata): T {
  let result: T = target;
  for (const field of METADATA_FIELDS) {
    const value = source[field];
    if (!isPresent(target[field]) && isPresent(value)) {
      if (result === target) result = { ...target };
      (result as Metadata)[field] = value as never;
    }
  }
  return result;
}

/** True if the detection carries no useful species metadata (e.g. backend fast_mode, uncached). */
export const lacksMetadata = (d: Metadata) =>
  !isPresent(d.image_url) && !isPresent(d.order) && !isPresent(d.family);

const loadHistory = (): HistoryMap => {
  try {
    const stored = localStorage.getItem(HISTORY_KEY);
    if (stored) {
      const parsed = JSON.parse(stored);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as HistoryMap;
    }
  } catch (e) {
    console.error('Failed to load history from localStorage', e);
  }
  return {};
};

/**
 * Internal state hook. Used once by HistoryProvider so that all consumers share one state.
 */
export const useBirdHistoryState = (): BirdHistoryContextValue => {
  const [history, setHistory] = useState<HistoryMap>(loadHistory);
  const isLoaded = true;

  // Persist outside of the state updater (updaters must stay pure; StrictMode runs them twice).
  useEffect(() => {
    try {
      const serialized = JSON.stringify(history);
      if (localStorage.getItem(HISTORY_KEY) !== serialized) {
        localStorage.setItem(HISTORY_KEY, serialized);
      }
    } catch (e) {
      console.error('Failed to save history to localStorage', e);
    }
  }, [history]);

  // Sync across browser tabs.
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === HISTORY_KEY || e.key === null) {
        setHistory(loadHistory());
      }
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  const addDetections = useCallback((detections: BirdDetection[], meta?: DetectionMeta) => {
    if (detections.length === 0) return;
    const nowDate = new Date();
    const now = nowDate.toISOString();
    const hour = nowDate.getHours();
    const hasCoords = meta?.lat != null && meta?.lon != null;
    const sighting: SightingPoint | null = hasCoords
      ? { lat: meta!.lat!, lon: meta!.lon!, detected_at: now }
      : null;

    setHistory(prev => {
      const updated: HistoryMap = { ...prev };
      const addedCoordsThisCall = new Set<string>();
      for (const d of detections) {
        const key = d.scientific_name;
        const existing = updated[key];
        const prevHours = existing?.detection_hours?.length === 24
          ? [...existing.detection_hours]
          : new Array<number>(24).fill(0);
        prevHours[hour] = (prevHours[hour] ?? 0) + 1;

        let nextSightings = existing?.sightings ? [...existing.sightings] : undefined;
        if (sighting && !addedCoordsThisCall.has(key)) {
          addedCoordsThisCall.add(key);
          nextSightings = [...(nextSightings ?? []), sighting].slice(-50);
        }

        if (existing) {
          const merged = backfillMetadata(
            {
              ...existing,
              detection_count: existing.detection_count + 1,
              last_detected_at: now,
              max_confidence: Math.max(existing.max_confidence ?? 0, d.confidence ?? 0),
              detection_hours: prevHours,
              ...(nextSightings ? { sightings: nextSightings } : {}),
            },
            d,
          );
          updated[key] = merged;
        } else {
          updated[key] = {
            scientific_name: d.scientific_name,
            common_name: d.common_name,
            first_detected_at: now,
            last_detected_at: now,
            detection_count: 1,
            max_confidence: d.confidence,
            detection_hours: prevHours,
            ...(nextSightings ? { sightings: nextSightings } : {}),
            image_url: d.image_url,
            description: d.description,
            order: d.order,
            family: d.family,
            gbif_taxon_key: d.gbif_taxon_key,
            iucn_category: d.iucn_category,
          };
        }
      }
      return updated;
    });
  }, []);

  const updateSpeciesInfo = useCallback((scientificName: string, info: SpeciesInfo) => {
    setHistory(prev => {
      const existing = prev[scientificName];
      if (!existing) return prev;
      const merged = backfillMetadata(existing, info);
      if (merged === existing) return prev;
      return { ...prev, [scientificName]: merged };
    });
  }, []);

  const clearHistory = useCallback(() => {
    setHistory({});
  }, []);

  // Sorted array (most recently detected first)
  const historyList = useMemo(
    () =>
      Object.values(history).sort(
        (a, b) => new Date(b.last_detected_at).getTime() - new Date(a.last_detected_at).getTime(),
      ),
    [history],
  );

  return useMemo(
    () => ({ historyList, historyMap: history, addDetections, updateSpeciesInfo, clearHistory, isLoaded }),
    [historyList, history, addDetections, updateSpeciesInfo, clearHistory, isLoaded],
  );
};

export const BirdHistoryContext = createContext<BirdHistoryContextValue | null>(null);

/** Shared bird history. Must be used inside <HistoryProvider>. */
export const useBirdHistory = (): BirdHistoryContextValue => {
  const ctx = useContext(BirdHistoryContext);
  if (!ctx) {
    throw new Error('useBirdHistory must be used within a HistoryProvider');
  }
  return ctx;
};

// ---- Analysis de-duplication (so a result is only recorded into history once) ----

const RECORDED_ANALYSES_KEY = 'chirpcheck_recorded_analyses';
const MAX_RECORDED_ANALYSES = 500;

/**
 * Atomically checks whether an analysis key has been recorded and marks it as recorded.
 * Returns true if this call claimed the key (i.e. caller should record it).
 */
export const claimAnalysisKey = (key: string): boolean => {
  let keys: string[] = [];
  try {
    const stored = localStorage.getItem(RECORDED_ANALYSES_KEY);
    if (stored) {
      const parsed = JSON.parse(stored);
      if (Array.isArray(parsed)) keys = parsed.filter((k): k is string => typeof k === 'string');
    }
  } catch {
    keys = [];
  }
  if (keys.includes(key)) return false;
  keys.push(key);
  if (keys.length > MAX_RECORDED_ANALYSES) keys = keys.slice(-MAX_RECORDED_ANALYSES);
  try {
    localStorage.setItem(RECORDED_ANALYSES_KEY, JSON.stringify(keys));
  } catch (e) {
    console.error('Failed to persist recorded analysis keys', e);
  }
  return true;
};
