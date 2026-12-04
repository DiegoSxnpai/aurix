"""Mark which request the current code is running for.

The event bus is process-wide: tool events from a chat request, a managed
agent and a scheduled job all arrive at the same subscribers. A request that
wants to stream *its own* tool activity sets a run id here before starting the
agent; subscribers compare :func:`current_run` with that id.

The id lives in a :class:`contextvars.ContextVar`, so it follows the code into
``asyncio.to_thread`` and asyncio tasks automatically. Code that hands work to
a thread pool must carry it explicitly with :func:`submit_in_scope`.
"""

from __future__ import annotations

import contextvars
from concurrent.futures import Executor, Future
from typing import Any, Callable, Optional

_current_run: contextvars.ContextVar[Optional[str]] = contextvars.ContextVar(
    "openjarvis_run_id", default=None
)


def current_run() -> Optional[str]:
    """Return the run id of the code that is executing, if any."""
    return _current_run.get()


def enter_run(run_id: str) -> contextvars.Token:
    """Set the run id for the current context; undo with :func:`exit_run`."""
    return _current_run.set(run_id)


def exit_run(token: contextvars.Token) -> None:
    _current_run.reset(token)


def submit_in_scope(
    pool: Executor, fn: Callable[..., Any], *args: Any, **kwargs: Any
) -> Future:
    """``pool.submit`` that keeps the caller's run id inside the worker."""
    ctx = contextvars.copy_context()
    return pool.submit(ctx.run, fn, *args, **kwargs)


__all__ = ["current_run", "enter_run", "exit_run", "submit_in_scope"]
