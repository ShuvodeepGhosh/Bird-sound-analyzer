import React, { useEffect, useMemo, useState } from 'react';
import {
  Container,
  Typography,
  Box,
  Button,
  Paper,
  Grid,
  Chip,
  TextField,
  LinearProgress,
  CircularProgress,
  Dialog,
  DialogTitle,
  DialogContent,
  IconButton,
  Link,
} from '@mui/material';
import MyLocationIcon from '@mui/icons-material/MyLocation';
import CheckCircleIcon from '@mui/icons-material/CheckCircle';
import GraphicEqIcon from '@mui/icons-material/GraphicEq';
import CloseIcon from '@mui/icons-material/Close';
import { birdApi } from '../services/birdApi';
import { useBirdHistory } from '../hooks/useBirdHistory';
import { useSnackbar } from '../contexts/SnackbarContext';
import type { NearbySpeciesItem, NearbySpeciesResponse, ReferenceCall } from '../types';

const PRESET_LOCATIONS = [
  { label: 'London', lat: 51.5074, lon: -0.1278 },
  { label: 'New York', lat: 40.7128, lon: -74.006 },
  { label: 'Bengaluru', lat: 12.9716, lon: 77.5946 },
  { label: 'Sydney', lat: -33.8688, lon: 151.2093 },
];

