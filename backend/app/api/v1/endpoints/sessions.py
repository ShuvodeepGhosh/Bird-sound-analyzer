from typing import List
from fastapi import APIRouter, HTTPException, Query
from app.schemas.bird import AnalysisSessionSummary, BirdAnalysisResponse
from app.services.session_store import session_store

router = APIRouter()


@router.get("/", response_model=List[AnalysisSessionSummary])
async def list_sessions(limit: int = Query(50, ge=1, le=200)):
    """List saved analysis sessions (newest first)."""
    return session_store.list_sessions(limit=limit)


@router.get("/{session_id}", response_model=BirdAnalysisResponse)
async def get_session(session_id: str):
    """Retrieve a saved analysis session by its ID."""
    session = session_store.get_session(session_id)
    if session is None:
        raise HTTPException(status_code=404, detail="Analysis session not found")
    return session


@router.delete("/{session_id}")
async def delete_session(session_id: str):
    """Delete a saved analysis session."""
    deleted = session_store.delete_session(session_id)
    if not deleted:
        raise HTTPException(status_code=404, detail="Analysis session not found")
    return {"deleted": True, "id": session_id}
