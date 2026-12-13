import asyncio
import io
from datetime import date, datetime, timezone
from pathlib import Path
from unittest.mock import AsyncMock, MagicMock, patch

import httpx
import pytest
from fastapi import BackgroundTasks, UploadFile

import app.core.analyzer
from app.core.config import settings
from app.core.exceptions import BirdNetExecutionError, InvalidAudioError
from app.schemas.bird import BirdAnalysisResponse
from app.services.bird_info_service import BirdInfoService, bird_info_service
from app.services.birdnet_service import BirdNetService, parse_recording_date


@pytest.fixture
def service(tmp_path):
    svc = BirdNetService()
    svc.upload_dir = tmp_path / "uploads"
    svc.output_dir = tmp_path / "output"
    svc.upload_dir.mkdir(parents=True, exist_ok=True)
    svc.output_dir.mkdir(parents=True, exist_ok=True)
    return svc


def _make_upload(filename: str = "test.wav", content: bytes = b"fake audio data", set_size: bool = True) -> UploadFile:
    upload_file = UploadFile(filename=filename, file=io.BytesIO(content))
    if set_size:
        upload_file.size = len(content)
    return upload_file


def test_validate_file_invalid_extension(service):
    with pytest.raises(InvalidAudioError) as exc:
        service.validate_file("test.txt", 1000)
    assert "Unsupported audio format" in str(exc.value)


def test_validate_file_size_limit(service):
    with pytest.raises(InvalidAudioError) as exc:
        service.validate_file("test.wav", 150 * 1024 * 1024)  # 150MB > 100MB
    assert "File too large" in str(exc.value)


