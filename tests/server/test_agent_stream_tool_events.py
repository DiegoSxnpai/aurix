"""The streaming chat path reports the agent's own tool calls while it runs.

Clients (the J.A.R.V.I.S. HUD's "executing" state, the chat tool cards) learn
that a tool is running from ``tool_call_start`` / ``tool_call_end`` events.
The event bus is shared by every request and background agent, so the stream
must forward only the events of its own run.
"""

from __future__ import annotations

import asyncio
import json
import threading
from concurrent.futures import ThreadPoolExecutor

import pytest

pytest.importorskip("fastapi")

from openjarvis.core.events import EventBus, EventType  # noqa: E402
from openjarvis.core.run_scope import current_run, submit_in_scope  # noqa: E402
from openjarvis.server.models import (  # noqa: E402
    ChatCompletionRequest,
    ChatCompletionResponse,
    ChatMessage,
    Choice,
    ChoiceMessage,
    UsageInfo,
)
from openjarvis.server.routes import _handle_agent_stream  # noqa: E402


def _response(text: str = "done") -> ChatCompletionResponse:
    return ChatCompletionResponse(
        model="m",
        choices=[
            Choice(
                message=ChoiceMessage(role="assistant", content=text),
                finish_reason="stop",
            )
        ],
        usage=UsageInfo(prompt_tokens=1, completion_tokens=1, total_tokens=2),
    )


def _request() -> ChatCompletionRequest:
    return ChatCompletionRequest(
        model="m", messages=[ChatMessage(role="user", content="hi")], stream=True
    )


def _parse(raw_chunks: list[str]) -> list[tuple[str, object]]:
    """Return (event name or 'data', payload) in stream order."""
    out: list[tuple[str, object]] = []
    for block in "".join(raw_chunks).split("\n\n"):
        if not block.strip():
            continue
        name = "data"
        data = None
        for line in block.splitlines():
            if line.startswith("event: "):
                name = line[len("event: ") :]
            elif line.startswith("data: "):
                data = line[len("data: ") :]
        if data == "[DONE]":
            out.append(("done", None))
        else:
            out.append((name, json.loads(data)))
    return out


def _run(monkeypatch, bus: EventBus, fake_agent) -> list[tuple[str, object]]:
    monkeypatch.setattr("openjarvis.server.routes._handle_agent", fake_agent)

    async def go():
        resp = await _handle_agent_stream(object(), "m", _request(), bus=bus)
        return [chunk async for chunk in resp.body_iterator]

    return _parse(asyncio.run(go()))


def _subscriber_count(bus: EventBus) -> int:
    return sum(len(v) for v in bus._subscribers.values())


def test_tool_events_stream_before_the_answer(monkeypatch):
    bus = EventBus()

    def agent(*_a, bus=None, **_k):
        bus.publish(
            EventType.TOOL_CALL_START,
            {"tool": "calculator", "arguments": {"expression": "2*3"}},
        )
        bus.publish(
            EventType.TOOL_CALL_END,
            {"tool": "calculator", "success": True, "latency": 0.01, "result": "6"},
        )
        return _response("The answer is 6.")

    events = _run(monkeypatch, bus, agent)
    names = [n for n, _ in events]
    assert names[:1] == ["data"]  # role chunk first
    assert names.index("tool_call_start") < names.index("tool_call_end")
    start = dict(events)["tool_call_start"]
    assert start["tool"] == "calculator"
    assert json.loads(start["arguments"]) == {
        "expression": "2*3"
    }  # JSON text, per web contract
    end = dict(events)["tool_call_end"]
    assert end["success"] is True and end["result"] == "6"
    content_at = next(
        i
        for i, (n, d) in enumerate(events)
        if n == "data" and d["choices"][0]["delta"].get("content")
    )
    assert content_at > names.index("tool_call_end")
    assert names[-1] == "done"
    assert _subscriber_count(bus) == 0


def test_parallel_tools_in_scope_are_forwarded(monkeypatch):
    bus = EventBus()

    def agent(*_a, bus=None, **_k):
        assert current_run() is not None

        def tool(name):
            bus.publish(EventType.TOOL_CALL_START, {"tool": name, "arguments": "{}"})
            bus.publish(EventType.TOOL_CALL_END, {"tool": name, "success": True})

        with ThreadPoolExecutor(max_workers=2) as pool:
            for f in [
                submit_in_scope(pool, tool, "web_search"),
                submit_in_scope(pool, tool, "think"),
            ]:
                f.result()
        return _response()

    events = _run(monkeypatch, bus, agent)
    started = sorted(d["tool"] for n, d in events if n == "tool_call_start")
    assert started == ["think", "web_search"]


def test_other_runs_do_not_leak_into_this_stream(monkeypatch):
    bus = EventBus()

    def agent(*_a, bus=None, **_k):
        # A background agent on the same bus, outside this request's scope.
        t = threading.Thread(
            target=lambda: bus.publish(
                EventType.TOOL_CALL_START, {"tool": "background_job", "arguments": "{}"}
            )
        )
        t.start()
        t.join()
        # A pool thread that does not carry the scope is not attributed either.
        with ThreadPoolExecutor(max_workers=1) as pool:
            pool.submit(
                bus.publish,
                EventType.TOOL_CALL_START,
                {"tool": "unscoped", "arguments": "{}"},
            ).result()
        bus.publish(EventType.TOOL_CALL_START, {"tool": "mine", "arguments": "{}"})
        return _response()

    events = _run(monkeypatch, bus, agent)
    tools = [d["tool"] for n, d in events if n == "tool_call_start"]
    assert tools == ["mine"]


def test_events_after_the_stream_ends_are_not_delivered(monkeypatch):
    bus = EventBus()
    _run(monkeypatch, bus, lambda *_a, **_k: _response())
    assert _subscriber_count(bus) == 0
    bus.publish(
        EventType.TOOL_CALL_START, {"tool": "late", "arguments": "{}"}
    )  # no error


def test_agent_failure_still_ends_the_stream_cleanly(monkeypatch):
    bus = EventBus()

    def agent(*_a, bus=None, **_k):
        bus.publish(
            EventType.TOOL_CALL_START, {"tool": "calculator", "arguments": "{}"}
        )
        raise RuntimeError("engine offline")

    events = _run(monkeypatch, bus, agent)
    names = [n for n, _ in events]
    assert "tool_call_start" in names
    error = [d for n, d in events if n == "data" and "engine offline" in json.dumps(d)]
    assert error, "the failure was not reported"
    assert names[-1] == "done"
    assert _subscriber_count(bus) == 0


def test_without_a_bus_the_stream_still_answers(monkeypatch):
    monkeypatch.setattr(
        "openjarvis.server.routes._handle_agent",
        lambda *_a, **_k: _response("hi there"),
    )

    async def go():
        resp = await _handle_agent_stream(object(), "m", _request())
        return [chunk async for chunk in resp.body_iterator]

    events = _parse(asyncio.run(go()))
    assert any(
        n == "data" and d["choices"][0]["delta"].get("content") == "hi there"
        for n, d in events
    )
    assert not any(n.startswith("tool_call") for n, _ in events)
