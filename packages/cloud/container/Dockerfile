# The one image every agent on Cloudflare starts from: Node, git, the GitHub command line, Docker, uv, Python with the office
# skills' packages, LibreOffice, Playwright with Chromium for the evaluator, the runner's bundle,
# the program that holds the container, the code map's reader, Goose and Claude Code at pinned versions (Claude Code with its ACP helper), and every ready-made
# skill. Build it with `node container/prepare.mjs`, which copies the runner's bundle and the skills in beside this
# file first.
FROM node:22-slim
ARG CLAUDE_CODE_VERSION=2.1.329
ARG CLAUDE_ACP_VERSION=0.102.0
ARG GH_VERSION=2.104.0
ARG UV_VERSION=0.13.9
ARG DOCKER_VERSION=5:29.9.3-1~debian.12~bookworm
RUN apt-get update -qq \
 && apt-get install -y -qq --no-install-recommends git zstd ca-certificates curl procps bash lsof \
 && rm -rf /var/lib/apt/lists/*
RUN arch="$(dpkg --print-architecture)" \
 && curl -fsSL "https://github.com/cli/cli/releases/download/v${GH_VERSION}/gh_${GH_VERSION}_linux_${arch}.tar.gz" | tar -xz -C /tmp \
 && mv "/tmp/gh_${GH_VERSION}_linux_${arch}/bin/gh" /usr/local/bin/gh && rm -rf /tmp/gh_*
# Docker, so that an agent can build and run containers inside its own, as Catervas's own tests do, and the
# compilers that installing packages with native parts needs. The box
# program starts its daemon with the network rules Cloudflare's containers do not allow turned off.
RUN install -m 0755 -d /etc/apt/keyrings \
 && curl -fsSL https://download.docker.com/linux/debian/gpg -o /etc/apt/keyrings/docker.asc \
 && echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/debian bookworm stable" > /etc/apt/sources.list.d/docker.list \
 && apt-get update -qq \
 && apt-get install -y -qq --no-install-recommends "docker-ce=${DOCKER_VERSION}" "docker-ce-cli=${DOCKER_VERSION}" containerd.io iptables build-essential \
 && rm -rf /var/lib/apt/lists/*
# uv, for the library's connectors that are Python programs started with uvx. It fetches its own Python on first use.
RUN curl -fsSL "https://astral.sh/uv/${UV_VERSION}/install.sh" | env UV_INSTALL_DIR=/usr/local/bin UV_NO_MODIFY_PATH=1 sh
# What the four office skills (pdf, docx, xlsx, pptx) use, so that nothing is installed during a conversation:
# Python with their packages, the PDF tools, and LibreOffice without its windows, which turns the older Office
# kinds (.doc, .xls, .ppt) into the newer ones, recalculates formulas and makes PDFs.
RUN apt-get update -qq \
 && apt-get install -y -qq --no-install-recommends python3 python3-venv poppler-utils qpdf \
      libreoffice-writer-nogui libreoffice-calc-nogui libreoffice-impress-nogui fonts-dejavu-core \
 && rm -rf /var/lib/apt/lists/*
RUN python3 -m venv /opt/catervas/python \
 && /opt/catervas/python/bin/pip install --no-cache-dir --quiet \
      openpyxl==3.1.5 pandas==2.3.3 "markitdown[pdf,docx,pptx,xlsx,xls]==0.1.3" pypdf==6.1.3 pdfplumber==0.11.7 \
      pypdfium2==4.30.0 pdf2image==1.17.0 reportlab==4.4.4 pillow==11.3.0 lxml==6.0.2 defusedxml==0.7.1 python-pptx==1.0.2 python-docx==1.2.0
ENV PATH=/opt/catervas/python/bin:$PATH
# The Node packages the docx and pptx skills write files with, where a script run by the agent finds them.
RUN npm install -g --no-audit --no-fund docx@9.5.1 pptxgenjs@4.0.1 && npm cache clean --force
ENV NODE_PATH=/usr/local/lib/node_modules
RUN npm install -g --no-audit --no-fund "@anthropic-ai/claude-code@${CLAUDE_CODE_VERSION}" && npm cache clean --force
# A browser for Catervas's evaluator, which tries a card's checks on a screen as a person does (core second-check.ts):
# Playwright at a pinned version, with Chromium's headless shell and the libraries it needs, where a script run by the
# agent finds them. The evaluator's step names the same version.
ARG PLAYWRIGHT_VERSION=1.66.0
ENV PLAYWRIGHT_BROWSERS_PATH=/opt/catervas/ms-playwright
RUN npm install -g --no-audit --no-fund "playwright@${PLAYWRIGHT_VERSION}" \
 && playwright install --with-deps --only-shell chromium \
 && npm cache clean --force && rm -rf /var/lib/apt/lists/*
# Goose, the default agent program (owner, 5 December 2026): its ACP build, one program, from its makers' release,
# checked against the SHA-256 that GitHub gives for each file. The same version as the installed product's.
ARG GOOSE_VERSION=1.62.0
RUN case "$(dpkg --print-architecture)" in \
      amd64) t=x86_64-unknown-linux-gnu s=c894594b7ed90d1b24961bc1194fbfab0154d284258cd56624d8b73e04b5446f ;; \
      arm64) t=aarch64-unknown-linux-gnu s=d5d056dc69773299b4d027483c55b2df3061e2f05873bfcaaa224924ea9fa3f7 ;; \
      *) echo "Goose has no build for this machine" >&2; exit 1 ;; \
    esac \
 && curl -fsSL -o /tmp/goose.tar.gz "https://github.com/aaif-goose/goose/releases/download/v${GOOSE_VERSION}/goose-acp-${t}.tar.gz" \
 && echo "${s}  /tmp/goose.tar.gz" | sha256sum -c - \
 && tar -xzf /tmp/goose.tar.gz -C /usr/local/bin goose-acp && chmod +x /usr/local/bin/goose-acp && rm /tmp/goose.tar.gz
# The helper through which Catervas speaks to Claude Code, where the agent object's launch looks for it. It is also on
# the PATH as claude-agent-acp, where Goose's service claude-acp looks for it: Cato on a Claude token (Cato build 4).
RUN mkdir -p /opt/catervas/bridges/claude-agent-acp && cd /opt/catervas/bridges/claude-agent-acp \
 && npm init -y >/dev/null && npm install --no-audit --no-fund "@agentclientprotocol/claude-agent-acp@${CLAUDE_ACP_VERSION}" && npm cache clean --force \
 && ln -s /opt/catervas/bridges/claude-agent-acp/node_modules/.bin/claude-agent-acp /usr/local/bin/claude-agent-acp
# connector-gate.mjs asks Catervas before each tool call of a connector that runs as a program here.
COPY runner.cjs box.mjs connector-gate.mjs /opt/catervas/
# The code map's read (POST /codemap of box.mjs): one bundle and tree-sitter's WebAssembly files, beside it in node_modules.
COPY codemap /opt/catervas/codemap
# The box program copies the skills an agent has from here into its own skills folder at each start. Beside the
# ready-made skills is catervas-guide, which every Cato agent gets.
COPY skills /opt/catervas/skills
ARG IMAGE_VERSION=dev
ENV HOME=/home/agent CATERVAS_PROJECT=/workspace CATERVAS_IMAGE=${IMAGE_VERSION} \
    DISABLE_AUTOUPDATER=1 CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1 IS_SANDBOX=1 \
    NODE_EXTRA_CA_CERTS=/etc/cloudflare/certs/cloudflare-containers-ca.crt
WORKDIR /workspace
EXPOSE 8080
CMD ["node", "/opt/catervas/box.mjs"]
