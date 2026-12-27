---
description: Catervas is released, and new versions come out often. This page lists what is tried with real agents and services, what is not tried yet and what comes later.
---

# Release status

Catervas is released. The first version, 0.1.0, came out on 3 December 2026, as open source under the MIT License. You install it from its repository on GitHub, as [Install Catervas](/guide/getting-started) explains.

New versions come out often. When one is out, a line at the top of the dashboard opens its release note and installs it with one press.

An automatic test suite runs the whole product against stand-ins for the agent programs, so that the tests need no account and no model. It runs on Linux, and it tests GitHub sign-in against a stand-in too. Other automatic tests check the installation and the desktop app on a Mac and on Windows. People also tried many features with real Claude Code and Codex agents on Linux.

The Gemini check used Antigravity CLI on Linux and a local service that simulated Google’s replies. The check did not use a live Google key.

## What is not tried with the real service yet

These parts ran only against stand-ins. A stand-in behaves the way the service's own documentation describes:

- **Discord** and **Slack** ran against stand-ins, not against the real services.
- **Voice typing** ran in a real browser with stand-ins for the speech services, but not with a real voice.
- **macOS** is not fully tried. The automatic tests on a Mac use a stand-in agent, without a real account or model.

## What comes later

- More agent programs beyond Claude Code, Codex and Gemini.
- More than one user account.

If something does not work for you, please tell us in [Catervas's issues on GitHub](https://github.com/abdshaat/Catervas/issues).