const Nearby: React.FC = () => {
  const { historyMap } = useBirdHistory();
  const { showSnackbar } = useSnackbar();

  const [latInput, setLatInput] = useState<string>('');
  const [lonInput, setLonInput] = useState<string>('');
  const [dateInput, setDateInput] = useState<string>(() => new Date().toISOString().slice(0, 10));
  const [search, setSearch] = useState<string>('');
  const [filter, setFilter] = useState<'all' | 'discovered' | 'missing'>('all');

  const [loading, setLoading] = useState<boolean>(false);
  const [data, setData] = useState<NearbySpeciesResponse | null>(null);

  // Reference call preview modal
  const [selectedSpecies, setSelectedSpecies] = useState<NearbySpeciesItem | null>(null);
  const [callsLoading, setCallsLoading] = useState<boolean>(false);
  const [calls, setCalls] = useState<ReferenceCall[]>([]);

  const fetchNearby = async (lat: number, lon: number, date?: string) => {
    setLoading(true);
    try {
      const res = await birdApi.getNearbySpecies({
        lat,
        lon,
        date: date || undefined,
        threshold: 0.05,
        limit: 100,
      });
      setData(res);
    } catch (err: any) {
      const msg = err.response?.data?.message || err.message || 'Failed to load nearby species.';
      showSnackbar(msg, 'error');
    } finally {
      setLoading(false);
    }
  };

  const handleUseMyLocation = () => {
    if (!('geolocation' in navigator)) {
      showSnackbar('Geolocation is not supported in this browser.', 'warning');
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const lat = Number(pos.coords.latitude.toFixed(4));
        const lon = Number(pos.coords.longitude.toFixed(4));
        setLatInput(String(lat));
        setLonInput(String(lon));
        fetchNearby(lat, lon, dateInput);
      },
      (err) => {
        showSnackbar(`Could not get location: ${err.message}`, 'warning');
      }
    );
  };

  useEffect(() => {
    if ('geolocation' in navigator) {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          const lat = Number(pos.coords.latitude.toFixed(4));
          const lon = Number(pos.coords.longitude.toFixed(4));
          setLatInput(String(lat));
          setLonInput(String(lon));
          fetchNearby(lat, lon, dateInput);
        },
        () => {
          // User can click a preset or enter coordinates manually
        }
      );
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleManualSearch = () => {
    const lat = parseFloat(latInput);
    const lon = parseFloat(lonInput);
    if (Number.isNaN(lat) || Number.isNaN(lon) || lat < -90 || lat > 90 || lon < -180 || lon > 180) {
      showSnackbar('Please enter valid latitude (-90..90) and longitude (-180..180).', 'warning');
      return;
    }
    fetchNearby(lat, lon, dateInput);
  };

  const handleOpenCalls = async (item: NearbySpeciesItem) => {
    setSelectedSpecies(item);
    setCalls([]);
    setCallsLoading(true);
    try {
      const res = await birdApi.getReferenceCalls(item.scientific_name, 3);
      setCalls(res);
    } catch {
      setCalls([]);
      showSnackbar('Could not load reference calls.', 'error');
    } finally {
      setCallsLoading(false);
    }
  };

  const discoveredCount = useMemo(() => {
    if (!data) return 0;
    return data.species.filter((s) => Boolean(historyMap[s.scientific_name])).length;
  }, [data, historyMap]);

  const filteredSpecies = useMemo(() => {
    if (!data) return [];
    const q = search.trim().toLowerCase();
    return data.species.filter((s) => {
      const isDiscovered = Boolean(historyMap[s.scientific_name]);
      if (filter === 'discovered' && !isDiscovered) return false;
      if (filter === 'missing' && isDiscovered) return false;
      if (q && !s.common_name.toLowerCase().includes(q) && !s.scientific_name.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [data, historyMap, filter, search]);

  return (
    <Container maxWidth={false} sx={{ py: 6, px: { xs: 2, sm: 4, md: 8 } }}>
      <Box sx={{ mb: 4 }}>
        <Typography variant="h4" sx={{ fontWeight: 'bold', fontSize: '30px' }}>
          Likely Birds Near Me
        </Typography>
        <Typography variant="body1" color="text.secondary">
          Species predicted by BirdNET for your coordinates and season, compared against your Life List.
        </Typography>
      </Box>

      {/* Controls */}
      <Paper sx={{ p: 3, mb: 4, borderRadius: 4, bgcolor: 'rgba(0,0,0,0.2)', border: '1px solid rgba(255,255,255,0.06)' }}>
        <Box sx={{ display: 'flex', gap: 2, flexWrap: 'wrap', alignItems: 'center', mb: 2 }}>
          <Button
            variant="contained"
            color="secondary"
            startIcon={<MyLocationIcon />}
            onClick={handleUseMyLocation}
            disabled={loading}
          >
            Use My Location
          </Button>
          <TextField
            label="Latitude"
            size="small"
            value={latInput}
            onChange={(e) => setLatInput(e.target.value)}
            sx={{ width: 130 }}
          />
          <TextField
            label="Longitude"
            size="small"
            value={lonInput}
            onChange={(e) => setLonInput(e.target.value)}
            sx={{ width: 130 }}
          />
          <TextField
            label="Date"
            type="date"
            size="small"
            value={dateInput}
            onChange={(e) => setDateInput(e.target.value)}
            slotProps={{ inputLabel: { shrink: true } }}
          />
          <Button variant="outlined" color="secondary" onClick={handleManualSearch} disabled={loading}>
            Predict Species
          </Button>
        </Box>

        <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap', alignItems: 'center' }}>
          <Typography variant="caption" color="text.secondary" sx={{ mr: 1 }}>
            Quick presets:
          </Typography>
          {PRESET_LOCATIONS.map((loc) => (
            <Chip
              key={loc.label}
              label={loc.label}
              size="small"
              variant="outlined"
              onClick={() => {
                setLatInput(String(loc.lat));
                setLonInput(String(loc.lon));
                fetchNearby(loc.lat, loc.lon, dateInput);
              }}
              sx={{ cursor: 'pointer' }}
            />
          ))}
        </Box>
      </Paper>

      {loading && (
        <Box sx={{ textAlign: 'center', py: 8 }}>
          <CircularProgress color="secondary" />
          <Typography variant="body2" color="text.secondary" sx={{ mt: 2 }}>
            Running BirdNET regional species model...
          </Typography>
        </Box>
      )}

      {!loading && data && (
        <>
          {/* Progress banner */}
          <Paper sx={{ p: 3, mb: 3, borderRadius: 4, bgcolor: 'rgba(27, 67, 50, 0.35)', border: '1px solid rgba(255,255,255,0.06)' }}>
            <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 1, flexWrap: 'wrap', gap: 1 }}>
              <Typography variant="subtitle1" sx={{ fontWeight: 700 }}>
                Regional Progress: {discoveredCount} of {data.species.length} likely species discovered
              </Typography>
              <Typography variant="caption" color="text.secondary">
                {data.lat.toFixed(3)}, {data.lon.toFixed(3)} · {data.date} ({data.total} total predicted)
              </Typography>
            </Box>
            <LinearProgress
              variant="determinate"
              value={data.species.length > 0 ? (discoveredCount / data.species.length) * 100 : 0}
              sx={{
                height: 8,
                borderRadius: 4,
                bgcolor: 'rgba(255,255,255,0.1)',
                '& .MuiLinearProgress-bar': { bgcolor: '#52B788', borderRadius: 4 },
              }}
            />
          </Paper>

          {/* Search & Filter Row */}
          <Box sx={{ display: 'flex', gap: 2, mb: 3, flexWrap: 'wrap', alignItems: 'center' }}>
            <TextField
              placeholder="Search species..."
              size="small"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              sx={{ minWidth: 240 }}
            />
            <Chip
              label={`All (${data.species.length})`}
              color={filter === 'all' ? 'secondary' : 'default'}
              onClick={() => setFilter('all')}
            />
            <Chip
              label={`Discovered (${discoveredCount})`}
              color={filter === 'discovered' ? 'secondary' : 'default'}
              onClick={() => setFilter('discovered')}
            />
            <Chip
              label={`Not Yet Found (${data.species.length - discoveredCount})`}
              color={filter === 'missing' ? 'secondary' : 'default'}
              onClick={() => setFilter('missing')}
            />
          </Box>

          {/* Species Grid */}
          <Grid container spacing={2.5}>
            {filteredSpecies.map((item) => {
              const historyEntry = historyMap[item.scientific_name];
              const isDiscovered = Boolean(historyEntry);
              const pct = Math.round(item.likelihood * 100);
              return (
                <Grid size={{ xs: 12, sm: 6, md: 4, lg: 3 }} key={item.scientific_name}>
                  <Paper
                    sx={{
                      p: 2.5,
                      height: '100%',
                      borderRadius: 3,
                      bgcolor: isDiscovered ? 'rgba(45, 106, 79, 0.25)' : 'rgba(0,0,0,0.2)',
                      border: `1px solid ${isDiscovered ? 'rgba(82, 183, 136, 0.45)' : 'rgba(255,255,255,0.06)'}`,
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 1.5,
                    }}
                  >
                    <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 1 }}>
                      <Box>
                        <Typography variant="subtitle1" sx={{ fontWeight: 700, lineHeight: 1.2 }}>
                          {item.common_name}
                        </Typography>
                        <Typography variant="caption" color="text.secondary" sx={{ fontStyle: 'italic' }}>
                          {item.scientific_name}
                        </Typography>
                      </Box>
                      {isDiscovered && (
                        <Chip
                          icon={<CheckCircleIcon />}
                          label="Found"
                          size="small"
                          color="success"
                          variant="outlined"
                        />
                      )}
                    </Box>

                    <Box sx={{ mt: 'auto' }}>
                      <Box sx={{ display: 'flex', justifyContent: 'space-between', mb: 0.5 }}>
                        <Typography variant="caption" color="text.secondary">Seasonal Likelihood</Typography>
                        <Typography variant="caption" color="secondary.main" sx={{ fontWeight: 700 }}>{pct}%</Typography>
                      </Box>
                      <LinearProgress
                        variant="determinate"
                        value={pct}
                        sx={{
                          height: 6,
                          borderRadius: 3,
                          bgcolor: 'rgba(255,255,255,0.08)',
                          '& .MuiLinearProgress-bar': { bgcolor: isDiscovered ? '#4ade80' : '#2dd4bf', borderRadius: 3 },
                        }}
                      />
                    </Box>

                    <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <Typography variant="caption" color="text.secondary">
                        {historyEntry ? `Heard ${historyEntry.detection_count}×` : 'Not yet recorded'}
                      </Typography>
                      <Button
                        size="small"
                        color="secondary"
                        startIcon={<GraphicEqIcon />}
                        onClick={() => handleOpenCalls(item)}
                      >
                        Calls
                      </Button>
                    </Box>
                  </Paper>
                </Grid>
              );
            })}
          </Grid>
        </>
      )}

      {/* Reference Calls Modal */}
      <Dialog open={Boolean(selectedSpecies)} onClose={() => setSelectedSpecies(null)} maxWidth="sm" fullWidth>
        <DialogTitle sx={{ m: 0, p: 2, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <Box>
            <Typography variant="h6" sx={{ fontWeight: 700 }}>
              Reference Calls: {selectedSpecies?.common_name}
            </Typography>
            <Typography variant="caption" color="text.secondary" sx={{ fontStyle: 'italic' }}>
              {selectedSpecies?.scientific_name}
            </Typography>
          </Box>
          <IconButton onClick={() => setSelectedSpecies(null)}>
            <CloseIcon />
          </IconButton>
        </DialogTitle>
        <DialogContent dividers>
          {callsLoading ? (
            <Box sx={{ display: 'flex', justifyContent: 'center', alignItems: 'center', py: 4, gap: 2 }}>
              <CircularProgress size={24} color="secondary" />
              <Typography variant="body2" color="text.secondary">Fetching reference calls...</Typography>
            </Box>
          ) : calls.length === 0 ? (
            <Typography variant="body2" color="text.secondary" sx={{ py: 3, textAlign: 'center' }}>
              No reference recordings found for this species.
            </Typography>
          ) : (
            <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
              {calls.map((c, idx) => (
                <Box key={c.audio_url} sx={{ p: 2, borderRadius: 3, bgcolor: 'rgba(0,0,0,0.2)', border: '1px solid rgba(255,255,255,0.08)' }}>
                  <Box sx={{ display: 'flex', justifyContent: 'space-between', mb: 1 }}>
                    <Typography variant="subtitle2" sx={{ fontWeight: 600 }}>
                      Recording #{idx + 1} · {c.call_type}
                    </Typography>
                    <Chip label={c.source} size="small" variant="outlined" color="secondary" />
                  </Box>
                  <audio controls preload="none" src={c.audio_url} style={{ width: '100%', height: 36 }} />
                  <Box sx={{ display: 'flex', justifyContent: 'space-between', mt: 1 }}>
                    <Typography variant="caption" color="text.secondary">
                      By {c.recordist}{c.country ? ` · ${c.country}` : ''}
                    </Typography>
                    {c.source_url && (
                      <Link href={c.source_url} target="_blank" rel="noopener noreferrer" variant="caption" color="secondary">
                        Source &rarr;
                      </Link>
                    )}
                  </Box>
                </Box>
              ))}
            </Box>
          )}
        </DialogContent>
      </Dialog>
    </Container>
  );
};

export default Nearby;
