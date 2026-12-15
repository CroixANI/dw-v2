// Runs one child workflow per task: parallel where depends_on allows, each in its own
// worktree of the task's repo. State is saved so a resumed parent does not redo tasks.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

type Task = { id: string; repo: string; prompt: string; depends_on: string[] };
type Result = { status: 'ok' | 'failed' | 'skipped'; runId?: string; branch?: string; result?: unknown };

const tasks: Task[] = JSON.parse(process.env.INPUTS_TASKS!);
const repos: Record<string, string> = JSON.parse(process.env.INPUTS_REPOS!);
const child = process.env.INPUTS_CHILD!;
const source = process.cwd(); // the control repo holds the child workflow definitions
const stateFile = `${process.env.ARTIFACTS_DIR}/repo-dag.json`;
const state: Record<string, Result> = existsSync(stateFile)
  ? JSON.parse(readFileSync(stateFile, 'utf8'))
  : {};
const save = () => writeFileSync(stateFile, JSON.stringify(state, null, 2));

// Fail before any work on a bad graph.
const byId = new Map(tasks.map(t => [t.id, t]));
if (byId.size !== tasks.length) throw new Error('duplicate task id');
const visit = (id: string, path: string[]): void => {
  const t = byId.get(id);
  if (!t) throw new Error(`unknown dependency ${id}`);
  if (path.includes(id)) throw new Error(`cycle: ${[...path, id].join(' -> ')}`);
  if (!repos[t.repo]) throw new Error(`unknown repo ${t.repo}`);
  t.depends_on.forEach(d => visit(d, [...path, id]));
};
tasks.forEach(t => visit(t.id, []));

async function archon(args: string[]): Promise<any> {
  const p = Bun.spawn(['archon', ...args], { stdout: 'pipe', stderr: 'pipe' });
  const [out, err, code] = await Promise.all([
    new Response(p.stdout).text(),
    new Response(p.stderr).text(),
    p.exited,
  ]);
  if (code !== 0) throw new Error(`archon ${args[0]} ${args[1]} exited ${code}: ${out}${err}`);
  return JSON.parse(out.slice(out.indexOf('{')));
}

async function runTask(t: Task, deps: Result[]): Promise<Result> {
  const branch = `task/${process.env.WORKFLOW_ID?.slice(0, 8) ?? 'x'}-${t.id}`;
  let runId = state[t.id]?.runId;
  if (!runId) {
    // A same-repo dependency's branch is the starting point, so its commits are visible.
    const from = deps.find(d => d.branch && d.result &&
      (d.result as any).repo === t.repo)?.branch;
    const ack = await archon([
      'workflow', 'run', child, '--cwd', repos[t.repo]!, '--workflow-source', source,
      '--branch', branch, ...(from ? ['--from', from] : []),
      '--input', `task=${JSON.stringify(t)}`,
      '--input', `upstream=${JSON.stringify(deps.map(d => d.result))}`,
      '--detach', '--json', t.prompt,
    ]);
    runId = ack.runId as string;
    state[t.id] = { status: 'failed', runId, branch };
    save();
  }
  await archon(['workflow', 'wait', runId, '--json']);
  const r = await archon(['workflow', 'result', runId, '--project-of', runId, '--json']);
  const ok = r.status === 'completed';
  return { status: ok ? 'ok' : 'failed', runId, branch, result: r.result?.value };
}

const pending = new Map<string, Promise<Result>>();
function schedule(t: Task): Promise<Result> {
  let p = pending.get(t.id);
  if (!p) {
    p = (async () => {
      const deps = await Promise.all(t.depends_on.map(d => schedule(byId.get(d)!)));
      if (state[t.id]?.status === 'ok') return state[t.id]!;
      const res: Result = deps.every(d => d.status === 'ok')
        ? await runTask(t, deps).catch(e => {
            console.error(`${t.id}: ${e.message}`);
            return { ...state[t.id], status: 'failed' } as Result;
          })
        : { status: 'skipped' };
      state[t.id] = res;
      save();
      return res;
    })();
    pending.set(t.id, p);
  }
  return p;
}

await Promise.all(tasks.map(schedule));
console.log(JSON.stringify({
  outcome: tasks.every(t => state[t.id]?.status === 'ok') ? 'all_done' : 'some_failed',
  tasks: state,
}));
