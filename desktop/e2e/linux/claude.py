#!/usr/bin/python3
"""Claude Code for the walk: the real program for everything but the sign-in, which needs a person.

The stand-in for `claude auth login` does what Claude Code 2.1.354 does: it opens a page that comes back to a port of
this computer, prints a second link whose page shows a code, and keeps the sign-in in the profile that it runs with.
With the stand-in sign-in, the real program gets the address of the stand-in model.
"""
import http.server, json, os, subprocess, sys, threading, urllib.parse

REAL = "/opt/walk/real/.local/bin/claude"
PROFILE = os.environ.get("CLAUDE_CONFIG_DIR")
MARK = os.path.join(PROFILE or "/nowhere", "walk-sign-in")
args = sys.argv[1:]
if args[:1] == ["--version"] and not os.path.exists(REAL):
    print("2.1.354 (Claude Code)")
elif args[:2] == ["auth", "status"]:
    # The person's own sign-in on this computer is there. The one of an agent is there after `auth login`.
    signed_in = PROFILE is None or os.path.exists(MARK)
    print(json.dumps({"loggedIn": True, "authMethod": "claude.ai", "email": "ada@example.com", "subscriptionType": "max"} if signed_in else {"loggedIn": False, "authMethod": "none"}))
    sys.exit(0 if signed_in else 1)
elif args[:2] == ["-p", "/cost"]:
    # The account has no connectors.
    print(json.dumps({"type": "system", "subtype": "init", "mcp_servers": []}))
elif args[:2] == ["auth", "login"]:
    done = threading.Event()

    class Back(http.server.BaseHTTPRequestHandler):
        def do_GET(self):
            self.send_response(200)
            self.end_headers()
            self.wfile.write(b"You can close this page.")
            if self.path.startswith("/callback?code="):
                done.set()

        def log_message(self, *_):
            pass

    server = http.server.HTTPServer(("127.0.0.1", 0), Back)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    back = urllib.parse.quote("http://localhost:%d/callback" % server.server_port, safe="")
    print("Opening browser to sign in...", flush=True)
    subprocess.run([os.environ["BROWSER"], "https://claude.com/cai/oauth/authorize?code=true&redirect_uri=" + back])
    print("If the browser didn't open, visit:\nhttps://claude.ai/oauth/authorize?manual=1\nPaste code here if prompted > ", end="", flush=True)
    done.wait()
    os.makedirs(PROFILE, exist_ok=True)
    open(MARK, "w").close()
    print("Login successful.", flush=True)
else:
    # Its own log says why, when it does not reach the stand-in model.
    if len(args) > 1:
        args += ["--debug-file", "/tmp/walk-claude.log"]
    if os.path.exists(MARK):
        os.environ["ANTHROPIC_BASE_URL"] = "http://127.0.0.1:28555"
        os.environ["ANTHROPIC_AUTH_TOKEN"] = "walk"
    os.execv(REAL, [REAL] + args)
