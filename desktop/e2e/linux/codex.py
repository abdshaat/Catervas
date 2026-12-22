#!/usr/bin/python3
"""Codex for the pictures of the start page: found, not signed in, and with a sign-in page that waits."""
import sys, time

args = sys.argv[1:]
if args[:1] == ["--version"]:
    print("codex-cli 0.177.4")
elif args[:2] == ["login", "status"]:
    sys.exit(1)
elif args[:1] == ["login"]:
    print("Starting local login server\nhttps://auth.openai.com/oauth/authorize?redirect_uri=http%3A%2F%2Flocalhost%3A1455%2Fauth%2Fcallback \n", file=sys.stderr, flush=True)
    time.sleep(600)
