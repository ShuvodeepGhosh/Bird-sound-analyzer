export interface BirdDetection {
  common_name: string;
  scientific_name: string;
  confidence: number;
  start_time: number;
  end_time: number;
  image_url?: string;
  description?: string;
  order?: string;
  family?: string;
  gbif_taxon_key?: number;
  iucn_category?: string;
}

export interface BirdAnalysisResponse {
  id?: string;
  filename: string;
  duration_seconds: number;
  analysis_time_ms: number;
  detections: BirdDetection[];
  created_at?: string;
  lat?: number | null;
  lon?: number | null;
}

export interface ReferenceCall {
  audio_url: string;
  recordist: string;
  location: string;
  country: string;
  call_type: string;
  source: string;
  source_url: string;
}

export interface AnalysisSessionSummary {
  id: string;
  filename: string;
  duration_seconds: number;
  analysis_time_ms: number;
  unique_species_count: number;
  total_detections: number;
  lat?: number | null;
  lon?: number | null;
  created_at: string;
  top_species: string[];
}

export interface NearbySpeciesItem {
  scientific_name: string;
  common_name: string;
  likelihood: number;
}

export interface NearbySpeciesResponse {
  lat: number;
  lon: number;
  date: string;
  total: number;
  species: NearbySpeciesItem[];
}
