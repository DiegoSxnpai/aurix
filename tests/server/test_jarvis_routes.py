"""Tests for the J.A.R.V.I.S. live system endpoints and sampler."""

from __future__ import annotations

import json
from types import SimpleNamespace

import pytest

from openjarvis.telemetry import system_sampler as ss

try:
    from fastapi import FastAPI
    from fastapi.testclient import TestClient

    HAS_FASTAPI = True
except ImportError:  # pragma: no cover
    HAS_FASTAPI = False


class FakeClock:
    def __init__(self) -> None:
        self.now = 100.0

    def __call__(self) -> float:
        return self.now


def _io(**kw):
    return SimpleNamespace(**kw)


@pytest.fixture
def fake_counters(monkeypatch):
    """Deterministic psutil counters the test can advance."""
    state = {
        "net": _io(bytes_sent=1_000, bytes_recv=5_000),
        "disk": _io(read_bytes=10_000, write_bytes=20_000),
    }
    monkeypatch.setattr(ss.psutil, "net_io_counters", lambda: state["net"])
    monkeypatch.setattr(ss.psutil, "disk_io_counters", lambda: state["disk"])
    return state


def test_first_sample_has_no_rates_and_reports_static_values(fake_counters):
    sampler = ss.SystemSampler(clock=FakeClock(), gpu_sampler=lambda: [])
    reading = sampler.sample()

    assert reading["interval_s"] is None
    assert reading["cpu"]["percent"] is None
    assert reading["cpu"]["per_core"] is None
    assert reading["cpu"]["count"] >= 1
    assert reading["network"] == {"sent_bps": None, "recv_bps": None}
    assert reading["disk"]["read_bps"] is None
    assert reading["memory"]["total"] > 0
    assert 0 <= reading["memory"]["percent"] <= 100
    assert reading["gpus"] == []
    json.dumps(reading)  # must be JSON-serialisable as-is


def test_rates_are_measured_between_samples(fake_counters):
    clock = FakeClock()
    sampler = ss.SystemSampler(clock=clock, gpu_sampler=lambda: [])
    sampler.sample()

    clock.now += 2.0
    fake_counters["net"] = _io(bytes_sent=3_000, bytes_recv=9_000)
    fake_counters["disk"] = _io(read_bytes=10_000, write_bytes=26_000)
    reading = sampler.sample()

    assert reading["interval_s"] == 2.0
    assert reading["network"]["sent_bps"] == 1_000.0
    assert reading["network"]["recv_bps"] == 2_000.0
    assert reading["disk"]["read_bps"] == 0.0
    assert reading["disk"]["write_bps"] == 3_000.0
    assert isinstance(reading["cpu"]["percent"], float)
    assert len(reading["cpu"]["per_core"]) == reading["cpu"]["count"]


def test_counter_reset_never_gives_negative_rate(fake_counters):
    clock = FakeClock()
    sampler = ss.SystemSampler(clock=clock, gpu_sampler=lambda: [])
    sampler.sample()
    clock.now += 1.0
    fake_counters["net"] = _io(bytes_sent=10, bytes_recv=10)  # adapter reset
    reading = sampler.sample()
    assert reading["network"]["sent_bps"] == 0.0
    assert reading["network"]["recv_bps"] == 0.0


def test_missing_counters_are_reported_as_unknown(monkeypatch):
    monkeypatch.setattr(ss.psutil, "net_io_counters", lambda: None)
    monkeypatch.setattr(ss.psutil, "disk_io_counters", lambda: None)
    clock = FakeClock()
    sampler = ss.SystemSampler(clock=clock, gpu_sampler=lambda: [])
    sampler.sample()
    clock.now += 1.0
    reading = sampler.sample()
    assert reading["network"] == {"sent_bps": None, "recv_bps": None}
    assert reading["disk"]["write_bps"] is None


def test_gpu_failure_does_not_break_the_reading(fake_counters):
    def broken():
        raise RuntimeError("driver gone")

    sampler = ss.SystemSampler(clock=FakeClock(), gpu_sampler=broken)
    assert sampler.sample()["gpus"] == []


def test_sample_gpus_reads_nvml(monkeypatch):
    class FakeNvml:
        NVML_TEMPERATURE_GPU = 0

        def nvmlDeviceGetCount(self):
            return 1

        def nvmlDeviceGetHandleByIndex(self, i):
            return f"h{i}"

        def nvmlDeviceGetUtilizationRates(self, h):
            return _io(gpu=37, memory=12)

        def nvmlDeviceGetMemoryInfo(self, h):
            return _io(used=2 * 1024**3, total=8 * 1024**3)

        def nvmlDeviceGetTemperature(self, h, sensor):
            return 54

        def nvmlDeviceGetPowerUsage(self, h):
            return 41_500

        def nvmlDeviceGetName(self, h):
            return b"NVIDIA GeForce RTX 4060"

    monkeypatch.setattr(ss, "_nvml", lambda: FakeNvml())
    gpus = ss.sample_gpus()
    assert gpus == [
        {
            "index": 0,
            "name": "NVIDIA GeForce RTX 4060",
            "util_percent": 37.0,
            "mem_used": 2 * 1024**3,
            "mem_total": 8 * 1024**3,
            "temp_c": 54.0,
            "power_w": 41.5,
        }
    ]