@pytest.mark.asyncio
async def test_analyze_fast_mode(service):
    bird_info_service.cache.clear()
    upload_file = _make_upload("test.wav")

    mock_recording = MagicMock()
    mock_recording.detections = [{
        "common_name": "Robin",
        "scientific_name": "Erithacus rubecula",
        "confidence": 0.95,
        "start_time": 0.0,
        "end_time": 3.0,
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
        assert list(service.upload_dir.iterdir()) == []


@pytest.mark.asyncio
async def test_analyze_denoise_non_wav_cleans_up_all_temp_files(service):
    upload_file = _make_upload("recording.mp3")

    mock_recording = MagicMock()
    mock_recording.detections = []
    mock_recording.duration = 2.5

    created_paths: list[Path] = []

    def fake_denoise(src_path: Path, dest_path: Path) -> None:
        assert src_path.suffix == ".mp3"
        assert dest_path.suffix == ".wav"
        dest_path.write_bytes(b"denoised wav bytes")
        created_paths.extend([src_path, dest_path])

    with patch("app.core.analyzer.get_analyzer"), \
         patch("birdnetlib.Recording", return_value=mock_recording) as mock_rec_cls, \
         patch.object(service, "_denoise", side_effect=fake_denoise):
        resp = await service.analyze(upload_file, denoise=True)

        assert isinstance(resp, BirdAnalysisResponse)
        # Recording should receive the denoised .wav file
        assert mock_rec_cls.call_args[0][1].endswith("_denoised.wav")

    # Both original .mp3 and denoised .wav must be cleaned up
    assert len(created_paths) == 2
    for p in created_paths:
        assert not p.exists()
    assert list(service.upload_dir.iterdir()) == []


@pytest.mark.asyncio
async def test_analyze_denoise_partial_failure_cleans_up_all_temp_files(service):
    upload_file = _make_upload("recording.mp3")

    mock_recording = MagicMock()
    mock_recording.detections = []
    mock_recording.duration = 2.5

    def failing_denoise(src_path: Path, dest_path: Path) -> None:
        dest_path.write_bytes(b"partial corrupt denoised file")
        raise RuntimeError("denoise crashed midway")

    with patch("app.core.analyzer.get_analyzer"), \
         patch("birdnetlib.Recording", return_value=mock_recording) as mock_rec_cls, \
         patch.object(service, "_denoise", side_effect=failing_denoise):
        resp = await service.analyze(upload_file, denoise=True)

        assert isinstance(resp, BirdAnalysisResponse)
        # Fell back to original .mp3 file
        assert mock_rec_cls.call_args[0][1].endswith(".mp3")

    # Both original .mp3 and partial denoised .wav must be cleaned up
    assert list(service.upload_dir.iterdir()) == []


@pytest.mark.asyncio
async def test_analyze_exception_after_denoise_cleans_up_all_temp_files(service):
    upload_file = _make_upload("recording.ogg")

    mock_recording = MagicMock()
    mock_recording.analyze.side_effect = RuntimeError("inference boom")

    def fake_denoise(src_path: Path, dest_path: Path) -> None:
        dest_path.write_bytes(b"denoised wav bytes")

    with patch("app.core.analyzer.get_analyzer"), \
         patch("birdnetlib.Recording", return_value=mock_recording), \
         patch.object(service, "_denoise", side_effect=fake_denoise):
        with pytest.raises(BirdNetExecutionError):
            await service.analyze(upload_file, denoise=True)

    assert list(service.upload_dir.iterdir()) == []


def test_parse_recording_date_valid():
    assert parse_recording_date(None) is None
    assert parse_recording_date("") is None
    assert parse_recording_date("   ") is None
    assert parse_recording_date("2024-05-15") == datetime(2024, 5, 15, 0, 0)
    assert parse_recording_date("2024-05-15T08:30:00Z") == datetime(2024, 5, 15, 8, 30, tzinfo=timezone.utc)
    assert parse_recording_date(date(2024, 5, 15)) == datetime(2024, 5, 15, 0, 0)
    dt = datetime(2024, 5, 15, 12, 0)
    assert parse_recording_date(dt) == dt


@pytest.mark.parametrize("bad_date", ["not-a-date", "2024-02-30", "15-05-2024", 12345])
def test_parse_recording_date_invalid(bad_date):
    with pytest.raises(InvalidAudioError) as exc:
        parse_recording_date(bad_date)
    assert exc.value.status_code == 400


@pytest.mark.asyncio
async def test_analyze_passes_parsed_date_to_birdnet(service):
    upload_file = _make_upload("test.wav")

    mock_recording = MagicMock()
    mock_recording.detections = []
    mock_recording.duration = 1.0

    with patch("app.core.analyzer.get_analyzer"), \
         patch("birdnetlib.Recording", return_value=mock_recording) as mock_rec_cls:
        await service.analyze(upload_file, lat=51.5, lon=-0.1, date="2024-05-15")

        kwargs = mock_rec_cls.call_args.kwargs
        assert kwargs["lat"] == 51.5
        assert kwargs["lon"] == -0.1
        assert kwargs["date"] == datetime(2024, 5, 15, 0, 0)


@pytest.mark.asyncio
async def test_analyze_invalid_date_raises_400(service):
    upload_file = _make_upload("test.wav")

    with patch("app.core.analyzer.get_analyzer"), \
         patch("birdnetlib.Recording"):
        with pytest.raises(InvalidAudioError) as exc:
            await service.analyze(upload_file, lat=51.5, lon=-0.1, date="2024-99-99")
        assert exc.value.status_code == 400


@pytest.mark.asyncio
async def test_save_upload_file_enforces_size_limit_while_streaming(service, monkeypatch):
    monkeypatch.setattr(settings, "MAX_UPLOAD_SIZE_MB", 1)
    big_content = b"x" * (1024 * 1024 + 10)
    # Simulate missing Content-Length / file.size so streaming limit catches it
    upload_file = _make_upload("big.wav", content=big_content, set_size=False)
    dest = service.upload_dir / "big.wav"

    with pytest.raises(InvalidAudioError) as exc:
        await service.save_upload_file(upload_file, dest)
    assert exc.value.status_code == 400
    assert "File too large" in exc.value.detail
    assert not dest.exists()


@pytest.mark.asyncio
async def test_analyze_maps_audio_decode_error_to_400(service):
    upload_file = _make_upload("corrupt.wav")

    class DecodeError(Exception):
        pass

    mock_recording = MagicMock()
    mock_recording.analyze.side_effect = DecodeError("corrupt stream")

    with patch("app.core.analyzer.get_analyzer"), \
         patch("birdnetlib.Recording", return_value=mock_recording):
        with pytest.raises(InvalidAudioError) as exc:
            await service.analyze(upload_file)
        assert exc.value.status_code == 400

    assert list(service.upload_dir.iterdir()) == []


@pytest.mark.asyncio
async def test_bird_info_failed_lookup_not_cached():
    info_svc = BirdInfoService(max_cache_size=10)
    mock_client = MagicMock(spec=httpx.AsyncClient)
    mock_client.is_closed = False
    mock_client.get = AsyncMock(side_effect=httpx.TimeoutException("timed out"))
    info_svc._client = mock_client

    result = await info_svc.get_bird_info("Turdus merula")
    assert "iucn_category" in result
    assert result["iucn_category"] is None
    assert info_svc.get_cached("Turdus merula") is None
    assert "Turdus merula" not in info_svc.cache

    # Next call should retry and cache on success
    gbif_ok = MagicMock(status_code=200)
    gbif_ok.json.return_value = {
        "matchType": "EXACT",
        "usageKey": 2490719,
        "order": "Passeriformes",
        "family": "Turdidae",
    }
    wiki_cat_ok = MagicMock(status_code=200)
    wiki_cat_ok.json.return_value = {
        "query": {"pages": {"1": {"categories": [{"title": "Category:IUCN Red List least concern species"}]}}}
    }
    wiki_sum_ok = MagicMock(status_code=200)
    wiki_sum_ok.json.return_value = {
        "thumbnail": {"source": "https://example.org/blackbird.jpg"},
        "extract": "The common blackbird is a species of true thrush.",
    }
    mock_client.get = AsyncMock(side_effect=[gbif_ok, wiki_cat_ok, wiki_sum_ok])

    retried = await info_svc.get_bird_info("Turdus merula")
    assert retried["order"] == "Passeriformes"
    assert retried["iucn_category"] == "LC"
    assert info_svc.get_cached("Turdus merula") == retried


@pytest.mark.asyncio
async def test_bird_info_dedupes_concurrent_lookups():
    info_svc = BirdInfoService(max_cache_size=10)
    call_count = 0

    async def fake_get(url, **kwargs):
        nonlocal call_count
        call_count += 1
        await asyncio.sleep(0.02)
        resp = MagicMock(status_code=200)
        if "gbif.org" in url:
            resp.json.return_value = {"matchType": "EXACT", "usageKey": 123, "order": "Passeriformes", "family": "Paridae"}
        elif "w/api.php" in url:
            resp.json.return_value = {"query": {"pages": {}}}
        else:
            resp.json.return_value = {"extract": "Great tit"}
        return resp

    mock_client = MagicMock(spec=httpx.AsyncClient)
    mock_client.is_closed = False
    mock_client.get = fake_get
    info_svc._client = mock_client

    r1, r2 = await asyncio.gather(
        info_svc.get_bird_info("Parus major"),
        info_svc.get_bird_info("Parus major"),
    )
    assert r1 == r2
    # 3 HTTP calls total (GBIF + wiki categories + wiki summary), NOT 6
    assert call_count == 3


def test_bird_info_lru_cache_bounded():
    info_svc = BirdInfoService(max_cache_size=2)
    info_svc.cache["Species A"] = {"order": "A"}
    info_svc.cache["Species B"] = {"order": "B"}
    # Access A so B becomes least-recently-used
    _ = info_svc.cache["Species A"]
    info_svc.cache["Species C"] = {"order": "C"}

    assert len(info_svc.cache) == 2
    assert "Species A" in info_svc.cache
    assert "Species C" in info_svc.cache
    assert "Species B" not in info_svc.cache


@pytest.mark.asyncio
async def test_analyze_invalid_min_confidence_and_sensitivity(service):
    upload_file = UploadFile(filename="test.wav", file=io.BytesIO(b"data"))
    upload_file.size = 4
    with pytest.raises(InvalidAudioError):
        await service.analyze(upload_file, min_confidence=1.5)
    with pytest.raises(InvalidAudioError):
        await service.analyze(upload_file, sensitivity=2.5)


def test_session_store_crud(tmp_path):
    from app.services.session_store import SessionStore

    store = SessionStore(db_path=str(tmp_path / "test_sessions.db"))
    sid, created_at = store.save_session(
        filename="dawn.wav",
        duration_seconds=12.5,
        analysis_time_ms=420,
        detections=[
            {
                "common_name": "Eurasian Blackbird",
                "scientific_name": "Turdus merula",
                "confidence": 0.95,
                "start_time": 0.0,
                "end_time": 3.0,
            }
        ],
        lat=51.5,
        lon=-0.12,
    )
    assert sid
    assert created_at

    loaded = store.get_session(sid)
    assert loaded is not None
    assert loaded["filename"] == "dawn.wav"
    assert len(loaded["detections"]) == 1
    assert loaded["lat"] == 51.5

    listed = store.list_sessions()
    assert len(listed) == 1
    assert listed[0]["id"] == sid
    assert listed[0]["top_species"] == ["Eurasian Blackbird"]

    assert store.delete_session(sid) is True
    assert store.get_session(sid) is None


@pytest.mark.asyncio
async def test_get_reference_calls_gbif_fallback():
    from app.services.bird_info_service import BirdInfoService

    svc = BirdInfoService()

    mock_resp = MagicMock()
    mock_resp.status_code = 200
    mock_resp.json.return_value = {
        "results": [
            {
                "key": 12345,
                "country": "United Kingdom",
                "locality": "London",
                "recordedBy": "Jane Doe",
                "media": [
                    {
                        "type": "Sound",
                        "format": "audio/mpeg",
                        "identifier": "https://xeno-canto.org/sounds/uploaded/test.mp3",
                        "title": "Song",
                    }
                ],
            }
        ]
    }

    mock_client = MagicMock()
    mock_client.is_closed = False

    async def fake_get(*args, **kwargs):
        return mock_resp

    mock_client.get = fake_get
    svc._client = mock_client

    calls = await svc.get_reference_calls("Turdus merula", limit=3)
    assert len(calls) == 1
    assert calls[0]["audio_url"] == "https://xeno-canto.org/sounds/uploaded/test.mp3"
    assert calls[0]["recordist"] == "Jane Doe"
    assert "Xeno-canto" in calls[0]["source"]
