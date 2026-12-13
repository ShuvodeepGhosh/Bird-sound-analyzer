import React, { useMemo } from 'react';
import { Box, Grid, Paper, Typography, LinearProgress, Chip } from '@mui/material';
import { MapContainer, TileLayer, CircleMarker, Popup } from 'react-leaflet';
import type { BirdHistoryEntry } from '../hooks/useBirdHistory';
import type { AnalysisSessionSummary } from '../types';
import { getSpeciesColor } from '../utils/colorMapper';

interface HistoryStatsAndMapProps {
  historyList: BirdHistoryEntry[];
  sessions: AnalysisSessionSummary[];
}

const IUCN_LABELS: Record<string, { label: string; color: string }> = {
  CR: { label: 'Critically Endangered', color: '#ef4444' },
  EN: { label: 'Endangered', color: '#f97316' },
  VU: { label: 'Vulnerable', color: '#eab308' },
  NT: { label: 'Near Threatened', color: '#facc15' },
  LC: { label: 'Least Concern', color: '#4ade80' },
  DD: { label: 'Data Deficient', color: '#94a3b8' },
};

const HistoryStatsAndMap: React.FC<HistoryStatsAndMapProps> = ({ historyList, sessions }) => {
  const totalDetections = useMemo(
    () => historyList.reduce((sum, e) => sum + e.detection_count, 0),
    [historyList]
  );

  const avgMaxConfidence = useMemo(() => {
    const withConf = historyList.filter((e) => e.max_confidence != null);
    if (withConf.length === 0) return null;
    const avg = withConf.reduce((s, e) => s + (e.max_confidence ?? 0), 0) / withConf.length;
    return Math.round(avg * 100);
  }, [historyList]);

  // 24-hour activity histogram
  const hourlyCounts = useMemo(() => {
    const buckets = new Array<number>(24).fill(0);
    for (const entry of historyList) {
      if (entry.detection_hours?.length === 24) {
        for (let h = 0; h < 24; h++) buckets[h] += entry.detection_hours[h];
      } else {
        const h = new Date(entry.last_detected_at).getHours();
        if (h >= 0 && h < 24) buckets[h] += entry.detection_count;
      }
    }
    return buckets;
  }, [historyList]);

  const maxHourly = Math.max(1, ...hourlyCounts);

  // Taxonomy breakdown by Family
  const familyBreakdown = useMemo(() => {
    const counts = new Map<string, number>();
    for (const entry of historyList) {
      const fam = entry.family || 'Unknown Family';
      counts.set(fam, (counts.get(fam) ?? 0) + 1);
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8);
  }, [historyList]);

  // IUCN breakdown
  const iucnBreakdown = useMemo(() => {
    const counts = new Map<string, number>();
    for (const entry of historyList) {
      const code = entry.iucn_category || 'NE';
      counts.set(code, (counts.get(code) ?? 0) + 1);
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1]);
  }, [historyList]);

  // Personal sightings markers (from history entries + geolocated saved sessions)
  const mapPoints = useMemo(() => {
    const pts: {
      id: string;
      lat: number;
      lon: number;
      title: string;
      subtitle: string;
      date: string;
      color: string;
    }[] = [];

    for (const entry of historyList) {
      if (entry.sightings) {
        entry.sightings.forEach((s, idx) => {
          pts.push({
            id: `h-${entry.scientific_name}-${idx}`,
            lat: s.lat,
            lon: s.lon,
            title: entry.common_name,
            subtitle: entry.scientific_name,
            date: new Date(s.detected_at).toLocaleString(),
            color: getSpeciesColor(entry.common_name),
          });
        });
      }
    }

    for (const sess of sessions) {
      if (sess.lat != null && sess.lon != null) {
        pts.push({
          id: `s-${sess.id}`,
          lat: sess.lat,
          lon: sess.lon,
          title: sess.filename,
          subtitle: `${sess.unique_species_count} species (${sess.top_species.join(', ') || 'none'})`,
          date: new Date(sess.created_at).toLocaleString(),
          color: '#2dd4bf',
        });
      }
    }

    return pts;
  }, [historyList, sessions]);

  const mapCenter: [number, number] = mapPoints.length > 0
    ? [mapPoints[0].lat, mapPoints[0].lon]
    : [20, 0];

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
      {/* Top KPI Row */}
      <Grid container spacing={3}>
        <Grid size={{ xs: 12, sm: 6, md: 3 }}>
          <Paper sx={{ p: 3, borderRadius: 4, bgcolor: 'rgba(27, 67, 50, 0.35)', border: '1px solid rgba(255,255,255,0.06)' }}>
            <Typography variant="caption" color="text.secondary" sx={{ textTransform: 'uppercase', letterSpacing: 1 }}>
              Unique Species
            </Typography>
            <Typography variant="h3" sx={{ fontWeight: 700, color: 'secondary.main', mt: 0.5 }}>
              {historyList.length}
            </Typography>
          </Paper>
        </Grid>
        <Grid size={{ xs: 12, sm: 6, md: 3 }}>
          <Paper sx={{ p: 3, borderRadius: 4, bgcolor: 'rgba(27, 67, 50, 0.35)', border: '1px solid rgba(255,255,255,0.06)' }}>
            <Typography variant="caption" color="text.secondary" sx={{ textTransform: 'uppercase', letterSpacing: 1 }}>
              Total Detections
            </Typography>
            <Typography variant="h3" sx={{ fontWeight: 700, color: 'secondary.main', mt: 0.5 }}>
              {totalDetections}
            </Typography>
          </Paper>
        </Grid>
        <Grid size={{ xs: 12, sm: 6, md: 3 }}>
          <Paper sx={{ p: 3, borderRadius: 4, bgcolor: 'rgba(27, 67, 50, 0.35)', border: '1px solid rgba(255,255,255,0.06)' }}>
            <Typography variant="caption" color="text.secondary" sx={{ textTransform: 'uppercase', letterSpacing: 1 }}>
              Avg Peak Confidence
            </Typography>
            <Typography variant="h3" sx={{ fontWeight: 700, color: 'secondary.main', mt: 0.5 }}>
              {avgMaxConfidence != null ? `${avgMaxConfidence}%` : '—'}
            </Typography>
          </Paper>
        </Grid>
        <Grid size={{ xs: 12, sm: 6, md: 3 }}>
          <Paper sx={{ p: 3, borderRadius: 4, bgcolor: 'rgba(27, 67, 50, 0.35)', border: '1px solid rgba(255,255,255,0.06)' }}>
            <Typography variant="caption" color="text.secondary" sx={{ textTransform: 'uppercase', letterSpacing: 1 }}>
              Geolocated Sightings
            </Typography>
            <Typography variant="h3" sx={{ fontWeight: 700, color: 'secondary.main', mt: 0.5 }}>
              {mapPoints.length}
            </Typography>
          </Paper>
        </Grid>
      </Grid>

      {/* Activity by Hour of Day (Dawn Chorus Chart) */}
      <Paper sx={{ p: 3, borderRadius: 4, bgcolor: 'rgba(0,0,0,0.2)', border: '1px solid rgba(255,255,255,0.06)' }}>
        <Typography variant="h6" sx={{ fontWeight: 700, mb: 0.5 }}>
          Activity by Hour of Day
        </Typography>
        <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 3 }}>
          Detections grouped by local hour (00:00 – 23:00)
        </Typography>
        <Box sx={{ display: 'flex', alignItems: 'flex-end', gap: 0.75, height: 150, pt: 2 }}>
          {hourlyCounts.map((count, hour) => {
            const pct = Math.round((count / maxHourly) * 100);
            return (
              <Box
                key={hour}
                sx={{
                  flex: 1,
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  height: '100%',
                  justifyContent: 'flex-end',
                }}
              >
                <Box
                  title={`${hour.toString().padStart(2, '0')}:00 — ${count} detection${count === 1 ? '' : 's'}`}
                  sx={{
                    width: '100%',
                    height: count > 0 ? `${Math.max(8, pct)}%` : '3px',
                    borderRadius: '4px 4px 0 0',
                    background: count > 0
                      ? 'linear-gradient(180deg, #52B788 0%, #2D6A4F 100%)'
                      : 'rgba(255,255,255,0.08)',
                    transition: 'height 0.3s ease',
                  }}
                />
                <Typography variant="caption" color="text.secondary" sx={{ mt: 0.5, fontSize: '0.65rem' }}>
                  {hour % 3 === 0 ? `${hour}h` : ''}
                </Typography>
              </Box>
            );
          })}
        </Box>
      </Paper>

      {/* Taxonomy & IUCN Breakdown */}
      <Grid container spacing={3}>
        <Grid size={{ xs: 12, md: 7 }}>
          <Paper sx={{ p: 3, borderRadius: 4, bgcolor: 'rgba(0,0,0,0.2)', border: '1px solid rgba(255,255,255,0.06)', height: '100%' }}>
            <Typography variant="h6" sx={{ fontWeight: 700, mb: 2 }}>
              Top Taxonomic Families
            </Typography>
            {familyBreakdown.length === 0 ? (
              <Typography variant="body2" color="text.secondary">No species recorded yet.</Typography>
            ) : (
              <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.5 }}>
                {familyBreakdown.map(([family, count]) => (
                  <Box key={family}>
                    <Box sx={{ display: 'flex', justifyContent: 'space-between', mb: 0.5 }}>
                      <Typography variant="body2">{family}</Typography>
                      <Typography variant="body2" color="secondary.main" sx={{ fontWeight: 600 }}>
                        {count} species
                      </Typography>
                    </Box>
                    <LinearProgress
                      variant="determinate"
                      value={(count / Math.max(1, historyList.length)) * 100}
                      sx={{
                        height: 6,
                        borderRadius: 3,
                        bgcolor: 'rgba(255,255,255,0.08)',
                        '& .MuiLinearProgress-bar': { bgcolor: '#52B788', borderRadius: 3 },
                      }}
                    />
                  </Box>
                ))}
              </Box>
            )}
          </Paper>
        </Grid>

        <Grid size={{ xs: 12, md: 5 }}>
          <Paper sx={{ p: 3, borderRadius: 4, bgcolor: 'rgba(0,0,0,0.2)', border: '1px solid rgba(255,255,255,0.06)', height: '100%' }}>
            <Typography variant="h6" sx={{ fontWeight: 700, mb: 2 }}>
              Conservation Status (IUCN)
            </Typography>
            {iucnBreakdown.length === 0 ? (
              <Typography variant="body2" color="text.secondary">No species recorded yet.</Typography>
            ) : (
              <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1.5 }}>
                {iucnBreakdown.map(([code, count]) => {
                  const meta = IUCN_LABELS[code] || { label: code === 'NE' ? 'Not Evaluated' : code, color: '#94a3b8' };
                  return (
                    <Chip
                      key={code}
                      label={`${meta.label}: ${count}`}
                      variant="outlined"
                      sx={{ borderColor: meta.color, color: meta.color, fontWeight: 600 }}
                    />
                  );
                })}
              </Box>
            )}
          </Paper>
        </Grid>
      </Grid>

      {/* Personal Sightings Map */}
      <Paper sx={{ p: 3, borderRadius: 4, bgcolor: 'rgba(0,0,0,0.2)', border: '1px solid rgba(255,255,255,0.06)' }}>
        <Typography variant="h6" sx={{ fontWeight: 700, mb: 0.5 }}>
          Personal Sightings Map
        </Typography>
        <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 2 }}>
          {mapPoints.length > 0
            ? `Showing ${mapPoints.length} geolocated observation${mapPoints.length === 1 ? '' : 's'}.`
            : 'Enable location on Upload or Live Record to plot your personal detections on this map.'}
        </Typography>
        <Box sx={{ height: 380, borderRadius: 3, overflow: 'hidden', border: '1px solid rgba(255,255,255,0.08)' }}>
          <MapContainer center={mapCenter} zoom={mapPoints.length > 0 ? 6 : 2} style={{ height: '100%', width: '100%' }}>
            <TileLayer
              attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
              url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
            />
            {mapPoints.map((pt) => (
              <CircleMarker
                key={pt.id}
                center={[pt.lat, pt.lon]}
                radius={8}
                pathOptions={{ color: pt.color, fillColor: pt.color, fillOpacity: 0.7 }}
              >
                <Popup>
                  <strong>{pt.title}</strong>
                  <br />
                  <em>{pt.subtitle}</em>
                  <br />
                  <small>{pt.date}</small>
                </Popup>
              </CircleMarker>
            ))}
          </MapContainer>
        </Box>
      </Paper>
    </Box>
  );
};

export default HistoryStatsAndMap;
