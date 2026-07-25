from fastapi import APIRouter
from app.api.v1.endpoints import health, analyze, species

api_router = APIRouter()
api_router.include_router(health.router, tags=["health"])
api_router.include_router(analyze.router, prefix="/analyze", tags=["analyze"])
api_router.include_router(species.router, prefix="/species", tags=["species"])

