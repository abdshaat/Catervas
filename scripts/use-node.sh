# Sourced by the repository commands. Keep the user's other projects on their own Node.js.
node_home="$HOME/.local/share/catervas/node"
node_ready() {
  node -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 22 ? 0 : 1)' >/dev/null 2>&1
}
if ! node_ready && [ -x "$node_home/bin/node" ]; then
  export PATH="$node_home/bin:$PATH"
fi
