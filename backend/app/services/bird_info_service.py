import asyncio
import logging
import time
from collections import OrderedDict
from typing import Any, Dict, Optional, Tuple

import httpx

logger = logging.getLogger("birdsense.services.bird_info")

USER_AGENT = "BirdSoundAnalyzer/1.0 (https://github.com/example/bird-sound-analyzer)"


class _LRUCache:
    """Small bounded LRU cache with optional per-entry TTL.

    Supports the subset of the dict API used elsewhere (``in``, ``[]``, ``get``,
    ``len``, ``clear``) so callers can treat it like a mapping. Expired entries
    behave as if they were absent.
    """

    def __init__(self, max_size: int = 1000):
        self.max_size = max_size
        # key -> (value, expires_at or None)
        self._data: "OrderedDict[str, Tuple[Dict[str, Any], Optional[float]]]" = OrderedDict()

    def _get_entry(self, key: str):
        entry = self._data.get(key)
        if entry is None:
            return None
        value, expires_at = entry
        if expires_at is not None and time.monotonic() >= expires_at:
            del self._data[key]
            return None
        self._data.move_to_end(key)
        return entry

    def __contains__(self, key: object) -> bool:
        return isinstance(key, str) and self._get_entry(key) is not None

    def __getitem__(self, key: str) -> Dict[str, Any]:
        entry = self._get_entry(key)
        if entry is None:
            raise KeyError(key)
        return entry[0]

    def get(self, key: str, default: Any = None) -> Any:
        entry = self._get_entry(key)
        return entry[0] if entry is not None else default

    def set(self, key: str, value: Dict[str, Any], ttl: Optional[float] = None) -> None:
        expires_at = time.monotonic() + ttl if ttl is not None else None
        self._data[key] = (value, expires_at)
        self._data.move_to_end(key)
        while len(self._data) > self.max_size:
            self._data.popitem(last=False)

    def __setitem__(self, key: str, value: Dict[str, Any]) -> None:
        self.set(key, value)

    def __len__(self) -> int:
        return len(self._data)

    def clear(self) -> None:
        self._data.clear()


