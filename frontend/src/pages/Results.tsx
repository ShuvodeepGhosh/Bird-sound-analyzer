import React, { useEffect, useMemo, useState } from 'react';
import { Container, Button, Typography, Box, Slider, Menu, MenuItem, ListItemIcon, ListItemText, Paper, CircularProgress } from '@mui/material';
import DownloadIcon from '@mui/icons-material/Download';
import ShareIcon from '@mui/icons-material/Share';
import TableChartIcon from '@mui/icons-material/TableChart';
import DataObjectIcon from '@mui/icons-material/DataObject';
import DescriptionIcon from '@mui/icons-material/Description';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import ResultSummary from '../components/ResultSummary';
import DetectionList from '../components/DetectionList';
import Waveform from '../components/WaveformPlayer/Waveform';
import { useBirdHistory, claimAnalysisKey } from '../hooks/useBirdHistory';
import { useSnackbar } from '../contexts/SnackbarContext';
import { birdApi } from '../services/birdApi';
import { exportAsCsv, exportAsJson, exportAsRavenTable } from '../utils/exportResults';
import type { BirdAnalysisResponse } from '../types';

/** Stable identifier for an analysis result, used to record it into history only once. */
const getAnalysisKey = (r: BirdAnalysisResponse) =>
  r.id
    ? `session:${r.id}`
    : [r.filename, r.analysis_time_ms, r.duration_seconds, r.detections?.length ?? 0].join('|');

