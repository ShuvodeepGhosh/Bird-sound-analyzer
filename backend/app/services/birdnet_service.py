import time
import uuid
import asyncio
import logging
from datetime import datetime, date as date_type
from typing import Any
from pathlib import Path
from fastapi import UploadFile

from app.core.config import settings
from app.core.exceptions import AppException, InvalidAudioError, BirdNetExecutionError
from app.schemas.bird import BirdDetection, BirdAnalysisResponse

logger = logging.getLogger("birdsense.services.birdnet")

ALLOWED_EXTENSIONS = {".wav", ".mp3", ".flac", ".ogg", ".m4a", ".webm"}

UPLOAD_CHUNK_SIZE = 1024 * 1024  # 1 MB

# Known non-bird noise classes in BirdNET
NOISE_CLASSES = {
    "Human vocal", "Human non-vocal", "Human whistling", "Human footsteps",
    "Engine", "Siren", "Noise", "Silence", "Wind", "Rain", "Water",
    "Dog", "Domestic dog", "Cat", "Domestic cat", "Vehicle", "Motor",
    "Fireworks", "Gunshot", "Thunder", "Environmental", "Background"
}

# Exception class names / modules that indicate the audio itself could not be decoded
_AUDIO_DECODE_ERROR_NAMES = {
    "AudioFormatError", "NoBackendError", "DecodeError", "LibsndfileError",
    "CouldntDecodeError", "UnsupportedError",
}
_AUDIO_DECODE_ERROR_MODULE_PREFIXES = ("audioread", "soundfile", "pydub")


def parse_recording_date(value: Any) -> datetime | None:
    """Parse an optional recording date.

    Accepts None/empty, a ``datetime``/``date`` object, or an ISO 8601 string
    ('YYYY-MM-DD' or a full datetime). Raises InvalidAudioError (400) if invalid.
    """
    if value is None:
        return None
    if isinstance(value, datetime):
        return value
    if isinstance(value, date_type):
        return datetime(value.year, value.month, value.day)
    if isinstance(value, str):
        s = value.strip()
        if not s:
            return None
        if s.endswith("Z") or s.endswith("z"):
            s = s[:-1] + "+00:00"
        try:
            return datetime.fromisoformat(s)
        except ValueError:
            pass
        try:
            d = date_type.fromisoformat(s)
            return datetime(d.year, d.month, d.day)
        except ValueError:
            pass
    raise InvalidAudioError(
        f"Invalid date '{value}'. Expected ISO format 'YYYY-MM-DD' or an ISO 8601 datetime."
    )


def _is_audio_decode_error(exc: BaseException) -> bool:
    for cls in type(exc).__mro__:
        if cls.__name__ in _AUDIO_DECODE_ERROR_NAMES:
            return True
        if (cls.__module__ or "").startswith(_AUDIO_DECODE_ERROR_MODULE_PREFIXES):
            return True
    return False


