// Option B: the Grill runs outside Archon. It asks with `claude -p`, serves the questions
// page for as many rounds as Claude needs, then answers the workflow's single wait.
// Usage: bun grill-outside.ts <run-id>   (needs `archon` and `claude`; run from the control repo)
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

const runId = process.argv[2]!;
// v0.19 takes the id as an argument; the 0.20 line takes --run. Both report v0.19.0 today.
const resumeArgs = (id: string) =>
  Bun.spawnSync(['archon', '--help']).stdout.toString().includes('workflow resume <run-id>')
    ? [id]
    : ['--run', id];
const run = (cmd: string[], cwd?: string) => {
  const p = Bun.spawnSync(cmd, { cwd });
  if (p.exitCode !== 0) throw new Error(p.stdout.toString() + p.stderr.toString());
  const out = p.stdout.toString();
  return out.slice(out.indexOf('{'));
};
const { item } = JSON.parse(run(['archon', 'workflow', 'attention', runId, '--json']));
if (!item.message.startsWith('GRILL ')) throw new Error('run is not waiting for a Grill');
const stateFile = `${item.run.context.artifactsDir}/grill.json`;

const schema = {
  type: 'object',
  properties: {
    outcome: { type: 'string', enum: ['need_answers', 'ready'] },
    questions: {
      type: 'array',
      items: { type: 'object', properties: { id: { type: 'string' }, text: { type: 'string' } }, required: ['id', 'text'] },
    },
    spec: { type: 'string' },
  },
  required: ['outcome', 'questions', 'spec'],
};
type Turn = { outcome: string; questions: { id: string; text: string }[]; spec: string };
type State = { sessionId: string; turn: Turn; history: unknown[] };
const ask = (prompt: string, sessionId?: string): { sessionId: string; turn: Turn } => {
  const r = JSON.parse(run(['claude', '-p', prompt, '--model', 'haiku', '--output-format', 'json',
    '--json-schema', JSON.stringify(schema), ...(sessionId ? ['--resume', sessionId] : [])],
    item.run.context.workingPath));
  return { sessionId: r.session_id, turn: r.structured_output };
};

// State is saved after every round, so restarting this script continues the same interview.
let state: State = existsSync(stateFile)
  ? JSON.parse(readFileSync(stateFile, 'utf8'))
  : { ...ask(`You are collecting requirements for: ${item.message.slice(6)}
Return outcome=need_answers with 2 short questions. After they are answered, return
outcome=ready, questions=[] and a one-sentence spec.`), history: [] };
const save = () => writeFileSync(stateFile, JSON.stringify(state, null, 2));
save();

const esc = (s: string) => s.replace(/[&<>"]/g, c => `&#${c.charCodeAt(0)};`);
const page = () => `<!doctype html><meta charset="utf-8"><title>Grill</title><form method="post">
${state.turn.questions.map(q => `<p><label>${esc(q.text)}<br><textarea name="${esc(q.id)}" rows="3" cols="80" required></textarea></label></p>`).join('')}
<button>Submit</button></form>`;
const html = (body: string) => new Response(body, { headers: { 'content-type': 'text/html' } });

const server = Bun.serve({
  hostname: '127.0.0.1',
  port: Number(process.env.PORT ?? 0),
  idleTimeout: 120,
  async fetch(req) {
    if (req.method !== 'POST') return html(page());
    const answers = Object.fromEntries(await req.formData());
    state.history.push({ questions: state.turn.questions, answers });
    state = { ...state, ...ask(`Answers: ${JSON.stringify(answers)}`, state.sessionId) };
    save();
    if (state.turn.outcome !== 'ready') return html(page());
    run(['archon', 'workflow', 'answer', '--ref', item.ref, '--text',
      JSON.stringify({ spec: state.turn.spec, history: state.history }), '--json']);
    setTimeout(async () => {
      server.stop();
      // Not needed while `archon serve` is running: it continues answered runs itself.
      await Bun.spawn(['archon', 'workflow', 'resume', ...resumeArgs(runId)], { stdout: 'inherit', stderr: 'inherit' }).exited;
    }, 200);
    return html('All answers received. The workflow is continuing.');
  },
});
console.log(`Answer at http://127.0.0.1:${server.port}/`);
