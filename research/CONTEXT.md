# Context: deterministic workflows for headless AI coding agents

This file summarizes the earlier research and decisions (2026-12-14..15). Use it as the input for
the OpenSpec requirements of option C. The detailed evidence is in `archon-spike/SPIKE.md`.

## Goal

Describe coding workflows (for example Collect Requirements → Grill → Split → Implement →
Review ⇄ Implement → confirm → Pull Request → E2E → Monitor → Cleanup) as YAML, and run them
deterministically. A program, not an LLM, decides the transitions. LLM harnesses run individual
blocks. The priority is the ability to write custom blocks and workflows and to support many
harnesses, not the engine itself.

## Decisions made

1. **Orchestrator = a program the developer runs locally.** It is not an LLM harness. Each harness
   (Claude Code, Copilot CLI, Antigravity) runs one block and returns JSON that is checked against a
   schema. The JSON carries an `outcome` enum, and the outcome selects the next step.
2. **Determinism is partial, and that is accepted.** The graph, the inputs and the output validation
   are deterministic. The content the LLMs produce is not.
3. **Block contract:** `run(step_config, run_state) -> { outcome, outputs, artifacts }`. Each run has
   its own folder (state, an event log and artifacts) plus SQLite. A block learns what happened
   earlier from that state and those artifacts, not from the agent's memory.
4. **Engine: Archon** (https://github.com/coleam00/Archon), **pinned to v0.19.0**, with no fork.
   See SPIKE.md for evidence.
   - 0.20 (not released yet) removes `approval:` and `interactive:` loops. Their replacements are
     `wait: { attention, form: approval }` plus `cancel:`, and a `loop_group` whose last node is
     `wait: attention`. Prefer the new forms, so the upgrade stays cheap.
   - Provider plugins must be rebuilt for 0.20, because the protocol changes from 6 to 8.
5. **Option C (chosen):** an interactive Claude Code session is the front door.
   - The skill `implement-feature` runs Grill as an ordinary chat. These steps may be
     non-deterministic.
   - It then writes `spec.json`, validated against a schema, which is the contract.
   - It starts the deterministic `build` workflow in the background:
     `archon workflow run build-c --input-file spec=spec.json --detach --json "<title>"`.
     This returns a run id.
   - Progress: `archon workflow get|wait <id>`.
   - The first node of the workflow validates the spec again, and fails before any model runs.
   - The skill must stay thin: grill → spec → launch → report. It must never implement or fix
     anything itself.
6. **Human in the loop happens in two places only:** Grill (the chat) and a yes/no before creating
   the PR. The user answers the yes/no in their own terminal; `archon workflow attention <id>`
   prints the command.
7. **Parallelism:** Split outputs tasks shaped like
   `{id, repo, depends_on, goal}`. Backend and frontend live in separate repositories. Independent
   tasks run in parallel, each in its own git worktree, and the results are then joined.
   - Archon's native `fan_out` stays within one repo and has no `depends_on`, so this needs our
     cross-repo scheduler: `sandbox-be/.archon/scripts/repo-dag.ts`, prototyped as a `script:` node.
8. **Harnesses:**
   - Claude Code is required: `claude -p --output-format json --json-schema`; `--resume`.
   - Antigravity: `agy -p --json-schema`. A provider plugin was prototyped and worked end to end.
   - Copilot CLI: `copilot -p --output-format=json`, with no json-schema flag, so validate and retry.
     Only a sketch exists; it was never run.
9. **Do what code can do in code, not with an agent:** PR, E2E, Monitor and Cleanup are `bash` or
   `script` nodes.

## Known open issues / risks (from the spike)

- The yes/no gate is not enforced. The chat session has a shell and could answer the gate itself.
  Add a Claude Code deny rule on `archon workflow respond` and `archon workflow answer`.
- Archon does not record the Grill chat (transcript, cost). `spec.json` must carry everything the
  build needs.
- `repo-dag.ts` does not yet retry failed tasks on resume, and does not merge several dependency
  branches in the same repo. It was tested only with script tasks, never with a real Claude
  implement⇄review loop inside each task.
- The `implement-feature` skill (`archon-spike/tools/skill/implement-feature/SKILL.md`) is only an
  example. It was never installed and never run as a skill.
- Archon changes very fast. Keep the real logic in scripts and prompts rather than in engine YAML.

## Files in `archon-spike/`

- `SPIKE.md`: the full evaluation, with each criterion, its evidence and the reproduction steps.
- `sandbox-be/.archon/workflows/*.yaml`: example workflows. Option C uses `build-c.yaml`.
  The cross-repo example is `multi-repo.yaml`; its repo paths are placeholders.
- `sandbox-be/.archon/scripts/`: `repo-dag.ts` (the cross-repo scheduler) and `diff-stats.ts`
  (an example of a custom block).
- `tools/`:
  - `archon.sh`: runs Archon from a source checkout.
  - `grill-form.ts` and `grill-outside.ts`: the web-form Grill (options A and B), now a fallback.
  - `providers/cli-provider.ts`: the agy and Copilot provider plugin.
  - `skill/implement-feature/SKILL.md`.
