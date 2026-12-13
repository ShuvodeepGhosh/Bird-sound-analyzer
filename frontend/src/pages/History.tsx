import React, { useEffect, useState } from 'react';
import { Container, Typography, Box, Grid, Button, Tabs, Tab, Paper, Chip, IconButton, CircularProgress } from '@mui/material';
import DeleteIcon from '@mui/icons-material/Delete';
import OpenInNewIcon from '@mui/icons-material/OpenInNew';
import { useNavigate } from 'react-router-dom';
import { useBirdHistory } from '../hooks/useBirdHistory';
import DetectionCard from '../components/DetectionCard';
import HistoryStatsAndMap from '../components/HistoryStatsAndMap';
import { birdApi } from '../services/birdApi';
import { formatOccurrenceTime } from '../utils/timeFormatter';
import type { AnalysisSessionSummary, BirdDetection } from '../types';

const History: React.FC = () => {
  const { historyList, clearHistory, isLoaded } = useBirdHistory();
  const navigate = useNavigate();
  const [tab, setTab] = useState<number>(0);
  const [sessions, setSessions] = useState<AnalysisSessionSummary[]>([]);
  const [sessionsLoading, setSessionsLoading] = useState<boolean>(true);

  useEffect(() => {
    let cancelled = false;
    birdApi
      .listSessions(50)
      .then((data) => {
        if (!cancelled) setSessions(data);
      })
      .catch(() => {
        if (!cancelled) setSessions([]);
      })
      .finally(() => {
        if (!cancelled) setSessionsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const handleDeleteSession = async (id: string) => {
    try {
      await birdApi.deleteSession(id);
      setSessions((prev) => prev.filter((s) => s.id !== id));
    } catch (e) {
      console.error('Failed to delete session:', e);
    }
  };

  if (!isLoaded) return null;

  return (
    <Container maxWidth={false} sx={{ py: 6, px: { xs: 2, sm: 4, md: 8 } }}>
      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 3, flexWrap: 'wrap', gap: 2 }}>
        <Box>
          <Typography variant="h4" sx={{ fontWeight: 'bold', fontSize: '30px' }}>
            My Discoveries
          </Typography>
          <Typography variant="body1" color="text.secondary">
            You have discovered {historyList.length} unique bird species across {sessions.length} saved analysis session{sessions.length === 1 ? '' : 's'}.
          </Typography>
        </Box>

        {historyList.length > 0 && tab === 0 && (
          <Button
            variant="outlined"
            color="error"
            startIcon={<DeleteIcon />}
            onClick={() => {
              if (window.confirm("Are you sure you want to clear your entire discovery history? This cannot be undone.")) {
                clearHistory();
              }
            }}
          >
            Clear History
          </Button>
        )}
      </Box>

      <Tabs
        value={tab}
        onChange={(_, v) => setTab(v)}
        textColor="secondary"
        indicatorColor="secondary"
        sx={{ mb: 4, borderBottom: 1, borderColor: 'divider' }}
      >
        <Tab label={`Life List (${historyList.length})`} />
        <Tab label="Stats & Sightings Map" />
        <Tab label={`Past Analyses (${sessions.length})`} />
      </Tabs>

      {tab === 0 && (
        historyList.length === 0 ? (
          <Box sx={{ textAlign: 'center', py: 10, bgcolor: 'background.paper', borderRadius: 4, border: '1px dashed rgba(255,255,255,0.1)' }}>
            <Typography variant="h1" sx={{ mb: 2 }}>📖</Typography>
            <Typography variant="h5" gutterBottom>Your journal is empty</Typography>
            <Typography color="text.secondary" sx={{ mb: 3 }}>
              Upload an audio file or start a live recording to discover your first bird species!
            </Typography>
          </Box>
        ) : (
          <Grid container spacing={3}>
            {historyList.map(entry => {
              const detectionAsCard: BirdDetection = {
                scientific_name: entry.scientific_name,
                common_name: entry.common_name,
                confidence: entry.max_confidence ?? 0,
                start_time: 0,
                end_time: 0,
                image_url: entry.image_url,
                description: entry.description,
                order: entry.order,
                family: entry.family,
                gbif_taxon_key: entry.gbif_taxon_key,
                iucn_category: entry.iucn_category
              };

              return (
                <Grid size={{ xs: 12, sm: 6, md: 4, lg: 3, xl: 2 }} key={entry.scientific_name}>
                  <Box sx={{ height: '100%' }}>
                    <DetectionCard
                      detectionGroup={[{ det: detectionAsCard, originalIndex: 0 }]}
                      hideOccurrences={true}
                      compact={true}
                    />
                    <Box sx={{ mt: 1, px: 1, display: 'flex', justifyContent: 'space-between' }}>
                      <Typography variant="caption" color="text.secondary">
                        Detected {entry.detection_count} time{entry.detection_count !== 1 ? 's' : ''}
                      </Typography>
                      <Typography variant="caption" color="text.secondary">
                        Last: {new Date(entry.last_detected_at).toLocaleDateString()}
                      </Typography>
                    </Box>
                    {entry.max_confidence == null && (
                      <Typography variant="caption" color="text.disabled" sx={{ px: 1, display: 'block' }}>
                        Confidence not recorded for older entries
                      </Typography>
                    )}
                  </Box>
                </Grid>
              );
            })}
          </Grid>
        )
      )}

      {tab === 1 && (
        <HistoryStatsAndMap historyList={historyList} sessions={sessions} />
      )}

      {tab === 2 && (
        sessionsLoading ? (
          <Box sx={{ textAlign: 'center', py: 8 }}>
            <CircularProgress color="secondary" />
          </Box>
        ) : sessions.length === 0 ? (
          <Box sx={{ textAlign: 'center', py: 10, bgcolor: 'background.paper', borderRadius: 4, border: '1px dashed rgba(255,255,255,0.1)' }}>
            <Typography variant="h6" gutterBottom>No saved analysis sessions yet</Typography>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 3 }}>
              Upload and analyze an audio file to automatically save a shareable session here.
            </Typography>
            <Button variant="contained" color="secondary" onClick={() => navigate('/upload')}>
              Upload Audio
            </Button>
          </Box>
        ) : (
          <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
            {sessions.map((sess) => (
              <Paper
                key={sess.id}
                sx={{
                  p: 2.5,
                  borderRadius: 3,
                  bgcolor: 'rgba(0,0,0,0.2)',
                  border: '1px solid rgba(255,255,255,0.06)',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  flexWrap: 'wrap',
                  gap: 2,
                }}
              >
                <Box>
                  <Typography variant="subtitle1" sx={{ fontWeight: 700 }}>
                    {sess.filename}
                  </Typography>
                  <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 1 }}>
                    {new Date(sess.created_at).toLocaleString()} · Duration {formatOccurrenceTime(sess.duration_seconds)} · {sess.unique_species_count} species · {sess.total_detections} detections
                  </Typography>
                  <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap' }}>
                    {sess.top_species.map((sp) => (
                      <Chip key={sp} label={sp} size="small" variant="outlined" color="secondary" />
                    ))}
                  </Box>
                </Box>
                <Box sx={{ display: 'flex', gap: 1, alignItems: 'center' }}>
                  <Button
                    variant="outlined"
                    color="secondary"
                    size="small"
                    startIcon={<OpenInNewIcon />}
                    onClick={() => navigate(`/results/${sess.id}`)}
                  >
                    Open Results
                  </Button>
                  <IconButton
                    color="error"
                    size="small"
                    aria-label="Delete session"
                    onClick={() => handleDeleteSession(sess.id)}
                  >
                    <DeleteIcon fontSize="small" />
                  </IconButton>
                </Box>
              </Paper>
            ))}
          </Box>
        )
      )}
    </Container>
  );
};

export default History;