def test_sample_gpus_without_nvml(monkeypatch):
    monkeypatch.setattr(ss, "_nvml", lambda: None)
    assert ss.sample_gpus() == []


def test_unsupported_gpu_query_becomes_none(monkeypatch):
    class PartialNvml:
        NVML_TEMPERATURE_GPU = 0

        def nvmlDeviceGetCount(self):
            return 1

        def nvmlDeviceGetHandleByIndex(self, i):
            return "h"

        def nvmlDeviceGetUtilizationRates(self, h):
            raise RuntimeError("not supported")

        def nvmlDeviceGetMemoryInfo(self, h):
            return _io(used=1, total=2)

        def nvmlDeviceGetTemperature(self, h, sensor):
            raise RuntimeError("not supported")

        def nvmlDeviceGetPowerUsage(self, h):
            raise RuntimeError("not supported")

        def nvmlDeviceGetName(self, h):
            return "Tesla"

    monkeypatch.setattr(ss, "_nvml", lambda: PartialNvml())
    (gpu,) = ss.sample_gpus()
    assert gpu["util_percent"] is None
    assert gpu["temp_c"] is None
    assert gpu["power_w"] is None
    assert gpu["mem_total"] == 2


# ---------------------------------------------------------------------------
# Routes
# ---------------------------------------------------------------------------


@pytest.fixture
def client(monkeypatch):
    if not HAS_FASTAPI:
        pytest.skip("fastapi not installed")
    import openjarvis.server.jarvis_routes as jr

    monkeypatch.setattr(jr, "SNAPSHOT_WINDOW_S", 0.0)
    monkeypatch.setattr(ss, "sample_gpus", lambda: [])
    monkeypatch.setattr(
        jr,
        "SystemSampler",
        lambda: ss.SystemSampler(gpu_sampler=lambda: []),
    )
    app = FastAPI()
    app.include_router(jr.router)
    return TestClient(app)


def test_snapshot_returns_measured_reading(client):
    resp = client.get("/v1/jarvis/system")
    assert resp.status_code == 200
    body = resp.json()
    assert body["interval_s"] is not None
    assert body["cpu"]["percent"] is not None
    assert {"cpu", "memory", "disk", "network", "gpus", "battery", "uptime_s"} <= set(
        body
    )


def test_stream_route_serves_event_stream(client, monkeypatch):
    import openjarvis.server.jarvis_routes as jr

    seen = {}

    async def finite(request, interval):
        seen["interval"] = interval
        yield "event: system\ndata: {}\n\n"

    monkeypatch.setattr(jr, "_system_events", finite)
    resp = client.get("/v1/jarvis/system/stream?interval=5")
    assert resp.status_code == 200
    assert resp.headers["content-type"].startswith("text/event-stream")
    assert resp.headers["cache-control"] == "no-cache"
    assert resp.text == "event: system\ndata: {}\n\n"
    assert seen["interval"] == 5.0


class _FakeRequest:
    """Reports a disconnect after ``connected_checks`` checks."""

    def __init__(self, connected_checks: int) -> None:
        self.left = connected_checks

    async def is_disconnected(self) -> bool:
        self.left -= 1
        return self.left < 0


async def _collect(gen):
    return [chunk async for chunk in gen]


def test_event_generator_sends_readings_until_disconnect(monkeypatch):
    import asyncio

    import openjarvis.server.jarvis_routes as jr

    monkeypatch.setattr(
        jr, "SystemSampler", lambda: ss.SystemSampler(gpu_sampler=lambda: [])
    )
    chunks = asyncio.run(_collect(jr._system_events(_FakeRequest(2), 0.01)))

    assert len(chunks) == 2
    for chunk in chunks:
        event, data, blank, end = chunk.split("\n")
        assert event == "event: system"
        assert (blank, end) == ("", "")
        reading = json.loads(data[len("data: ") :])
        assert reading["memory"]["total"] > 0
    second = json.loads(chunks[1].split("\n")[1][len("data: ") :])
    assert second["cpu"]["percent"] is not None


def test_event_generator_survives_a_failed_reading(monkeypatch):
    import asyncio

    import openjarvis.server.jarvis_routes as jr

    class Flaky:
        calls = 0

        def sample(self):
            Flaky.calls += 1
            if Flaky.calls == 1:
                raise OSError("counter read failed")
            return {"ok": True}

    monkeypatch.setattr(jr, "SystemSampler", Flaky)
    chunks = asyncio.run(_collect(jr._system_events(_FakeRequest(2), 0.0)))
    assert chunks[0].startswith("event: error\n")
    assert "counter read failed" in chunks[0]
    assert chunks[1] == 'event: system\ndata: {"ok": true}\n\n'


@pytest.mark.parametrize("interval", ["0.1", "31", "abc"])
def test_stream_rejects_bad_interval(client, interval):
    resp = client.get(f"/v1/jarvis/system/stream?interval={interval}")
    assert resp.status_code == 422


def test_router_is_mounted_in_full_app():
    if not HAS_FASTAPI:
        pytest.skip("fastapi not installed")
    from openjarvis.server.api_routes import include_all_routes

    app = FastAPI()
    include_all_routes(app)
    paths = {getattr(r, "path", "") for r in app.routes}
    assert "/v1/jarvis/system" in paths
    assert "/v1/jarvis/system/stream" in paths
