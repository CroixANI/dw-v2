// Custom block: counts files changed against a base ref. Plain script, JSON on stdout.
const base = process.env.INPUTS_BASE!;
const out = Bun.spawnSync(['git', 'diff', '--name-only', base]).stdout.toString().trim();
const files = out ? out.split('\n') : [];
console.log(JSON.stringify({ outcome: files.length ? 'changed' : 'clean', files }));
