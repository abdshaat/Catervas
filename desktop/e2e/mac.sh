#!/bin/bash
# The stand-ins of e2e/linux/prepare.sh for the walk on a Mac of GitHub: the sign-in and the model behind the real
# Claude Code. It changes the computer's list of hosts, so it is only for a computer that is thrown away.
set -euo pipefail
[ "${CI:-}" = true ] || { echo "Only for a computer of GitHub."; exit 1; }
here=$(cd "$(dirname "$0")" && pwd)
sudo mkdir -p /opt/walk/real /usr/local/bin
sudo chown -R "$(id -un)" /opt/walk
HOME=/opt/walk/real bash -c 'curl -fsSL https://claude.ai/install.sh | bash' >/dev/null
sed 's#/usr/bin/python3#/usr/bin/env python3#' "$here/linux/claude.py" | sudo tee /usr/local/bin/claude >/dev/null
sudo chmod 755 /usr/local/bin/claude
cd /opt/walk
cp "$here/linux/model.py" .
openssl req -x509 -newkey rsa:2048 -nodes -days 2 -keyout ca.key -out ca.pem -subj "/CN=Walk" 2>/dev/null
openssl req -newkey rsa:2048 -nodes -keyout model.key -out model.csr -subj "/CN=api.anthropic.com" 2>/dev/null
printf 'subjectAltName=DNS:api.anthropic.com\n' > names
openssl x509 -req -in model.csr -CA ca.pem -CAkey ca.key -CAcreateserial -days 2 -extfile names -out model.pem 2>/dev/null
echo "127.0.0.1 api.anthropic.com" | sudo tee -a /etc/hosts >/dev/null
sudo sh -c 'nohup python3 /opt/walk/model.py >/opt/walk/model.log 2>&1 &'
sleep 2
curl -s --cacert ca.pem -X POST -d '{}' https://api.anthropic.com/v1/messages
