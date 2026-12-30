---
title: "Where agents run: on your computer or in Docker"
description: What an agent on your computer can read, what a Docker container keeps apart, and how to choose between the two for Claude Code and Codex.
---

# Where agents run

Claude Code and Codex can run directly on your computer or in a Docker container. [Gemini](/guide/signing-in#gemini-on-this-computer) runs only **On this computer**.

**Catervas recommends a container.** When you make an agent, **In a container** comes first and has the mark **Recommended**. Catervas shows it this way wherever Docker runs and the agent program can run in a container. You can still choose **On this computer**, and Catervas remembers if you chose it last time.

Warning: Choose **On this computer** only for agents that you trust. Agents on this computer are not separated from each other or from your own files. Each agent can read what the others keep, and your own files too.

## On this computer

The agent runs as an ordinary program under your user account. It starts at once and can use the programs and tools that you already have. Its settings, sign-ins and folders are separate from every other agent's.

Configuration makes that separation, not a sandbox. A local agent runs as you. As a result, it is not separated from your own files or from the other agents on this computer. An agent that misbehaves can search for and read your files, Catervas's files or another agent's files. Use this mode only for agents that you trust.

Local agents also share your computer's network. Two agents that each start a server on port 3000 will collide.

## In a container

The agent runs inside its own Docker container, a closed space with its own files and its own network. It does not see your personal files, Catervas's own files or the folders of your other agents. Catervas keeps its files outside the container, so the files stay safe when Catervas rebuilds the container.

The agent's home folder is also outside the container. So its settings, its skills and its Claude sign-in stay when you stop the agent or when Catervas makes a new container for it. See [An agent in a container](/guide/signing-in#an-agent-in-a-container).

An agent in a container has a **Container** section in its Settings. In that section, you can limit how much memory and processor time the agent can use. You can also see what it uses now.

Containers still share your computer's operating system kernel. As a result, a container is a much stronger wall than local mode, but not a perfect one. Use this mode for agents that run code that you did not review.

### What a container does not stop

- **The network.** The agent can use the internet. It can also reach devices on your home or office network, and services on your computer that listen to other devices.
- **Work inside the container.** An approval is a question about what the agent program wants to do. A program that already runs in the container, such as a script that you allowed, can change the agent's own files and use the network without another question.
- **The agent's own sign-ins.** The agent can use each account that you connect to it, so a program in its container can use the account too.
- **The other agents of its workspace.** They share pages and other artifacts, and they can give each other work. When an agent in a container gives work to an agent on your computer, Catervas asks you first, whatever the approval setting is. An agent in a container also cannot say what an agent on your computer does in a job. The weekly job that looks for faults that repeat gives the threads of an agent in a container only to an agent in a container. An agent on your computer also reads the pages and guides that an agent in a container wrote. So put an agent that works with untrusted code in a workspace of its own.
- **Helper programs.** Some agent programs need a small helper program. Catervas downloads a fixed version and compares it with a known checksum. When that download is not available, `npm` installs the same version, and then Catervas does not compare the checksum itself.

## Side by side

| Risk | On this computer | In a container |
| --- | --- | --- |
| One agent's connections, skills or GitHub sign-in appearing in another | Prevented | Prevented |
| One agent's settings or memory leaking into another by accident | Prevented | Prevented |
| An agent reading Catervas's saved keys, or another agent's secrets, on purpose | Not prevented | Prevented |
| An agent reading your personal files | Not prevented | Prevented, except folders you share with it |
| An agent using all the memory or processor | Not prevented | Prevented after you set a limit in **Container**. The number of its processes always has a limit |
| One agent reaching another over the network | Not prevented | Prevented, except through a port that you or an agent opened to other devices |

## The dashboard itself

The dashboard only listens to your own computer, so other devices cannot open it. It also checks where each request comes from, so a web page open in your browser cannot control your agents.

On Linux and in WSL, Catervas also refuses the other users of the same computer. Its data folder is closed to them on each system.

Warning: Do not share a new dashboard link. It works once, and the first browser that opens it can use the dashboard.

Catervas keeps your saved keys and sign-ins encrypted. It decrypts them only at the moment that one agent needs them.
