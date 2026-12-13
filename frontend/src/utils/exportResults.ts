import type { BirdAnalysisResponse, BirdDetection } from '../types';
import { encodeWav } from './wavEncoder';

function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function baseName(filename: string): string {
  return filename.replace(/\.[^/.]+$/, '').replace(/[^a-zA-Z0-9_-]+/g, '_') || 'analysis';
}

function csvEscape(value: string | number | undefined | null): string {
  const str = value == null ? '' : String(value);
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function exportAsCsv(result: BirdAnalysisResponse, detections: BirdDetection[]): void {
  const headers = [
    'Common Name',
    'Scientific Name',
    'Start Time (s)',
    'End Time (s)',
    'Confidence',
    'Order',
    'Family',
    'IUCN Category',
  ];
  const rows = detections.map((d) =>
    [
      csvEscape(d.common_name),
      csvEscape(d.scientific_name),
      d.start_time.toFixed(2),
      d.end_time.toFixed(2),
      d.confidence.toFixed(4),
      csvEscape(d.order),
      csvEscape(d.family),
      csvEscape(d.iucn_category),
    ].join(',')
  );
  const csv = [headers.join(','), ...rows].join('\r\n');
  triggerDownload(new Blob([csv], { type: 'text/csv;charset=utf-8' }), `${baseName(result.filename)}_detections.csv`);
}

export function exportAsJson(result: BirdAnalysisResponse, detections: BirdDetection[]): void {
  const payload = {
    ...result,
    detections,
  };
  const json = JSON.stringify(payload, null, 2);
  triggerDownload(new Blob([json], { type: 'application/json;charset=utf-8' }), `${baseName(result.filename)}_detections.json`);
}

export function exportAsRavenTable(result: BirdAnalysisResponse, detections: BirdDetection[]): void {
  const headers = [
    'Selection',
    'View',
    'Channel',
    'Begin Time (s)',
    'End Time (s)',
    'Low Freq (Hz)',
    'High Freq (Hz)',
    'Common Name',
    'Scientific Name',
    'Confidence',
  ];
  const rows = detections.map((d, idx) =>
    [
      idx + 1,
      'Spectrogram 1',
      1,
      d.start_time.toFixed(3),
      d.end_time.toFixed(3),
      0,
      15000,
      d.common_name,
      d.scientific_name,
      d.confidence.toFixed(4),
    ].join('\t')
  );
  const tsv = [headers.join('\t'), ...rows].join('\r\n');
  triggerDownload(
    new Blob([tsv], { type: 'text/plain;charset=utf-8' }),
    `${baseName(result.filename)}.BirdNET.selection.table.txt`
  );
}

export async function downloadAudioClip(
  audioUrl: string,
  startTime: number,
  endTime: number,
  speciesName: string
): Promise<void> {
  const response = await fetch(audioUrl);
  if (!response.ok) {
    throw new Error('Could not read audio source for clipping.');
  }
  const arrayBuffer = await response.arrayBuffer();
  const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const ctx = new AudioCtx();
  try {
    const audioBuffer = await ctx.decodeAudioData(arrayBuffer);
    const sampleRate = audioBuffer.sampleRate;
    const pad = 0.25;
    const startSec = Math.max(0, startTime - pad);
    const endSec = Math.min(audioBuffer.duration, endTime + pad);
    const startSample = Math.floor(startSec * sampleRate);
    const endSample = Math.max(startSample + 1, Math.floor(endSec * sampleRate));
    const length = endSample - startSample;

    const mono = new Float32Array(length);
    const numChannels = audioBuffer.numberOfChannels;
    for (let ch = 0; ch < numChannels; ch++) {
      const channelData = audioBuffer.getChannelData(ch);
      for (let i = 0; i < length; i++) {
        mono[i] += channelData[startSample + i] / numChannels;
      }
    }

    const wavBlob = encodeWav(mono, sampleRate);
    const safeSpecies = speciesName.replace(/[^a-zA-Z0-9_-]+/g, '_').toLowerCase();
    const filename = `${safeSpecies}_${startTime.toFixed(1)}s-${endTime.toFixed(1)}s.wav`;
    triggerDownload(wavBlob, filename);
  } finally {
    await ctx.close().catch(() => {});
  }
}
