"""Live host metrics for the J.A.R.V.I.S. interface.

One :class:`SystemSampler` per consumer. CPU percentages and I/O rates are
measured between two consecutive :meth:`SystemSampler.sample` calls, so the
first sample reports ``None`` for every rate and later samples report the
average over the time since the previous call. Nothing runs in the
background: a sampler only does work when it is asked for a sample.
"""

from __future__ import annotations

import logging
import os
import platform
import threading
import time
from typing import Any, Callable, Dict, List, Optional

import psutil

logger = logging.getLogger(__name__)


# ---------------------------------------------------------------------------
# NVIDIA GPUs (optional)
# ---------------------------------------------------------------------------

_nvml_lock = threading.Lock()
_nvml_state: Dict[str, Any] = {"tried": False, "ok": False, "module": None}


def _nvml() -> Any:
    """Return the initialised ``pynvml`` module, or ``None`` without NVIDIA.

    Initialisation is attempted once per process. Machines without an NVIDIA
    driver (or without ``nvidia-ml-py``) then skip GPU sampling for good
    instead of retrying on every sample.
    """
    with _nvml_lock:
        if _nvml_state["tried"]:
            return _nvml_state["module"] if _nvml_state["ok"] else None
        _nvml_state["tried"] = True
        try:
            from openjarvis.telemetry.gpu_monitor import _PYNVML_AVAILABLE

            if not _PYNVML_AVAILABLE:
                return None
            from openjarvis.telemetry.gpu_monitor import pynvml  # type: ignore

            pynvml.nvmlInit()
        except Exception as exc:  # no driver, no GPU, blocked by policy
            logger.debug("NVML unavailable: %s", exc)
            return None
        _nvml_state["ok"] = True
        _nvml_state["module"] = pynvml
        return pynvml


def _text(value: Any) -> str:
    return value.decode("utf-8", "replace") if isinstance(value, bytes) else str(value)


def _optional(fn: Callable[[], Any]) -> Any:
    """Call one NVML query; return ``None`` when the GPU does not support it."""
    try:
        return fn()
    except Exception:
        return None


def sample_gpus() -> List[Dict[str, Any]]:
    """Return one entry per NVIDIA GPU, or an empty list without NVML."""
    nv = _nvml()
    if nv is None:
        return []
    gpus: List[Dict[str, Any]] = []
    try:
        count = nv.nvmlDeviceGetCount()
    except Exception as exc:
        logger.debug("NVML device count failed: %s", exc)
        return []
    for index in range(count):
        try:
            handle = nv.nvmlDeviceGetHandleByIndex(index)
        except Exception:
            continue
        util = _optional(lambda h=handle: nv.nvmlDeviceGetUtilizationRates(h))
        mem = _optional(lambda h=handle: nv.nvmlDeviceGetMemoryInfo(h))
        temp = _optional(
            lambda h=handle: nv.nvmlDeviceGetTemperature(h, nv.NVML_TEMPERATURE_GPU)
        )
        power_mw = _optional(lambda h=handle: nv.nvmlDeviceGetPowerUsage(h))
        name = _optional(lambda h=handle: nv.nvmlDeviceGetName(h))
        gpus.append(
            {
                "index": index,
                "name": _text(name) if name is not None else f"GPU {index}",
                "util_percent": float(util.gpu) if util is not None else None,
                "mem_used": int(mem.used) if mem is not None else None,
                "mem_total": int(mem.total) if mem is not None else None,
                "temp_c": float(temp) if temp is not None else None,
                "power_w": round(power_mw / 1000.0, 1)
                if power_mw is not None
                else None,
            }
        )
    return gpus


# ---------------------------------------------------------------------------
# Host sampler
# ---------------------------------------------------------------------------


def _system_disk_path() -> str:
    if os.name == "nt":
        return os.environ.get("SystemDrive", "C:") + "\\"
    return "/"


def _rate(now: int, before: Optional[int], seconds: Optional[float]) -> Optional[float]:
    if before is None or not seconds or seconds <= 0:
        return None
    # Counters can wrap or reset (e.g. an adapter reconnects); never report
    # a negative rate.
    return max(0.0, (now - before) / seconds)


