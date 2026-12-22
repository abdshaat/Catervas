#!/usr/bin/python3
"""Claude Code for the walk: the real program for everything but the sign-in, which needs a person.

The stand-in for `claude setup-token` does what Claude Code 2.1.354 does: it opens a page that comes back to a port of
this computer, prints a second link whose page shows a code, and prints a token at the end.
"""
import http.server, os, subprocess, sys, threading, time, urllib.parse

REAL = "/opt/walk/real/.local/bin/claude"
args = sys.argv[1:]
if args[:1] == ["--version"] and not os.path.exists(REAL):
    print("2.1.354 (Claude Code)")
elif args[:2] == ["auth", "status"]:
    sys.exit(0)
elif args[:1] == ["setup-token"]:
    token = "sk-ant-oat01-" + "walk" * 23 + "AA"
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
    print("\033[38;5;174mWelcome to Claude Code\033[39m", flush=True)
    subprocess.run([os.environ["BROWSER"], "https://claude.com/cai/oauth/authorize?code=true&redirect_uri=" + back])
    print("Browser didn't open? Use the URL below to sign in\n\nhttps://claude.ai/oauth/authorize?manual=1\n", flush=True)
    done.wait()
    print("\033[32mToken created\033[39m\n\n\033[33m" + token + "\033[39m\n", flush=True)
    time.sleep(1)
else:
    # Its own log says why, when it does not reach the stand-in model.
    if len(args) > 1:
        args += ["--debug-file", "/tmp/walk-claude.log"]
    os.execv(REAL, [REAL] + args)
