#!/bin/bash
# Makes a fresh Linux system like that of a person who uses Claude Code, for the walk of the desktop app.
# Runs as root. The real Claude Code is installed. Only its sign-in and the model behind it are stand-ins.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
person=ada
id $person >/dev/null 2>&1 || useradd -m -s /bin/bash $person
mkdir -p /opt/walk/real
cp "$here"/claude.py /usr/local/bin/claude
cp "$here"/model.py "$here"/service.py /opt/walk/
chmod 755 /usr/local/bin/claude
# What a person's own shell often has: a greeting, and tools that only the shell knows.
printf '\necho "Welcome back, Ada"\nexport PATH="$HOME/tools:$PATH"\n' >> /home/$person/.bashrc

if [ "${REAL_CLAUDE:-yes}" = yes ]; then
  HOME=/opt/walk/real bash -c 'curl -fsSL https://claude.ai/install.sh | bash' >/dev/null
  chmod -R a+rX /opt/walk
  ls -l /opt/walk/real/.local/bin/claude
fi

echo prepared
