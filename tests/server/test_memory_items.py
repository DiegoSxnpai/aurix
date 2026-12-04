"""Listing and forgetting stored memories (AURIX Memory section)."""

from __future__ import annotations

import json
import sqlite3
import time

import pytest

fastapi = pytest.importorskip("fastapi")
from fastapi import FastAPI  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from openjarvis.server.api_routes import include_all_routes  # noqa: E402
from openjarvis.tools.storage.sqlite import SQLiteMemory  # noqa: E402


def _db(path, rows):
    conn = sqlite3.connect(path)
    conn.execute(
        "CREATE TABLE documents (id TEXT PRIMARY KEY, content TEXT NOT NULL, "
        "source TEXT NOT NULL DEFAULT '', metadata TEXT NOT NULL DEFAULT '{}', "
        "created_at REAL NOT NULL)"
    )
    conn.executemany("INSERT INTO documents VALUES (?, ?, ?, ?, ?)", rows)
    conn.commit()
    conn.close()


def _memory(path) -> SQLiteMemory:
    # The constructor needs the compiled extension; listing only reads SQLite.
    mem = SQLiteMemory.__new__(SQLiteMemory)
    mem._db_path = str(path)
    return mem


@pytest.fixture
def memory(tmp_path):
    now = time.time()
    _db(
        tmp_path / "memory.db",
        [
            ("a", "Home city is Berlin", "manual", json.dumps({"k": 1}), now - 30),
            ("b", "Prefers tea over coffee", "chat", "{}", now - 20),
            ("c", "100% sure about 50_50 odds", "notes/odds.md", "not json", now - 10),
        ],
    )
    return _memory(tmp_path / "memory.db")


class TestListDocuments:
    def test_newest_first_with_total(self, memory):
        items, total = memory.list_documents(limit=2)
        assert total == 3
        assert [i["id"] for i in items] == ["c", "b"]
        assert items[0]["metadata"] == {}  # unreadable metadata becomes empty

    def test_offset(self, memory):
        items, _ = memory.list_documents(limit=2, offset=2)
        assert [i["id"] for i in items] == ["a"]
        assert items[0]["metadata"] == {"k": 1}

    def test_filter_matches_content_or_source_case_insensitively(self, memory):
        assert [i["id"] for i in memory.list_documents(query="berlin")[0]] == ["a"]
        assert [i["id"] for i in memory.list_documents(query="NOTES/")[0]] == ["c"]

    def test_filter_treats_wildcards_literally(self, memory):
        items, total = memory.list_documents(query="100%")
        assert total == 1 and items[0]["id"] == "c"
        assert memory.list_documents(query="0_5")[1] == 1
        assert memory.list_documents(query="%")[1] == 1

    def test_missing_database_is_empty(self, tmp_path):
        assert _memory(tmp_path / "none.db").list_documents() == ([], 0)

    def test_database_without_table_is_empty(self, tmp_path):
        sqlite3.connect(tmp_path / "empty.db").close()
        assert _memory(tmp_path / "empty.db").list_documents() == ([], 0)

    def test_listing_never_writes(self, memory, tmp_path):
        before = (tmp_path / "memory.db").read_bytes()
        memory.list_documents(query="tea")
        assert (tmp_path / "memory.db").read_bytes() == before


class _FakeBackend:
    backend_id = "fake"

    def __init__(self):
        self.docs = {"x": "one", "y": "two"}

    def list_documents(self, limit=50, offset=0, query=""):
        ids = [k for k, v in self.docs.items() if query in v]
        return [
            {"id": k, "content": self.docs[k], "source": "", "metadata": {}}
            for k in ids
        ][offset : offset + limit], len(ids)

    def delete(self, doc_id):
        return self.docs.pop(doc_id, None) is not None


def _client(backend):
    app = FastAPI()
    include_all_routes(app)
    app.state.memory_backend = backend
    return TestClient(app)


class TestRoutes:
    def test_list(self):
        resp = _client(_FakeBackend()).get("/v1/memory/items?limit=1&offset=1")
        assert resp.status_code == 200
        data = resp.json()
        assert data["total"] == 2
        assert [i["id"] for i in data["items"]] == ["y"]

    def test_list_filter(self):
        resp = _client(_FakeBackend()).get("/v1/memory/items", params={"q": "two"})
        assert [i["id"] for i in resp.json()["items"]] == ["y"]

    def test_list_rejects_bad_paging(self):
        client = _client(_FakeBackend())
        assert client.get("/v1/memory/items?limit=0").status_code == 422
        assert client.get("/v1/memory/items?limit=500").status_code == 422
        assert client.get("/v1/memory/items?offset=-1").status_code == 422

    def test_backend_without_listing(self):
        class NoList:
            backend_id = "x"

        resp = _client(NoList()).get("/v1/memory/items")
        assert resp.status_code == 501

    def test_forget(self):
        backend = _FakeBackend()
        client = _client(backend)
        resp = client.delete("/v1/memory/items/x")
        assert resp.status_code == 200
        assert "x" not in backend.docs
        assert client.delete("/v1/memory/items/x").status_code == 404
