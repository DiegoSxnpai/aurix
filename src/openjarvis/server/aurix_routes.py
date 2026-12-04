"""Endpoints that feed the AURIX interface (live system readings).

``GET /v1/aurix/system`` returns one reading of the host.
``GET /v1/aurix/system/stream`` sends a reading every ``interval`` seconds
as Server-Sent Events (``event: system``) for as long as the client stays
connected. Sampling happens only while a stream is open, so a hidden or
closed window costs nothing.
"""

from __future__ import annotations

import asyncio
import json
import logging
from typing import AsyncIterator

from fastapi import APIRouter, Query, Request
from fastapi.responses import StreamingResponse

from openjarvis.telemetry.system_sampler import SystemSampler

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/v1/aurix", tags=["aurix"])

MIN_INTERVAL_S = 1.0
MAX_INTERVAL_S = 30.0
# How long the one-off snapshot waits between its two internal readings so
# that CPU load and transfer rates are real measurements.
SNAPSHOT_WINDOW_S = 0.5


@router.get("/system")
async def system_snapshot() -> dict:
    sampler = await asyncio.to_thread(SystemSampler)
    await asyncio.to_thread(sampler.sample)
    await asyncio.sleep(SNAPSHOT_WINDOW_S)
    return await asyncio.to_thread(sampler.sample)


async def _system_events(request: Request, interval: float) -> AsyncIterator[str]:
    sampler = await asyncio.to_thread(SystemSampler)
    # The first reading has no rates yet; send it anyway so the interface
    # can show memory, disk and GPU immediately.
    while True:
        if await request.is_disconnected():
            break
        try:
            reading = await asyncio.to_thread(sampler.sample)
        except Exception as exc:  # keep the stream alive across one bad read
            logger.warning("system sample failed: %s", exc)
            yield f"event: error\ndata: {json.dumps({'message': str(exc)})}\n\n"
        else:
            yield f"event: system\ndata: {json.dumps(reading)}\n\n"
        await asyncio.sleep(interval)


@router.get("/system/stream")
async def system_stream(
    request: Request,
    interval: float = Query(2.0, ge=MIN_INTERVAL_S, le=MAX_INTERVAL_S),
) -> StreamingResponse:
    return StreamingResponse(
        _system_events(request, interval),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )
