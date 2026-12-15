// Spike sketch: one Archon provider plugin for headless CLIs. The executable name picks
// the CLI: archon-provider-agy (tested) or archon-provider-copilot (NOT tested: no CLI here).
import { basename } from 'node:path';
import {
  serveProvider,
  providerPluginDescriptorSchema,
  PROVIDER_PLUGIN_PROTOCOL,
} from '@archon/provider-contract/plugin';

type Provider = ReturnType<Parameters<typeof serveProvider>[0]['create']>;
type Options = Parameters<Provider['sendQuery']>[3];
type Turn = { ok: boolean; text: string; structured?: unknown; sessionId?: string; evidence?: string };

const id = basename(process.execPath).includes('copilot') ? 'copilot' : 'agy';

const clis: Record<string, { args(p: string, resume?: string, o?: Options): string[]; parse(out: string): Turn }> = {
  agy: {
    args: (p, resume, o) => [
      'agy', '-p', p, '--output-format', 'json', '--mode', 'accept-edits',
      ...(o?.model ? ['--model', o.model] : []),
      ...(resume ? ['--conversation', resume] : []),
      ...(o?.outputFormat ? ['--json-schema', JSON.stringify(o.outputFormat.schema)] : []),
    ],
    parse: out => {
      const r = JSON.parse(out.slice(out.indexOf('{')));
      return {
        ok: r.status === 'SUCCESS',
        text: r.response ?? '',
        structured: r.structured_output,
        sessionId: r.conversation_id,
        evidence: r.status,
      };
    },
  },
  copilot: {
    // No schema flag: ask for bare JSON and let Archon validate and re-ask.
    args: (p, resume, o) => [
      'copilot', '-p',
      o?.outputFormat
        ? `${p}\n\nReply with ONLY a JSON object matching this schema:\n${JSON.stringify(o.outputFormat.schema)}`
        : p,
      '--output-format=json', '--allow-all-tools',
      ...(o?.model ? ['--model', o.model] : []),
      ...(resume ? [`--resume=${resume}`] : []),
    ],
    // Event names are assumed; confirm against real `copilot` output.
    parse: out => {
      const events = out.split('\n').filter(l => l.startsWith('{')).map(l => JSON.parse(l));
      const text = events.filter(e => e.type === 'assistant.message').at(-1)?.data?.content ?? '';
      const done = events.find(e => e.type === 'result');
      let structured: unknown;
      try {
        structured = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1));
      } catch {
        // Left undefined: Archon treats the node as failing its output_format.
      }
      return { ok: (done?.exitCode ?? 0) === 0 && text !== '', text, structured, sessionId: done?.sessionId };
    },
  },
};

const descriptor = providerPluginDescriptorSchema.parse({
  protocol: PROVIDER_PLUGIN_PROTOCOL,
  id,
  displayName: id === 'agy' ? 'Antigravity CLI' : 'GitHub Copilot CLI',
  version: '0.0.1',
  credentials: { kind: 'static', specs: [] },
  configSchema: { type: 'object', properties: { model: { type: 'string' } }, additionalProperties: false },
  capabilities: {
    backgroundWork: 'unobserved', sessionResume: true, mcp: false, hooks: false, skills: false,
    plugins: false, agents: false, toolRestrictions: false,
    structuredOutput: id === 'agy' ? 'enforced' : 'best-effort',
    ...(id === 'copilot' ? { structuredOutputCorrection: 'same-session' } : {}),
    requiresAllPropertiesRequired: false, envInjection: true, costControl: false,
    costReporting: false, effortControl: false, fallbackModel: false, sandbox: false,
    settingSources: false, nativeTools: false, containerExec: false,
  },
});

const create = (): Provider => ({
  getType: () => id,
  getCapabilities: () => descriptor.capabilities,
  checkCredential: async () => ({ state: 'not_checked' }),
  listModels: async () => ({ state: 'unsupported' }),
  async *sendQuery(prompt, cwd, resume, options): ReturnType<Provider['sendQuery']> {
    const cli = clis[id]!;
    const proc = Bun.spawn(cli.args(prompt, resume, options), {
      cwd,
      env: { ...process.env, ...options?.env },
      stdin: 'ignore',
      stdout: 'pipe',
      stderr: 'pipe',
      signal: options?.abortSignal,
    });
    const [out, err, code] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);
    if (options?.abortSignal?.aborted) return;
    let turn: Turn;
    try {
      turn = cli.parse(out);
    } catch {
      turn = { ok: false, text: '', evidence: `exit ${code}: ${err.slice(0, 500)}` };
    }
    if (turn.text) yield { type: 'agent_message_chunk', text: turn.text };
    yield {
      type: 'result',
      sessionId: turn.sessionId,
      text: turn.text,
      ...(turn.structured !== undefined ? { structuredOutput: turn.structured } : {}),
      ...(turn.ok && code === 0
        ? {}
        : { isError: true, failure: { class: 'unknown', evidence: turn.evidence ?? `exit ${code}` } }),
    };
    yield { type: 'settled' };
  },
});

await serveProvider({ descriptor, create });