class SystemSampler:
    """Collects CPU, memory, disk, network, GPU and battery readings."""

    def __init__(
        self,
        *,
        disk_path: Optional[str] = None,
        clock: Callable[[], float] = time.monotonic,
        gpu_sampler: Callable[[], List[Dict[str, Any]]] = sample_gpus,
    ) -> None:
        self._disk_path = disk_path or _system_disk_path()
        self._clock = clock
        self._gpu_sampler = gpu_sampler
        self._last_at: Optional[float] = None
        self._last_net: Optional[Any] = None
        self._last_disk: Optional[Any] = None
        # Prime psutil's CPU counters so the next call measures a real
        # interval instead of returning a meaningless 0.0.
        psutil.cpu_percent(interval=None)
        psutil.cpu_percent(interval=None, percpu=True)

    def sample(self) -> Dict[str, Any]:
        now = self._clock()
        elapsed = None if self._last_at is None else now - self._last_at
        first = elapsed is None

        cpu_total = psutil.cpu_percent(interval=None)
        per_core = psutil.cpu_percent(interval=None, percpu=True)
        freq = None
        try:
            f = psutil.cpu_freq()
            freq = round(f.current, 0) if f and f.current else None
        except Exception:
            freq = None

        vm = psutil.virtual_memory()

        disk_usage = None
        try:
            du = psutil.disk_usage(self._disk_path)
            disk_usage = {
                "total": int(du.total),
                "used": int(du.used),
                "percent": du.percent,
            }
        except Exception as exc:
            logger.debug("disk_usage(%s) failed: %s", self._disk_path, exc)

        disk_io = None
        try:
            disk_io = psutil.disk_io_counters()
        except Exception:
            disk_io = None
        net_io = None
        try:
            net_io = psutil.net_io_counters()
        except Exception:
            net_io = None

        battery = None
        try:
            b = psutil.sensors_battery()
            if b is not None:
                battery = {
                    "percent": round(b.percent, 0),
                    "plugged": bool(b.power_plugged),
                }
        except Exception:
            battery = None

        try:
            gpus = self._gpu_sampler()
        except Exception as exc:
            logger.debug("GPU sampling failed: %s", exc)
            gpus = []

        try:
            processes = len(psutil.pids())
        except Exception:
            processes = None

        disk: Dict[str, Any] = {"path": self._disk_path}
        if disk_usage:
            disk.update(disk_usage)
        disk["read_bps"] = (
            None
            if first or disk_io is None or self._last_disk is None
            else _rate(disk_io.read_bytes, self._last_disk.read_bytes, elapsed)
        )
        disk["write_bps"] = (
            None
            if first or disk_io is None or self._last_disk is None
            else _rate(disk_io.write_bytes, self._last_disk.write_bytes, elapsed)
        )

        network = {
            "sent_bps": None
            if first or net_io is None or self._last_net is None
            else _rate(net_io.bytes_sent, self._last_net.bytes_sent, elapsed),
            "recv_bps": None
            if first or net_io is None or self._last_net is None
            else _rate(net_io.bytes_recv, self._last_net.bytes_recv, elapsed),
        }

        self._last_at = now
        self._last_net = net_io
        self._last_disk = disk_io

        return {
            "timestamp": time.time(),
            "interval_s": round(elapsed, 3) if elapsed is not None else None,
            "platform": platform.system(),
            "uptime_s": max(0, int(time.time() - psutil.boot_time())),
            "cpu": {
                # The first reading covers the time since construction, which
                # can be a few microseconds; report it as unknown instead.
                "percent": None if first else cpu_total,
                "per_core": None if first else per_core,
                "count": psutil.cpu_count(logical=True),
                "freq_mhz": freq,
            },
            "memory": {
                "total": int(vm.total),
                "used": int(vm.total - vm.available),
                "percent": vm.percent,
            },
            "disk": disk,
            "network": network,
            "gpus": gpus,
            "battery": battery,
            "processes": processes,
        }
