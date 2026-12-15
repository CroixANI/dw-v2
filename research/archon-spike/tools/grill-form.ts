// Local web form for an Archon attention wait whose message is a JSON list of questions.
// Usage: bun grill-form.ts <run-id>   (needs `archon` on PATH; run from the target repo)
const runId = process.argv[2]!;
// v0.19 takes the id as an argument; the 0.20 line takes --run. Both report v0.19.0 today.
const resumeArgs = (id: string) =>
  Bun.spawnSync(['archon', '--help']).stdout.toString().includes('workflow resume <run-id>')
    ? [id]
    : ['--run', id];
const archon = (args: string[]) => {
  const p = Bun.spawnSync(['archon', ...args]);
  if (p.exitCode !== 0) throw new Error(p.stdout.toString() + p.stderr.toString());
  return p.stdout.toString();
};

const out = archon(['workflow', 'attention', runId, '--json']);
const { item } = JSON.parse(out.slice(out.indexOf('{')));
const questions: { id: string; text: string }[] = JSON.parse(item.message);
const esc = (s: string) => s.replace(/[&<>"]/g, c => `&#${c.charCodeAt(0)};`);
const page = `<!doctype html><meta charset="utf-8"><title>Grill</title><form method="post">
${questions.map(q => `<p><label>${esc(q.text)}<br><textarea name="${esc(q.id)}" rows="3" cols="80" required></textarea></label></p>`).join('')}
<button>Submit</button></form>`;

const server = Bun.serve({
  hostname: '127.0.0.1',
  port: Number(process.env.PORT ?? 0),
  async fetch(req) {
    if (req.method !== 'POST') return new Response(page, { headers: { 'content-type': 'text/html' } });
    const answers = Object.fromEntries(await req.formData());
    archon(['workflow', 'answer', '--ref', item.ref, '--text', JSON.stringify(answers)]);
    setTimeout(async () => {
      server.stop();
      await Bun.spawn(['archon', 'workflow', 'resume', ...resumeArgs(runId)], {
        stdout: 'inherit',
        stderr: 'inherit',
      }).exited;
    }, 200);
    return new Response('Saved. The workflow is continuing; watch the terminal.');
  },
});
console.log(`Answer at http://127.0.0.1:${server.port}/`);
