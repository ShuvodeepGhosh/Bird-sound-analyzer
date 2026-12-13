import asyncio
from datetime import datetime
from fastapi import APIRouter, Query
from typing import Dict, Any, List, Optional
from app.services.bird_info_service import bird_info_service
from app.services.birdnet_service import NOISE_CLASSES, parse_recording_date
from app.core.analyzer import get_analyzer, get_inference_lock

router = APIRouter()

@router.get("/info/{scientific_name}")
async def get_species_info(scientific_name: str) -> Dict[str, Any]:
    """
    Get detailed taxonomy and Wikipedia info for a specific bird species.
    """
    return await bird_info_service.get_bird_info(scientific_name)


@router.get("/calls/{scientific_name}")
async def get_species_calls(
    scientific_name: str,
    limit: int = Query(3, ge=1, le=5),
) -> List[Dict[str, Any]]:
    """
    Get reference bird call recordings for comparing by ear.
    """
    return await bird_info_service.get_reference_calls(scientific_name, limit=limit)


@router.get("/nearby")
async def get_nearby_species(
    lat: float = Query(..., ge=-90.0, le=90.0),
    lon: float = Query(..., ge=-180.0, le=180.0),
    date: Optional[str] = Query(None, description="Optional ISO date (YYYY-MM-DD); defaults to today"),
    threshold: float = Query(0.05, ge=0.01, le=0.95),
    limit: int = Query(80, ge=1, le=250),
) -> Dict[str, Any]:
    """
    Return bird species expected near the given coordinates and date using BirdNET's location model.
    """
    target_date = parse_recording_date(date) or datetime.now()

    def _predict_species() -> List[Dict[str, Any]]:
        analyzer = get_analyzer()
        with get_inference_lock():
            raw = analyzer.species_class.return_list(
                lat=lat,
                lon=lon,
                date=target_date,
                threshold=threshold,
            )
        results: List[Dict[str, Any]] = []
        for item in raw:
            sci = item.get("scientific_name", "")
            common = item.get("common_name", "")
            if common in NOISE_CLASSES or sci in NOISE_CLASSES:
                continue
            results.append({
                "scientific_name": sci,
                "common_name": common,
                "likelihood": float(item.get("threshold", 0.0)),
            })
        return results

    all_species = await asyncio.to_thread(_predict_species)
    return {
        "lat": lat,
        "lon": lon,
        "date": target_date.strftime("%Y-%m-%d"),
        "total": len(all_species),
        "species": all_species[:limit],
    }
