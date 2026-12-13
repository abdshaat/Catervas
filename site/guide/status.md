---
description: Catervas 0.1.0 was released on 3 December 2026. This page lists what is tried with real agents and services, what is not tried yet and what comes later.
---

# Release status

Catervas is released. Version 0.1.0 came out on 3 December 2026, as open source under the MIT License. You install it from its repository on GitHub, as [Install Catervas](/guide/getting-started) explains.

An automatic test suite runs the whole product against stand-ins for the agent programs, so that the tests need no account and no model. People also tried many features with real Claude Code and Codex agents on Linux.

## What is not tried with the real service yet

These parts ran only against stand-ins. A stand-in behaves the way the service's own documentation describes:

- **GitHub sign-in** did not run against GitHub itself yet.
- **Discord** and **Slack** ran against stand-ins, not against the real services.
- **Voice typing** ran in a real browser with stand-ins for the speech services, but not with a real voice.
- **macOS** is not fully tried. All tests so far ran on Linux.
- **Hermes** follows its documentation, but it did not run through Catervas yet. **OpenClaw** is in the list, but it cannot run yet, because it runs as a background service that needs a connection of its own.

## Catervas in the cloud

A version of Catervas in the cloud is in testing with invited people only. Nobody can sign up for it yet. The version on your own computer does not need it. Like the version on your computer, it provides no AI model: each workspace uses its own model key or your own sign-in.

## What comes later

- Catervas on npm, so that one command installs it. Until then, you install it from the repository.
- More than one user account.

If something does not work for you, please tell us in [Catervas's issues on GitHub](https://github.com/ashaat-catervas/Catervas/issues).
