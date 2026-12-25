#!/usr/bin/env bash
# Called only after approval. Never run downloaded shell code or replace system Node.js.
set -euo pipefail
source scripts/use-node.sh
case "$(uname -s)" in
  Linux) os=linux ;;
  Darwin) os=darwin ;;
  *) exit 1 ;;
esac
case "$(uname -m)" in
  x86_64) cpu=x64 ;;
  arm64|aarch64) cpu=arm64 ;;
  *) exit 1 ;;
esac
download() {
  if command -v curl >/dev/null; then
    curl -fsS --retry 2 "https://nodejs.org/dist/latest-v24.x/$1" -o "$1"
  else
    wget -q "https://nodejs.org/dist/latest-v24.x/$1" -O "$1"
  fi
}
mkdir -p "$(dirname "$node_home")"
tmp=$(mktemp -d "$node_home.XXXXXXXX")
trap 'rm -rf "$tmp"' EXIT
cd "$tmp"
download SHASUMS256.txt
grep -E "^[0-9a-f]{64}  node-v24[.][0-9]+[.][0-9]+-$os-$cpu[.]tar[.]gz$" SHASUMS256.txt > checksum
archive=$(awk '{print $2}' checksum)
download "$archive"
if command -v sha256sum >/dev/null; then
  sha256sum -c checksum
else
  shasum -a 256 -c checksum
fi
tar -xzf "$archive"
runtime=${archive%.tar.gz}
PATH="$tmp/$runtime/bin:$PATH" node_ready
if [ -e "$node_home" ]; then
  echo "A previous copy of Node.js exists at $node_home. Catervas left it in place." >&2
  exit 1
fi
mv "$runtime" "$node_home"
