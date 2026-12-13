from fastapi import APIRouter, UploadFile, File, Form, Depends, BackgroundTasks
from typing import Optional
from app.schemas.bird import BirdAnalysisResponse
from app.services.birdnet_service import BirdNetService

router = APIRouter()

def get_birdnet_service() -> BirdNetService:
    return BirdNetService()

@router.post("/", response_model=BirdAnalysisResponse)
async def analyze_audio(
    file: UploadFile = File(...),
    lat: Optional[float] = Form(None),
    lon: Optional[float] = Form(None),
    denoise: Optional[bool] = Form(False),
    fast_mode: Optional[bool] = Form(False),
    date: Optional[str] = Form(None),
    min_confidence: Optional[float] = Form(None),
    sensitivity: Optional[float] = Form(None),
    background_tasks: BackgroundTasks = BackgroundTasks(),
    service: BirdNetService = Depends(get_birdnet_service)
):
    """
    Analyze an uploaded audio file using BirdNET.
    """
    return await service.analyze(
        file,
        lat,
        lon,
        denoise,
        fast_mode,
        background_tasks,
        date=date,
        min_confidence=min_confidence,
        sensitivity=sensitivity,
    )

