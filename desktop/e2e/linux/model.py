#!/usr/bin/python3
"""A stand-in for Anthropic's address: it answers every message with one sentence, as a stream."""
import http.server, json, ssl, sys

SAY = "Your bakery website is ready. This answer came through the whole of Catervas."


class Model(http.server.BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def answer(self, status, body, kind="application/json"):
        data = body if isinstance(body, bytes) else json.dumps(body).encode()
        self.send_response(status)
        self.send_header("content-type", kind)
        self.send_header("content-length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        sys.stderr.write("read %s\n" % self.path.split("?")[0])
        sys.stderr.flush()
        self.answer(404, {"type": "error", "error": {"type": "not_found_error", "message": "not here"}})

    def do_POST(self):
        sent = json.loads(self.rfile.read(int(self.headers.get("content-length", 0))) or b"{}")
        kinds = sorted(k for k in ("authorization", "x-api-key") if self.headers.get(k))
        sys.stderr.write("asked %s model=%s stream=%s with=%s\n" % (self.path.split("?")[0], sent.get("model"), sent.get("stream"), kinds))
        sys.stderr.flush()
        if "count_tokens" in self.path:
            return self.answer(200, {"input_tokens": 10})
        if "/v1/messages" not in self.path:
            return self.answer(200, {})
        usage = {"input_tokens": 10, "output_tokens": 12, "cache_creation_input_tokens": 0, "cache_read_input_tokens": 0}
        message = {"id": "msg_walk", "type": "message", "role": "assistant", "model": sent.get("model"), "content": [], "stop_reason": None, "stop_sequence": None, "usage": usage}
        if not sent.get("stream"):
            return self.answer(200, {**message, "content": [{"type": "text", "text": SAY}], "stop_reason": "end_turn"})
        events = [
            ("message_start", {"message": message}),
            ("content_block_start", {"index": 0, "content_block": {"type": "text", "text": ""}}),
            ("content_block_delta", {"index": 0, "delta": {"type": "text_delta", "text": SAY}}),
            ("content_block_stop", {"index": 0}),
            ("message_delta", {"delta": {"stop_reason": "end_turn", "stop_sequence": None}, "usage": {"output_tokens": 12}}),
            ("message_stop", {}),
        ]
        self.answer(200, "".join("event: %s\ndata: %s\n\n" % (name, json.dumps({"type": name, **data})) for name, data in events).encode(), "text/event-stream")

    def log_message(self, *_):
        pass


class Server(http.server.ThreadingHTTPServer):
    def handle_error(self, request, address):
        sys.stderr.write("a connection failed: %s\n" % sys.exc_info()[1])
        sys.stderr.flush()

    def get_request(self):
        try:
            return super().get_request()
        except ssl.SSLError as error:
            sys.stderr.write("no safe connection: %s\n" % error)
            sys.stderr.flush()
            raise OSError(str(error))


server = Server(("127.0.0.1", 443), Model)
context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
context.load_cert_chain("/opt/walk/model.pem", "/opt/walk/model.key")
server.socket = context.wrap_socket(server.socket, server_side=True)
server.serve_forever()
