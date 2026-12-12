import asyncio
import json
from fastapi import APIRouter, Request
from fastapi.responses import StreamingResponse

router = APIRouter(prefix="/api/alerts", tags=["alerts"])


@router.get("/stream/{guest_id}")
async def stream_alerts(guest_id: str, request: Request):
    """SSE endpoint subscribing to alerts:{guest_id} and park-wide alerts:all."""
    pubsub = request.app.state.redis.pubsub()
    channels = [f"alerts:{guest_id}"] if guest_id == "all" else [f"alerts:{guest_id}", "alerts:all"]
    await pubsub.subscribe(*channels)

    async def event_generator():
        try:
            yield f"data: {json.dumps({'type': 'CONNECTED', 'channels': channels})}\n\n"
            while True:
                if await request.is_disconnected():
                    break
                message = await pubsub.get_message(ignore_subscribe_messages=True, timeout=1.0)
                if message and message.get("type") == "message":
                    yield f"data: {message['data']}\n\n"
                else:
                    yield ": keepalive\n\n"
                await asyncio.sleep(0.1)
        finally:
            await pubsub.unsubscribe(*channels)
            await pubsub.aclose()

    return StreamingResponse(
        event_generator(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )