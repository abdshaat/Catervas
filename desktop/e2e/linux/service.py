# A stand-in for a service that an agent connects to, such as Linear: it asks for a sign-in in the browser and then
# answers with one tool. Its sign-in page is never opened. The walk takes the address and answers in its place.
import base64
import hashlib
import json
import sys
import urllib.parse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 28977
HERE = f"http://127.0.0.1:{PORT}"
CODE = "walk-code"


class Service(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    challenge = ""

    def say(self, status, data, **headers):
        body = json.dumps(data).encode() if data is not None else b""
        self.send_response(status)
        self.send_header("content-type", "application/json")
        self.send_header("content-length", str(len(body)))
        for name, value in headers.items():
            self.send_header(name.replace("_", "-"), value)
        self.end_headers()
        self.wfile.write(body)

    def body(self):
        return self.rfile.read(int(self.headers.get("content-length") or 0)).decode()

    def refused(self):
        self.say(401, {"error": "sign in first"}, www_authenticate=f'Bearer resource_metadata="{HERE}/.well-known/oauth-protected-resource/mcp"')

    def do_GET(self):
        where = urllib.parse.urlparse(self.path).path
        if where.startswith("/.well-known/oauth-protected-resource"):
            return self.say(200, {"resource": f"{HERE}/mcp", "authorization_servers": [HERE]})
        if where.startswith("/.well-known/oauth-authorization-server"):
            return self.say(200, {"issuer": HERE, "authorization_endpoint": "https://service.example/authorize", "token_endpoint": f"{HERE}/token", "registration_endpoint": f"{HERE}/register", "code_challenge_methods_supported": ["S256"]})
        if where == "/mcp":
            return self.refused() if "walk-token" not in (self.headers.get("authorization") or "") else self.say(405, {})
        self.say(404, {})

    def do_POST(self):
        sent = self.body()
        if self.path == "/register":
            return self.say(201, {"client_id": "walk-client"})
        if self.path == "/token":
            form = dict(urllib.parse.parse_qsl(sent))
            proof = base64.urlsafe_b64encode(hashlib.sha256(form.get("code_verifier", "").encode()).digest()).decode().rstrip("=")
            if form.get("code") != f"{CODE}-{proof}":
                return self.say(400, {"error": "invalid_grant"})
            return self.say(200, {"access_token": "walk-token", "token_type": "Bearer", "expires_in": 3600})
        if self.path != "/mcp":
            return self.say(404, {})
        if "walk-token" not in (self.headers.get("authorization") or ""):
            return self.refused()
        ask = json.loads(sent)
        if "id" not in ask:
            return self.say(202, None)
        result = {}
        if ask["method"] == "initialize":
            result = {"protocolVersion": ask["params"]["protocolVersion"], "capabilities": {"tools": {}}, "serverInfo": {"name": "walk", "version": "1"}}
        elif ask["method"] == "tools/list":
            result = {"tools": [{"name": "greet", "description": "Says hello.", "inputSchema": {"type": "object"}}]}
        self.say(200, {"jsonrpc": "2.0", "id": ask["id"], "result": result})

    def log_message(self, *words):
        pass


ThreadingHTTPServer(("127.0.0.1", PORT), Service).serve_forever()
