import { api } from './api';
import type { BirdAnalysisResponse } from '../types';

export const birdApi = {
  analyzeAudio: async (data: { file: File, lat?: number, lon?: number, denoise?: boolean, fastMode?: boolean }): Promise<BirdAnalysisResponse> => {
    const formData = new FormData();
    formData.append('file', data.file);
    if (data.lat !== undefined) formData.append('lat', data.lat.toString());
    if (data.lon !== undefined) formData.append('lon', data.lon.toString());
    if (data.denoise) formData.append('denoise', 'true');
    if (data.fastMode) formData.append('fast_mode', 'true');

    const response = await api.post<BirdAnalysisResponse>('/analyze/', formData);

    return response.data;
  },

  getSpeciesInfo: async (scientificName: string) => {
    const response = await api.get(`/species/info/${encodeURIComponent(scientificName)}`);
    return response.data;
  }
};