const Results: React.FC = () => {
  const location = useLocation();
  const navigate = useNavigate();
  const { sessionId } = useParams<{ sessionId?: string }>();
  const stateResult = location.state?.result as BirdAnalysisResponse | undefined;
  const audioUrl = location.state?.audioUrl as string | undefined;

  const [fetchedResult, setFetchedResult] = useState<BirdAnalysisResponse | null>(null);
  const [loadingSession, setLoadingSession] = useState<boolean>(!stateResult && Boolean(sessionId));
  const [sessionError, setSessionError] = useState<string | null>(null);

  const result = stateResult ?? fetchedResult;

  const { addDetections } = useBirdHistory();
  const { showSnackbar } = useSnackbar();

  const [activeDetectionIndex, setActiveDetectionIndex] = useState<number | null>(null);
  const [playTrigger, setPlayTrigger] = useState<number>(0);
  const [minConfidenceFilter, setMinConfidenceFilter] = useState<number>(0);
  const [exportAnchor, setExportAnchor] = useState<null | HTMLElement>(null);

  useEffect(() => {
    if (stateResult) return;
    if (!sessionId) {
      navigate('/upload');
      return;
    }
    let cancelled = false;
    setLoadingSession(true);
    setSessionError(null);
    birdApi
      .getSession(sessionId)
      .then((data) => {
        if (!cancelled) {
          setFetchedResult(data);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setSessionError('Saved analysis session could not be found.');
        }
      })
      .finally(() => {
        if (!cancelled) {
          setLoadingSession(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [sessionId, stateResult, navigate]);

  const filteredDetections = useMemo(() => {
    if (!result?.detections) return [];
    if (minConfidenceFilter <= 0) return result.detections;
    return result.detections.filter((d) => d.confidence >= minConfidenceFilter);
  }, [result, minConfidenceFilter]);

  const handleDetectionSelect = (index: number | null) => {
    setActiveDetectionIndex(index);
    if (index !== null) {
      setPlayTrigger(prev => prev + 1);
    }
  };

  const handleCopyShareLink = async () => {
    if (!result?.id) return;
    const shareUrl = `${window.location.origin}/results/${result.id}`;
    try {
      await navigator.clipboard.writeText(shareUrl);
      showSnackbar('Shareable results link copied to clipboard!', 'success');
    } catch {
      showSnackbar(shareUrl, 'info');
    }
  };

  useEffect(() => {
    if (result && result.detections && result.detections.length > 0) {
      // Guard against StrictMode double effects, back navigation and revisits.
      if (claimAnalysisKey(getAnalysisKey(result))) {
        addDetections(result.detections, { lat: result.lat, lon: result.lon });
      }
    }
  }, [result, addDetections]);

  if (loadingSession) {
    return (
      <Container maxWidth="md" sx={{ py: 12, textAlign: 'center' }}>
        <CircularProgress color="secondary" />
        <Typography variant="body1" color="text.secondary" sx={{ mt: 2 }}>
          Loading saved analysis...
        </Typography>
      </Container>
    );
  }

  if (sessionError || !result) {
    return (
      <Container maxWidth="md" sx={{ py: 12, textAlign: 'center' }}>
        <Typography variant="h5" gutterBottom>
          {sessionError || 'No analysis data available'}
        </Typography>
        <Button variant="contained" color="secondary" sx={{ mt: 2 }} onClick={() => navigate('/upload')}>
          Analyze an Audio File
        </Button>
      </Container>
    );
  }

  return (
    <Container maxWidth={false} sx={{ py: 6, px: { xs: 2, sm: 4, md: 8 } }}>
      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 4, flexWrap: 'wrap', gap: 2 }}>
        <Button
          onClick={() => navigate('/upload')}
          sx={{ color: 'text.secondary' }}
        >
          &larr; Analyze Another File
        </Button>

        <Box sx={{ display: 'flex', gap: 1.5, flexWrap: 'wrap' }}>
          {result.id && (
            <Button
              variant="outlined"
              color="primary"
              startIcon={<ShareIcon />}
              onClick={handleCopyShareLink}
            >
              Share Link
            </Button>
          )}
          <Button
            variant="outlined"
            color="secondary"
            startIcon={<DownloadIcon />}
            onClick={(e) => setExportAnchor(e.currentTarget)}
            disabled={filteredDetections.length === 0}
          >
            Export ({filteredDetections.length})
          </Button>
        </Box>
        <Menu
          anchorEl={exportAnchor}
          open={Boolean(exportAnchor)}
          onClose={() => setExportAnchor(null)}
        >
          <MenuItem onClick={() => { exportAsCsv(result, filteredDetections); setExportAnchor(null); }}>
            <ListItemIcon><TableChartIcon fontSize="small" /></ListItemIcon>
            <ListItemText primary="Export as CSV" secondary="Spreadsheet-ready table" />
          </MenuItem>
          <MenuItem onClick={() => { exportAsJson(result, filteredDetections); setExportAnchor(null); }}>
            <ListItemIcon><DataObjectIcon fontSize="small" /></ListItemIcon>
            <ListItemText primary="Export as JSON" secondary="Full analysis payload" />
          </MenuItem>
          <MenuItem onClick={() => { exportAsRavenTable(result, filteredDetections); setExportAnchor(null); }}>
            <ListItemIcon><DescriptionIcon fontSize="small" /></ListItemIcon>
            <ListItemText primary="Raven Selection Table (.txt)" secondary="Compatible with Cornell Raven Pro" />
          </MenuItem>
        </Menu>
      </Box>

      <ResultSummary result={{ ...result, detections: filteredDetections }} />

      {result.detections.length > 0 && (
        <Paper
          sx={{
            mt: 3,
            p: 2.5,
            borderRadius: 4,
            bgcolor: 'rgba(0,0,0,0.2)',
            border: '1px solid rgba(255,255,255,0.06)',
            display: 'flex',
            alignItems: 'center',
            gap: 3,
            flexWrap: 'wrap',
          }}
        >
          <Typography variant="body2" color="text.secondary" sx={{ fontWeight: 600, minWidth: 180 }}>
            Confidence Filter: <Box component="span" sx={{ color: 'secondary.main' }}>{Math.round(minConfidenceFilter * 100)}%+</Box>
          </Typography>
          <Slider
            value={minConfidenceFilter}
            onChange={(_, v) => {
              setMinConfidenceFilter(v as number);
              setActiveDetectionIndex(null);
            }}
            min={0}
            max={0.95}
            step={0.05}
            size="small"
            color="secondary"
            sx={{ flex: 1, minWidth: 180, maxWidth: 360 }}
          />
          <Typography variant="caption" color="text.secondary">
            Showing {filteredDetections.length} of {result.detections.length} detections
          </Typography>
        </Paper>
      )}

      {audioUrl ? (
        <Waveform
          audioUrl={audioUrl}
          detections={filteredDetections}
          activeDetectionIndex={activeDetectionIndex}
          onDetectionSelect={handleDetectionSelect}
          playTrigger={playTrigger}
        />
      ) : (
        <Box sx={{ p: 2, bgcolor: 'warning.light', color: 'warning.contrastText', borderRadius: 1, my: 4 }}>
          <Typography variant="body2">Audio playback is unavailable because the audio file was not provided. Please re-upload.</Typography>
        </Box>
      )}

      <DetectionList
        detections={filteredDetections}
        activeDetectionIndex={activeDetectionIndex}
        onDetectionSelect={handleDetectionSelect}
        audioUrl={audioUrl}
      />
    </Container>
  );
};

export default Results;
