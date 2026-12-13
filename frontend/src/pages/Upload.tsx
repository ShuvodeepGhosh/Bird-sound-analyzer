import React, { useState } from 'react';
import { Container } from '@mui/material';
import { useNavigate } from 'react-router-dom';
import { useMutation } from '@tanstack/react-query';
import UploadCard from '../components/UploadCard';
import LoadingOverlay from '../components/LoadingOverlay';
import { birdApi } from '../services/birdApi';
import { useSnackbar } from '../contexts/SnackbarContext';

const Upload: React.FC = () => {
  const [file, setFile] = useState<File | null>(null);
  const [lat, setLat] = useState<number | undefined>();
  const [lon, setLon] = useState<number | undefined>();
  const [denoise, setDenoise] = useState<boolean>(false);
  const [minConfidence, setMinConfidence] = useState<number>(0.5);
  const [sensitivity, setSensitivity] = useState<number>(1.25);
  const [recordingDate, setRecordingDate] = useState<string>('');
  const navigate = useNavigate();
  const { showSnackbar } = useSnackbar();

  const mutation = useMutation({
    mutationFn: birdApi.analyzeAudio,
    onSuccess: (data) => {
      let audioUrl = '';
      if (file) {
        audioUrl = URL.createObjectURL(file);
      }
      const target = data.id ? `/results/${data.id}` : '/results';
      navigate(target, { state: { result: data, audioUrl } });
    },
    onError: (error: any) => {
      const msg = error.response?.data?.message || error.response?.data?.detail || error.message || 'An unexpected error occurred during analysis.';
      showSnackbar(msg, 'error');
    }
  });

  return (
    <Container maxWidth="md" sx={{ py: 8 }}>
      <UploadCard
        selectedFile={file}
        onFileSelect={setFile}
        onClear={() => setFile(null)}
        lat={lat}
        lon={lon}
        onLocationUpdate={(newLat, newLon) => {
          setLat(newLat);
          setLon(newLon);
        }}
        denoise={denoise}
        onDenoiseChange={setDenoise}
        minConfidence={minConfidence}
        onMinConfidenceChange={setMinConfidence}
        sensitivity={sensitivity}
        onSensitivityChange={setSensitivity}
        recordingDate={recordingDate}
        onRecordingDateChange={setRecordingDate}
        onError={(msg) => showSnackbar(msg, 'error')}
        onAnalyze={() => {
          if (file) {
            mutation.mutate({
              file,
              lat,
              lon,
              denoise,
              minConfidence,
              sensitivity,
              date: recordingDate || undefined,
            });
          }
        }}
        disabled={mutation.isPending}
      />

      <LoadingOverlay open={mutation.isPending} />
    </Container>
  );
};

export default Upload;
