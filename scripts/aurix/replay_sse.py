"""Test fixture: replays an OpenAI-style token stream slowly (one word per 120 ms).

Used only by the screenshot walkthrough to show how the AURIX Core reacts to a token
stream; the product never talks to this server.
"""

import json
import sys
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

TEXT = (
    "Paris sits on the Seine, a city of wide boulevards, quiet courtyards and "
    "cafés that spill onto the pavement. Its museums hold some of the world's "
    "best-known art, from the Louvre to the Musée d'Orsay. At night the river "
    "reflects the lights of bridges that have stood for centuries."
)


def chunk(delta, finish=None):
    return (
        "data: "
        + json.dumps(
            {
                "id": "chatcmpl-replay",
                "object": "chat.completion.chunk",
                "model": "replay",
                "choices": [{"index": 0, "delta": delta, "finish_reason": finish}],
            }
        )
        + "\n\n"
    )


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.0"

    def do_POST(self):
        self.rfile.read(int(self.headers.get("Content-Length", 0)))
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.send_header("Cache-Control", "no-cache")
        self.end_headers()
        self.wfile.write(chunk({"role": "assistant"}).encode())
        self.wfile.flush()
        time.sleep(1.5)
        for word in TEXT.split(" "):
            self.wfile.write(chunk({"content": word + " "}).encode())
            self.wfile.flush()
            time.sleep(0.12)
        self.wfile.write(chunk({}, "stop").encode())
        self.wfile.write(b"data: [DONE]\n\n")
        self.wfile.flush()

    def log_message(self, *args):
        pass


ThreadingHTTPServer(("127.0.0.1", int(sys.argv[1])), Handler).serve_forever()
