#!/bin/sh
# Usage: build.sh <archon source checkout> <ARCHON_HOME>
# Compiles the plugin and registers it by hand (a real release would use `archon plugin add`).
set -e
here=$(cd "$(dirname "$0")" && pwd); archon=$1; home=$2
build="$archon/packages/providers/spike-build"; mkdir -p "$build" "$home/plugins"
cp "$here/cli-provider.ts" "$build/"
for id in agy copilot; do
  exe="$home/plugins/archon-provider-$id"
  bun build --compile "$build/cli-provider.ts" --outfile "$exe" >/dev/null
  bun -e '
    const [exe, id, out] = process.argv.slice(1);
    const { connectProvider } = await import("@archon/provider-contract/plugin");
    const p = Bun.spawn([exe], { stdin: "pipe", stdout: "pipe" });
    const c = await connectProvider({ readable: p.stdout, writable: new WritableStream({
      write(b) { p.stdin.write(b); p.stdin.flush(); }, close() { p.stdin.end(); } }) });
    const sha256 = new Bun.CryptoHasher("sha256").update(await Bun.file(exe).arrayBuffer()).digest("hex");
    await Bun.write(out, JSON.stringify({ schemaVersion: 1, id: "local/" + id,
      manifest: { schemaVersion: 1, kind: "provider", name: id, description: "spike", executable: "archon-provider-" + id },
      tag: "local", commit: "0".repeat(40), installedAt: new Date().toISOString(),
      files: [{ path: "archon-provider-" + id, sha256 }], descriptor: c.descriptor }, null, 2));
    await c.close(); p.kill();
  ' "$exe" "$id" "$home/plugins/installed/local/$id/receipt.json"
done
