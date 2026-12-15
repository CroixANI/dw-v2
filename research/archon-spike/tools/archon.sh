#!/bin/sh
# Runs Archon from a source checkout. Set ARCHON_SRC (checkout, `bun install` done) and,
# optionally, ARCHON_HOME. bun must be on PATH. Also put a symlink named `archon` to this
# file on PATH: repo-dag.ts and grill-form.ts call `archon`.
: "${ARCHON_SRC:?set ARCHON_SRC to the Archon checkout}"
export ARCHON_HOME="${ARCHON_HOME:-$HOME/.archon-spike}" ARCHON_TELEMETRY_DISABLED=1
export CLAUDE_BIN_PATH="${CLAUDE_BIN_PATH:-$(command -v claude)}"
exec bun --no-env-file "$ARCHON_SRC/packages/cli/src/cli.ts" "$@"