class BirdNetService:
    def __init__(self):
        self.upload_dir = Path(settings.UPLOAD_DIR)
        self.output_dir = Path(settings.OUTPUT_DIR)

        self.upload_dir.mkdir(parents=True, exist_ok=True)
        self.output_dir.mkdir(parents=True, exist_ok=True)

    def validate_file(self, filename: str, file_size: int | None) -> None:
        if not filename:
            raise InvalidAudioError("No filename provided")

        if file_size is not None:
            size_mb = file_size / (1024 * 1024)
            if size_mb > settings.MAX_UPLOAD_SIZE_MB:
                raise InvalidAudioError(f"File too large. Maximum size is {settings.MAX_UPLOAD_SIZE_MB}MB.")

        ext = Path(filename).suffix.lower()
        if ext not in ALLOWED_EXTENSIONS:
            raise InvalidAudioError(f"Unsupported audio format. Allowed: {', '.join(sorted(ALLOWED_EXTENSIONS))}")

    async def save_upload_file(self, upload_file: UploadFile, dest_path: Path) -> None:
        """Stream the upload to disk without blocking the event loop, enforcing MAX_UPLOAD_SIZE_MB."""
        max_bytes = settings.MAX_UPLOAD_SIZE_MB * 1024 * 1024
        written = 0
        try:
            buffer = await asyncio.to_thread(dest_path.open, "wb")
            try:
                while True:
                    chunk = await upload_file.read(UPLOAD_CHUNK_SIZE)
                    if not chunk:
                        break
                    written += len(chunk)
                    if written > max_bytes:
                        raise InvalidAudioError(
                            f"File too large. Maximum size is {settings.MAX_UPLOAD_SIZE_MB}MB."
                        )
                    await asyncio.to_thread(buffer.write, chunk)
            finally:
                await asyncio.to_thread(buffer.close)
        except AppException:
            dest_path.unlink(missing_ok=True)
            raise
        except Exception as e:
            dest_path.unlink(missing_ok=True)
            logger.error(f"Failed to save upload file: {str(e)}")
            raise InvalidAudioError("Could not save the uploaded file")

        if written == 0:
            dest_path.unlink(missing_ok=True)
            raise InvalidAudioError("Uploaded file is empty")

    def _denoise(self, src_path: Path, dest_path: Path) -> None:
        import librosa
        import soundfile as sf
        import noisereduce as nr

        y, sr = librosa.load(str(src_path), sr=None)
        reduced_noise = nr.reduce_noise(y=y, sr=sr, stationary=True)
        sf.write(str(dest_path), reduced_noise, sr)

    async def analyze(
        self,
        file: UploadFile,
        lat: float | None = None,
        lon: float | None = None,
        denoise: bool = False,
        fast_mode: bool = False,
        background_tasks: Any = None,
        date: str | datetime | date_type | None = None,
        min_confidence: float | None = None,
        sensitivity: float | None = None,
    ) -> BirdAnalysisResponse:
        from birdnetlib import Recording
        from app.core.analyzer import get_analyzer, get_inference_lock

        use_min_conf = settings.MIN_CONFIDENCE if min_confidence is None else min_confidence
        use_sensitivity = settings.SENSITIVITY if sensitivity is None else sensitivity

        if not (0.01 <= use_min_conf <= 0.99):
            raise InvalidAudioError("min_confidence must be between 0.01 and 0.99.")
        if not (0.5 <= use_sensitivity <= 1.5):
            raise InvalidAudioError("sensitivity must be between 0.5 and 1.5.")

        logger.info(
            f"Upload started: {file.filename}, denoise: {denoise}, fast_mode: {fast_mode}, "
            f"date: {date}, min_conf: {use_min_conf}, sensitivity: {use_sensitivity}"
        )
        self.validate_file(file.filename, file.size)
        recording_date = parse_recording_date(date) or datetime.now()

        file_id = str(uuid.uuid4())
        ext = Path(file.filename).suffix

        temp_paths: list[Path] = []
        upload_path = self.upload_dir / f"{file_id}{ext}"
        temp_paths.append(upload_path)
        audio_path = upload_path

        try:
            await self.save_upload_file(file, upload_path)
            logger.info(f"Upload completed: {upload_path.name}")

            if denoise:
                logger.info("Running AI audio denoising...")
                # Always write denoised audio to a separate .wav file (best compatibility)
                denoised_path = self.upload_dir / f"{file_id}_denoised.wav"
                temp_paths.append(denoised_path)
                try:
                    await asyncio.to_thread(self._denoise, upload_path, denoised_path)
                    audio_path = denoised_path
                    logger.info("Denoising complete")
                except Exception as e:
                    logger.error(f"Denoising failed, falling back to original: {e}")

            analyzer = get_analyzer()

            def run_inference():
                # Use provided coordinates, otherwise fallback to defaults
                use_lat = lat if lat is not None else settings.DEFAULT_LATITUDE
                use_lon = lon if lon is not None else settings.DEFAULT_LONGITUDE
                # Only pass lat/lon if they are not the default -1.0 (which means unknown);
                # birdnetlib filters species by location+season, so -1.0/-1.0 would filter out almost everything
                kwargs = {
                    "min_conf": use_min_conf,
                    "sensitivity": use_sensitivity
                }
                if use_lat != -1.0 and use_lon != -1.0:
                    kwargs["lat"] = use_lat
                    kwargs["lon"] = use_lon
                    kwargs["date"] = recording_date

                recording = Recording(analyzer, str(audio_path), **kwargs)
                with get_inference_lock():
                    recording.analyze()

                filtered_detections = [
                    d for d in recording.detections
                    if d['confidence'] >= use_min_conf
                    and d['common_name'] not in NOISE_CLASSES
                    and d['scientific_name'] not in NOISE_CLASSES
                ]
                return filtered_detections, recording.duration

            # Run the blocking analysis in a thread; time inference only
            start_time = time.perf_counter()
            raw_detections, audio_duration = await asyncio.to_thread(run_inference)
            analysis_time_ms = int((time.perf_counter() - start_time) * 1000)

            # Fetch extra info for each unique bird
            from app.services.bird_info_service import bird_info_service

            unique_species = list(set(det['scientific_name'] for det in raw_detections))
            info_results: dict[str, dict] = {}

            if unique_species:
                if fast_mode:
                    for species in unique_species:
                        cached = bird_info_service.get_cached(species)
                        if cached is not None:
                            info_results[species] = cached
                        else:
                            info_results[species] = {}
                            if background_tasks:
                                background_tasks.add_task(bird_info_service.get_bird_info, species)
                else:
                    results = await asyncio.gather(
                        *(bird_info_service.get_bird_info(s) for s in unique_species),
                        return_exceptions=True,
                    )
                    for species, result in zip(unique_species, results):
                        if isinstance(result, BaseException):
                            logger.error(f"Metadata lookup failed for {species}: {result!r}")
                            result = {}
                        info_results[species] = result

            detections = []
            for det in raw_detections:
                species = det['scientific_name']
                extra_info = info_results.get(species, {})

                detections.append(BirdDetection(
                    common_name=det['common_name'],
                    scientific_name=species,
                    confidence=det['confidence'],
                    start_time=det['start_time'],
                    end_time=det['end_time'],
                    image_url=extra_info.get("image_url"),
                    description=extra_info.get("description"),
                    order=extra_info.get("order"),
                    family=extra_info.get("family"),
                    gbif_taxon_key=extra_info.get("gbif_taxon_key"),
                    iucn_category=extra_info.get("iucn_category")
                ))

            logger.info(f"Inference duration: {analysis_time_ms} ms, Number of detections: {len(detections)}")

            session_id: str | None = None
            created_at: str | None = None
            if not fast_mode:
                try:
                    from app.services.session_store import session_store
                    session_id, created_at = await asyncio.to_thread(
                        session_store.save_session,
                        filename=file.filename,
                        duration_seconds=audio_duration,
                        analysis_time_ms=analysis_time_ms,
                        detections=[d.model_dump() for d in detections],
                        lat=lat,
                        lon=lon,
                    )
                except Exception as e:
                    logger.warning(f"Failed to persist analysis session: {e}")

            return BirdAnalysisResponse(
                id=session_id,
                filename=file.filename,
                duration_seconds=audio_duration,
                analysis_time_ms=analysis_time_ms,
                detections=detections,
                created_at=created_at,
                lat=lat,
                lon=lon,
            )

        except AppException:
            raise
        except Exception as e:
            if _is_audio_decode_error(e):
                logger.warning(f"Could not decode audio {file.filename}: {e!r}")
                raise InvalidAudioError("Could not decode the audio file. It may be corrupt or in an unsupported encoding.")
            logger.error(f"Error during analysis: {repr(e)}")
            raise BirdNetExecutionError(f"Unexpected error during analysis: {repr(e)}")

        finally:
            for p in temp_paths:
                try:
                    p.unlink(missing_ok=True)
                except Exception as e:
                    logger.warning(f"Failed to delete temp file {p}: {e}")
            logger.info("Cleanup completed")
