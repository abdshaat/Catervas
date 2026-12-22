#!/bin/bash
# Makes a fresh Linux system like that of a person who uses Claude Code, for the walk of the desktop app.
# Runs as root. The real Claude Code is installed. Only its sign-in and the model behind it are stand-ins.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
person=ada
id $person >/dev/null 2>&1 || useradd -m -s /bin/bash $person
mkdir -p /opt/walk/real
cp "$here"/claude.py /usr/local/bin/claude
cp "$here"/model.py /opt/walk/model.py
chmod 755 /usr/local/bin/claude
# What a person's own shell often has: a greeting, and tools that only the shell knows.
printf '\necho "Welcome back, Ada"\nexport PATH="$HOME/tools:$PATH"\n' >> /home/$person/.bashrc

if [ "${REAL_CLAUDE:-yes}" = yes ]; then
  HOME=/opt/walk/real bash -c 'curl -fsSL https://claude.ai/install.sh | bash' >/dev/null
  chmod -R a+rX /opt/walk
  ls -l /opt/walk/real/.local/bin/claude
fi

# The stand-in for Anthropic's address, which only this Linux system sees.
cd /opt/walk
openssl req -x509 -newkey rsa:2048 -nodes -days 2 -keyout ca.key -out ca.pem -subj "/CN=Walk" 2>/dev/null
openssl req -newkey rsa:2048 -nodes -keyout model.key -out model.csr -subj "/CN=api.anthropic.com" 2>/dev/null
printf 'subjectAltName=DNS:api.anthropic.com\n' > names
openssl x509 -req -in model.csr -CA ca.pem -CAkey ca.key -CAcreateserial -days 2 -extfile names -out model.pem 2>/dev/null
chmod 644 ca.pem
grep -q api.anthropic.com /etc/hosts || echo "127.0.0.1 api.anthropic.com" >> /etc/hosts
echo prepared
