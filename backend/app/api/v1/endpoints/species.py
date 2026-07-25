from fastapi import APIRouter
from typing import Dict, Any
from app.services.bird_info_service import bird_info_service

router = APIRouter()

@router.get("/info/{scientific_name}")
async def get_species_info(scientific_name: str) -> Dict[str, Any]:
    """
    Get detailed taxonomy and Wikipedia info for a specific bird species.
    """
    return await bird_info_service.get_bird_info(scientific_name)
