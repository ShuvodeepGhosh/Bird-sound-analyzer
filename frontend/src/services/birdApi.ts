import { api } from './api';
import type { BirdAnalysisResponse } from '../types';

export const birdApi = {
  analyzeAudio: async (data: {
    file: File;
    lat?: number;
    lon?: number;
    denoise?: boolean;
    fastMode?: boolean;
    date?: string;
    minConfidence?: number;
    sensitivity?: number;
  }): Promise<BirdAnalysisResponse> => {
    const formData = new FormData();
    formData.append('file', data.file);
    if (data.lat !== undefined) formData.append('lat', data.lat.toString());
    if (data.lon !== undefined) formData.append('lon', data.lon.toString());
    if (data.denoise) formData.append('denoise', 'true');
    if (data.fastMode) formData.append('fast_mode', 'true');
    if (data.date) formData.append('date', data.date);
    if (data.minConfidence !== undefined) formData.append('min_confidence', data.minConfidence.toString());
    if (data.sensitivity !== undefined) formData.append('sensitivity', data.sensitivity.toString());

    const response = await api.post<BirdAnalysisResponse>('/analyze/', formData);

    return response.data;
  },

  getSpeciesInfo: async (scientificName: string) => {
    const response = await api.get(`/species/info/${encodeURIComponent(scientificName)}`);
    return response.data;
  },

  getReferenceCalls: async (scientificName: string, limit = 3) => {
    const response = await api.get(`/species/calls/${encodeURIComponent(scientificName)}`, {
      params: { limit },
    });
    return response.data as import('../types').ReferenceCall[];
  },

  listSessions: async (limit = 50) => {
    const response = await api.get('/sessions/', { params: { limit } });
    return response.data as import('../types').AnalysisSessionSummary[];
  },

  getSession: async (sessionId: string) => {
    const response = await api.get<BirdAnalysisResponse>(`/sessions/${encodeURIComponent(sessionId)}`);
    return response.data;
  },

  deleteSession: async (sessionId: string) => {
    const response = await api.delete(`/sessions/${encodeURIComponent(sessionId)}`);
    return response.data;
  },

  getNearbySpecies: async (params: {
    lat: number;
    lon: number;
    date?: string;
    threshold?: number;
    limit?: number;
  }) => {
    const response = await api.get<import('../types').NearbySpeciesResponse>('/species/nearby', {
      params,
    });
    return response.data;
  },
};
