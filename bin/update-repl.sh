#!/usr/bin/env bash
#
# Build zisp for wasm32-freestanding and copy the module and its loader
# into static/repl/, which the /repl page loads.
#
#   bin/update-repl.sh                      # zisp checkout at ~/workspace/zig/zisp
#   ZISP_DIR=/path/to/zisp bin/update-repl.sh

set -euo pipefail

SITE="$(cd "$(dirname "$0")/.." && pwd)"
ZISP_DIR="${ZISP_DIR:-$HOME/workspace/zig/zisp}"

[[ -f "$ZISP_DIR/build.zig" ]] || { echo "error: no zisp checkout at $ZISP_DIR" >&2; exit 1; }

echo "==> Building zisp.wasm in $ZISP_DIR"
(cd "$ZISP_DIR" && zig build wasm)

mkdir -p "$SITE/static/repl"
cp "$ZISP_DIR/zig-out/web/zisp.wasm" "$ZISP_DIR/zig-out/web/zisp.js" "$SITE/static/repl/"

echo "==> Copied zisp.wasm and zisp.js to static/repl/"
ls -l "$SITE/static/repl/zisp.wasm" "$SITE/static/repl/zisp.js"
