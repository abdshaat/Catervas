#!/bin/bash
# The stand-ins of e2e/linux/prepare.sh for the walk on a Mac of GitHub: the sign-in and the model behind the real
# Claude Code. It puts programs in the computer's own folders, so it is only for a computer that is thrown away.
set -euo pipefail
[ "${CI:-}" = true ] || { echo "Only for a computer of GitHub."; exit 1; }
here=$(cd "$(dirname "$0")" && pwd)
sudo mkdir -p /opt/walk/real /usr/local/bin
sudo chown -R "$(id -un)" /opt/walk
HOME=/opt/walk/real bash -c 'curl -fsSL https://claude.ai/install.sh | bash' >/dev/null
sed 's#/usr/bin/python3#/usr/bin/env python3#' "$here/linux/claude.py" | sudo tee /usr/local/bin/claude >/dev/null
sudo chmod 755 /usr/local/bin/claude
cp "$here/linux/model.py" "$here/linux/service.py" /opt/walk/