class BirdInfoService:
    CACHE_MAX_SIZE = 1000

    def __init__(self, max_cache_size: int = CACHE_MAX_SIZE):
        self.cache = _LRUCache(max_size=max_cache_size)
        self._calls_cache = _LRUCache(max_size=500)
        self._client: Optional[httpx.AsyncClient] = None
        self._inflight: Dict[str, "asyncio.Future[Dict[str, Any]]"] = {}

    def get_cached(self, scientific_name: str) -> Optional[Dict[str, Any]]:
        return self.cache.get(scientific_name)

    def _get_client(self) -> httpx.AsyncClient:
        if self._client is None or self._client.is_closed:
            self._client = httpx.AsyncClient(timeout=10.0, headers={"User-Agent": USER_AGENT})
        return self._client

    async def aclose(self) -> None:
        if self._client is not None and not self._client.is_closed:
            await self._client.aclose()
        self._client = None

    async def get_bird_info(self, scientific_name: str) -> Dict[str, Any]:
        cached = self.cache.get(scientific_name)
        if cached is not None:
            return cached

        # Deduplicate concurrent lookups for the same species.
        existing = self._inflight.get(scientific_name)
        if existing is not None:
            return await asyncio.shield(existing)

        loop = asyncio.get_running_loop()
        future: "asyncio.Future[Dict[str, Any]]" = loop.create_future()
        self._inflight[scientific_name] = future
        try:
            info, ok = await self._fetch(scientific_name)
            if ok:
                self.cache.set(scientific_name, info)
            future.set_result(info)
            return info
        except asyncio.CancelledError:
            if not future.done():
                future.cancel()
            raise
        except BaseException as e:
            if not future.done():
                future.set_exception(e)
                # Mark retrieved to avoid "exception never retrieved" warnings
                future.exception()
            raise
        finally:
            self._inflight.pop(scientific_name, None)

    async def _fetch(self, scientific_name: str) -> Tuple[Dict[str, Any], bool]:
        """Fetch info from GBIF and Wikipedia. Returns (info, success)."""
        info: Dict[str, Any] = {
            "image_url": None,
            "description": None,
            "order": None,
            "family": None,
            "gbif_taxon_key": None,
            "iucn_category": None,
        }
        ok = True
        client = self._get_client()

        try:
            # 1. Fetch from GBIF API
            gbif_resp = await client.get(
                "https://api.gbif.org/v1/species/match",
                params={"name": scientific_name, "strict": "true"},
            )
            if gbif_resp.status_code == 200:
                gbif_data = gbif_resp.json()
                if gbif_data.get("matchType") in ("EXACT", "FUZZY"):
                    info["gbif_taxon_key"] = gbif_data.get("usageKey")
                    info["order"] = gbif_data.get("order")
                    info["family"] = gbif_data.get("family")
            else:
                ok = False
                logger.warning(f"GBIF API returned {gbif_resp.status_code} for {scientific_name}")
        except Exception as e:
            ok = False
            logger.error(f"GBIF API error for {scientific_name}: {str(e)}")

        try:
            # 2. Wikipedia categories (IUCN status, resolving redirects)
            wiki_cat_resp = await client.get(
                "https://en.wikipedia.org/w/api.php",
                params={
                    "action": "query",
                    "prop": "categories",
                    "titles": scientific_name,
                    "cllimit": "50",
                    "redirects": "1",
                    "format": "json",
                },
            )
            if wiki_cat_resp.status_code == 200:
                cat_data = wiki_cat_resp.json()
                pages = cat_data.get("query", {}).get("pages", {})
                for _page_id, page_info in pages.items():
                    for cat in page_info.get("categories", []):
                        title = cat.get("title", "").lower()
                        if "iucn red list" in title:
                            if "extinct species" in title: info["iucn_category"] = "EX"
                            elif "extinct in the wild" in title: info["iucn_category"] = "EW"
                            elif "critically endangered" in title: info["iucn_category"] = "CR"
                            elif "endangered" in title: info["iucn_category"] = "EN"
                            elif "vulnerable" in title: info["iucn_category"] = "VU"
                            elif "near threatened" in title: info["iucn_category"] = "NT"
                            elif "least concern" in title: info["iucn_category"] = "LC"
                            elif "data deficient" in title: info["iucn_category"] = "DD"
                            break
            else:
                ok = False
                logger.warning(f"Wikipedia categories API returned {wiki_cat_resp.status_code} for {scientific_name}")

            # 3. Wikipedia summary (404 = no article; that's a valid, cacheable answer)
            wiki_resp = await client.get(
                f"https://en.wikipedia.org/api/rest_v1/page/summary/{scientific_name.replace(' ', '_')}"
            )
            if wiki_resp.status_code == 200:
                wiki_data = wiki_resp.json()
                if "thumbnail" in wiki_data:
                    info["image_url"] = wiki_data["thumbnail"].get("source")
                if "extract" in wiki_data:
                    info["description"] = wiki_data.get("extract")
            elif wiki_resp.status_code != 404:
                ok = False
                logger.warning(f"Wikipedia summary API returned {wiki_resp.status_code} for {scientific_name}")
        except Exception as e:
            ok = False
            logger.error(f"Wikipedia API error for {scientific_name}: {str(e)}")

        return info, ok

    async def get_reference_calls(self, scientific_name: str, limit: int = 3) -> list[Dict[str, Any]]:
        """Fetch reference bird call recordings (Xeno-canto API v3 if key configured, else GBIF sound media)."""
        cache_key = f"{scientific_name}:{limit}"
        cached = self._calls_cache.get(cache_key)
        if cached is not None:
            return cached.get("calls", [])

        from app.core.config import settings

        client = self._get_client()
        calls: list[Dict[str, Any]] = []
        seen_urls: set[str] = set()

        # 1. Try Xeno-canto API v3 if an API key is configured
        if settings.XENO_CANTO_API_KEY:
            try:
                xc_resp = await client.get(
                    "https://xeno-canto.org/api/3/recordings",
                    params={
                        "query": f'sp:"{scientific_name}" q:A',
                        "key": settings.XENO_CANTO_API_KEY,
                    },
                )
                if xc_resp.status_code == 200:
                    data = xc_resp.json()
                    for rec in data.get("recordings", []):
                        audio_url = rec.get("file") or ""
                        if audio_url.startswith("//"):
                            audio_url = "https:" + audio_url
                        if not audio_url or audio_url in seen_urls:
                            continue
                        seen_urls.add(audio_url)
                        rec_id = rec.get("id")
                        calls.append({
                            "audio_url": audio_url,
                            "recordist": rec.get("rec") or "Unknown",
                            "location": rec.get("loc") or "",
                            "country": rec.get("cnt") or "",
                            "call_type": rec.get("type") or "song/call",
                            "source": "Xeno-canto",
                            "source_url": f"https://xeno-canto.org/{rec_id}" if rec_id else "https://xeno-canto.org",
                        })
                        if len(calls) >= limit:
                            break
            except Exception as e:
                logger.warning(f"Xeno-canto lookup failed for {scientific_name}: {e}")

        # 2. Fallback to GBIF Occurrence Sound Media (keyless, indexes Xeno-canto & iNaturalist audio)
        if len(calls) < limit:
            try:
                gbif_resp = await client.get(
                    "https://api.gbif.org/v1/occurrence/search",
                    params={
                        "scientificName": scientific_name,
                        "mediaType": "Sound",
                        "limit": 15,
                    },
                )
                if gbif_resp.status_code == 200:
                    results = gbif_resp.json().get("results", [])
                    for occ in results:
                        for media in occ.get("media", []):
                            if media.get("type") != "Sound":
                                continue
                            audio_url = media.get("identifier") or ""
                            if not audio_url.startswith("http") or audio_url in seen_urls:
                                continue
                            fmt = (media.get("format") or "").lower()
                            if fmt and not fmt.startswith("audio/"):
                                continue
                            seen_urls.add(audio_url)
                            is_xc = "xeno-canto" in audio_url.lower() or "xeno-canto" in (media.get("references") or "").lower()
                            calls.append({
                                "audio_url": audio_url,
                                "recordist": media.get("creator") or media.get("rightsHolder") or occ.get("recordedBy") or "Unknown",
                                "location": occ.get("locality") or occ.get("stateProvince") or "",
                                "country": occ.get("country") or "",
                                "call_type": media.get("title") or "Reference recording",
                                "source": "Xeno-canto (via GBIF)" if is_xc else "GBIF Audio",
                                "source_url": media.get("references") or (f"https://www.gbif.org/occurrence/{occ.get('key')}" if occ.get("key") else "https://www.gbif.org"),
                            })
                            if len(calls) >= limit:
                                break
                        if len(calls) >= limit:
                            break
            except Exception as e:
                logger.warning(f"GBIF sound media lookup failed for {scientific_name}: {e}")

        if calls:
            self._calls_cache.set(cache_key, {"calls": calls}, ttl=86400.0)
        return calls


# Singleton instance
bird_info_service = BirdInfoService()
