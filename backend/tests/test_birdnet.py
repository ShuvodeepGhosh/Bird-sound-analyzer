import pytest
import asyncio
from unittest.mock import patch, MagicMock
from pathlib import Path
from fastapi import UploadFile, BackgroundTasks
import io

import app.core.analyzer
from app.services.birdnet_service import BirdNetService
from app.core.exceptions import InvalidAudioError, BirdNetExecutionError
from app.schemas.bird import BirdAnalysisResponse

@pytest.fixture
def service():
    return BirdNetService()

def test_validate_file_invalid_extension(service):
    with pytest.raises(InvalidAudioError) as exc:
        service.validate_file("test.txt", 1000)
    assert "Unsupported audio format" in str(exc.value)

def test_validate_file_size_limit(service):
    with pytest.raises(InvalidAudioError) as exc:
        service.validate_file("test.wav", 150 * 1024 * 1024) # 150MB > 100MB
    assert "File too large" in str(exc.value)

@pytest.mark.asyncio
async def test_analyze_fast_mode(service, tmp_path):
    service.upload_dir = tmp_path / "uploads"
    service.output_dir = tmp_path / "output"
    service.upload_dir.mkdir()
    service.output_dir.mkdir()

    file_content = b"fake audio data"
    upload_file = UploadFile(filename="test.wav", file=io.BytesIO(file_content))
    upload_file.size = len(file_content)

    mock_recording = MagicMock()
    mock_recording.detections = [{
        'common_name': 'Robin',
        'scientific_name': 'Erithacus rubecula',
        'confidence': 0.95,
        'start_time': 0.0,
        'end_time': 3.0
    }]
    mock_recording.duration = 3.0

    mock_bg = MagicMock(spec=BackgroundTasks)

    with patch("app.core.analyzer.get_analyzer"), \
         patch("birdnetlib.Recording", return_value=mock_recording):
        resp = await service.analyze(upload_file, fast_mode=True, background_tasks=mock_bg)

        assert isinstance(resp, BirdAnalysisResponse)
        assert len(resp.detections) == 1
        assert resp.detections[0].scientific_name == "Erithacus rubecula"
        # Verify background task was scheduled for uncached species
        mock_bg.add_task.assert_called_once()

        # Verify temp audio cleanup
        upload_files = list(service.upload_dir.iterdir())
        assert len(upload_files) == 0

