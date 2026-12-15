# Spike: Archon as the engine for deterministic coding-agent workflows

## Recommendation: GO. Adopt Archon with three named extensions

Do not write an own engine. YAML graphs, loops, structured-output branching, durable human waits,
dynamic fan-out, worktrees and resume all worked in real runs. State lives locally, in SQLite plus
a per-run folder. A program drives every transition.

Extensions to own (all outside the engine, no fork). Since Grill moved to the chat session
([option C](#020-and-grill-options)), the web form is no longer needed:

| Extension | Why | Spike code |
|---|---|---|
| Cross-repo task scheduler (`script:` node) | Native `fan_out` stays in one repo and has no `depends_on` between items | [repo-dag.ts](sandbox-be/.archon/scripts/repo-dag.ts), 91 lines |
| Front-door skill for Grill | Requirements are collected in an ordinary Claude Code chat | [SKILL.md](tools/skill/implement-feature/SKILL.md) |
| Provider plugins for `agy` and Copilot | Neither ships with Archon | [cli-provider.ts](tools/providers/cli-provider.ts), 121 lines |

Conditions:

- **Pin release `v0.19.0`** (this replaces the first advice to start from 0.20, which is not
  released). Archon moves very fast, so upgrade deliberately. See
  [0.20 and Grill options](#020-and-grill-options).
- The first tests below ran on `dev` commit `23689ce` (the unreleased 0.20 line, although it reports
  version 0.19.0). They were rerun on `v0.19.0` afterwards.
- Keep real logic in scripts and prompts, not in engine-specific YAML, so switching stays affordable.

The main cost of this choice: Archon is a large, fast-changing product (server, web console,
SDLC packs), much more than the engine needed here.

## Results

"Run" means a real run on this machine. "Source/docs" means read, not executed.

| # | Criterion | Verdict | Evidence |
|---|---|---|---|
| 1 | `implement → review → loop back (max N) → bash`, branch decided by structured JSON | **Pass** | Run. [impl-review.yaml](sandbox-be/.archon/workflows/impl-review.yaml) with Claude (haiku): `changes_requested`, loop back, `approved`, bash. Reported cost $0.0075. Limit: [max-n.yaml](sandbox-be/.archon/workflows/max-n.yaml) failed with `exceeded max iterations (2)` and skipped the next node |
| 2 | Dynamic fan-out, per-repo worktrees, parallel, `depends_on`, join | **Partial natively, pass with extension** | Run. Native: [native-fanout.yaml](sandbox-be/.archon/workflows/native-fanout.yaml), 3 items known only at run time, 3 worktrees, identical start and end seconds, joined in item order. Cross-repo: not native. Source: `packages/workflows/src/child-isolation.ts` passes the parent's `codebaseId` to every child worktree, and `fanOutConfigSchema` (`schemas/workflow-node.ts`) has only `items`, `as`, `max_parallel`, `join`. [multi-repo.yaml](sandbox-be/.archon/workflows/multi-repo.yaml) ran 4 tasks over 2 repos in the right order |
| 3 | Yes/no gate and looping multi-question form | **Pass** (form UI is ours) | Run. [gates.yaml](sandbox-be/.archon/workflows/gates.yaml): Claude asked 2 questions, answers posted to the local form, Claude returned `ready` with a spec, approval gate, `workflow answer --choose approve`, final node ran. Form was submitted with `curl`, not clicked in a browser. The reject branch was not run |
| 4 | Own block / node type | **Pass for blocks, fail for new node types** | Run. [diff-stats.ts](sandbox-be/.archon/scripts/diff-stats.ts) + [diff-stats.yaml](sandbox-be/.archon/workflows/diff-stats.yaml), composed by [use-block.yaml](sandbox-be/.archon/workflows/use-block.yaml) via `include:`; `when:` branched on its outcome. Source: node kinds are a fixed set in `packages/workflows/src/schemas/`, I found no registry |
| 5 | Resume after killing the process | **Pass** | Run. `kill -9` during iteration 2 of a loop ([resume-test.yaml](sandbox-be/.archon/workflows/resume-test.yaml)), then `workflow resume --run <id>`: earlier node and iteration 1 did not rerun, iteration 2 reran from its start. `kill -9` of the multi-repo run: resume reattached to the same child run IDs, no duplicate tasks |
| 6 | Copilot CLI and Antigravity providers | **agy pass, Copilot sketch only** | Run. Plugin registered, [agy-provider.yaml](sandbox-be/.archon/workflows/agy-provider.yaml) returned `{"outcome":"yes"}` from real `agy` and took the matching branch. Copilot CLI is not installed here: it compiles and passes the plugin handshake, but its event parsing is a guess |

## Things that will matter when building the real workflows

**Claude provider.** It drives the Claude Agent SDK, not `claude -p --json-schema`. With
`CLAUDE_BIN_PATH` set, it used the local `claude` and its existing login; no API key was needed.

**Cross-repo scheduler, known gaps** (fix before real use):

- A failed task is not retried on resume: the script reattaches to the failed child run.
- The node succeeds with `outcome: some_failed`, so a `when:` must check it.
- A task with several same-repo dependencies starts from only one of their branches. Nothing merges them.
- A child's pause or cost does not show up on the parent run. Keep human gates in the parent.
- Other repos see a dependency's result JSON, not its files.
- The child tasks in the spike were plain scripts, not Claude. The Claude loop and the scheduler
  were proven separately, not together.
- Repo paths are passed in as an absolute-path map.

**Engine behaviour that surprised me:**

- `with:` on a script node rejects object literals; pass a JSON string.
- Do not quote `$node.output.x` in `bash:`: Archon already quotes it. Assign to a variable first.
- `$ARGUMENTS`-style inputs reach scripts as `INPUTS_*` environment variables.
- A foreground run exits when it pauses on a question. After answering, run `workflow resume`, or keep
  `archon serve` or `workflow wake` running.
- A loop body may pause only on its last node.
- Worktrees with local commits are kept after a run. Clean up with `archon isolation list` / `cleanup`.
- 22 bundled, deprecated SDLC workflows show up in `workflow list`.

**Providers.** A plugin is a separate executable speaking JSON-RPC over stdio
(`serveProvider` from `@archon/provider-contract`). The package is not on npm yet, so build inside a
checkout. I registered it by writing the receipt by hand ([build.sh](tools/providers/build.sh)); a
real one installs with `archon plugin add owner/repo` from a GitHub release. The agy sketch does not
stream, record tokens or map failure types, and I did not run the conformance suite. It uses
`--mode accept-edits`; whether that is enough for headless shell commands is untested. The Copilot
sketch passes `--allow-all-tools`, which needs a decision before real use. Archon used to bundle a
Copilot provider and removed it, so its git history is a better starting point than my guess.

## Core example

```yaml
name: impl-review
provider: claude
model: haiku
nodes:
  - id: cycle
    loop_group:
      max_iterations: 3
      until_bash: 'o=$review.output.outcome; [ "$o" = approved ]'
      nodes:
        - id: implement
          prompt: |
            <task>. Reviewer feedback: $LOOP_PREV.review.output.feedback
          output_format:
            type: object
            properties:
              outcome: { type: string, enum: [done, blocked] }
              summary: { type: string }
            required: [outcome, summary]
        - id: review
          depends_on: [implement]
          context: fresh
          allowed_tools: [Read, Bash]
          prompt: <review rules>
          output_format:
            type: object
            properties:
              outcome: { type: string, enum: [approved, changes_requested] }
              feedback: { type: string }
            required: [outcome, feedback]
  - id: finish
    depends_on: [cycle]
    bash: |
      v=$cycle.output.outcome; echo "verdict=$v"
```

## Reproducing

Workflows and scripts are committed in [sandbox-be](sandbox-be) (the "control repo");
[sandbox-fe](sandbox-fe) is the second target. Neither has a remote. Nothing was pushed.

```bash
git clone https://github.com/coleam00/Archon /path/to/archon && git -C /path/to/archon checkout v0.19.0 && (cd /path/to/archon && bun install)
```

```bash
export ARCHON_SRC=/path/to/archon; mkdir -p ~/.archon-spike && echo 'defaultAssistant: claude' > ~/.archon-spike/config.yaml; ln -s "$PWD/tools/archon.sh" /usr/local/bin/archon
```

```bash
cd sandbox-be && archon workflow run impl-review --branch try-1 "go"
```

`tools/archon.sh` is a tidied version of the launcher used in the runs; only `validate` was run through it.
The spike used Bun 1.4.5. The repo paths in `multi-repo.yaml` are absolute. The spike's Archon
checkout and worktrees were in a temporary folder; if it is gone, run `git worktree prune` in both
sandbox repos.

## Sources

- Docs in the checkout: `packages/docs-web/src/content/docs/reference/workflow-language.md`
  (fan-out, waits, resume), `guides/loop-nodes.md`, `guides/approval-nodes.md`,
  `guides/publishing-plugins.md`, `contributing/adding-a-community-provider.mdx`,
  `upgrading/0-20.md`
- License: MIT

## 0.20 and Grill options

### Recommendation

- **Version: pin `v0.19.0`.** It is the newest release (2026-12-10); there is no 0.20 tag yet.
- **Grill: option C**, an interactive Claude Code session as the front door: a skill runs the Grill
  as chat, writes `spec.json` and starts the `build` workflow. No web form. Option B is the
  fallback if a web form or a non-Claude front door is needed later.

### What 0.20 removes

The first version of this file was misleading: 0.20 removes old pause styles, not the ability to
pause. Nothing the spike used is removed.

| Removed in 0.20 | Replacement | In v0.19.0 |
|---|---|---|
| `approval:` node, with `on_reject`, `decisions`, `capture_response` | `wait: { attention, form: approval }` plus a `cancel:` node for reject | works, deprecated |
| `interactive:` in `loop:` / `loop_group:`, with `gate_message`, `$LOOP_USER_INPUT` | `loop_group` whose last body node is a `wait: attention` | works, deprecated |
| Prose `until:` loop signal | `until_bash` or `until_field` | works, deprecated |

`wait:` (attention forms, event, time), `loop:` and `loop_group:` stay. Source:
`upgrading/0-20.md`. Run: on `23689ce` a workflow with `approval:` fails to load with
"'approval' was removed in 0.20"; on v0.19.0 it validates with deprecation warnings.

### Ways to wake a paused run

| Signal | v0.19.0 | `23689ce` | Tested |
|---|---|---|---|
| CLI answer to an attention wait | `workflow answer --ref` | `workflow answer --ref` | run, both |
| HTTP `POST /api/attention/answer` | yes | yes | run, both |
| CLI signal to `wait: event` | `workflow signal <run> --event … --occurrence …` | `workflow signal --ref …` | run, both |
| HTTP signal to `wait: event` | `POST /api/workflows/runs/{runId}/signal` with `{event, occurrence, payload}` | `POST /api/wait/signal` with `{ref, data?}` | not run, docs |
| Plain file in the run folder | not a wake-up signal | not a wake-up signal | docs |
| Webhooks | Archon has trigger bindings that start runs | same | not examined |

Use an attention wait, not an event wait: it needs no deadline. Do not write into Archon's SQLite;
put files in the run's artifacts folder and send the result as the answer text.

Other differences on upgrade: `resume` and `abandon` take `<run-id>` on v0.19.0 and `--run <run-id>`
on the 0.20 line, and provider plugins must be rebuilt (protocol 6 to 8).

### Grill options A and B

Both ran end to end on both versions with real Claude (haiku), through the local form, including
the yes/no gate before PR (approve under A, reject under B). The forms were submitted by a script,
not clicked in a browser.

| | A: `grill` workflow, then `build` workflow | B: one workflow, Grill outside |
|---|---|---|
| Files | [grill-only.yaml](sandbox-be/.archon/workflows/grill-only.yaml), [build-from-spec.yaml](sandbox-be/.archon/workflows/build-from-spec.yaml), [grill-form.ts](tools/grill-form.ts) | [wait-for-grill.yaml](sandbox-be/.archon/workflows/wait-for-grill.yaml), [grill-outside.ts](tools/grill-outside.ts) |
| Chaining | Automatic: the last grill node runs `workflow run build-from-spec --input-file spec=… --detach`. Starting it by hand works the same way | One run |
| Grill rounds | Each round is a separate pause; `grill-form.ts` serves one round and exits, so it needs a loop around it | One page stays up for all rounds |
| Round state and resume | Archon | Ours: session id and history in `grill.json` in the run's artifacts |
| Cost and transcripts of the Grill | Recorded by Archon | Not recorded by Archon |
| Tied to Archon | Yes | Only the final answer |

A and B both keep a form of ours. B beats A on user experience (one page for all rounds, one run);
it still needs a launcher and error handling, and restarting it from saved state was not tested.

### Option C: interactive session as the front door (recommended)

The Grill is a normal chat, so it may be non-deterministic. Determinism starts at the handover: the
first node of the workflow has an `output_format` schema, and Archon rejects a bad `spec.json`
before any model runs. Files: [SKILL.md](tools/skill/implement-feature/SKILL.md) (an example, not
installed), [build-c.yaml](sandbox-be/.archon/workflows/build-c.yaml).

Run on v0.19.0 and `23689ce`, with the commands typed from this Claude Code session and its full
environment:

```bash
archon workflow run build-c --input-file spec=spec.json --detach --json "Greeting CLI"
```

- **Start:** there is no `--param`. Use `--input name=value` or `--input-file name=path`, declared
  under `inputs:`. A script node reads `process.env.INPUTS_SPEC`; a prompt can use `$INPUTS.spec`
  or an earlier node's `$spec.output`.
- **Detached:** yes. It returned `{"ok": true, "runId": …}` in about 8 s (worktree setup) while
  the run was still `pending`, and the run carried on. The Claude node inside it worked.
- **Bad spec:** `{"title":"broken"}` failed the first node with `output_contract`, naming the
  missing fields; the 4 later nodes were skipped.
- **Status:** `workflow get <id> [--json]`, `workflow wait <id> --json --timeout <s>` (exit 0:
  finished or needs an answer; 3: still running), `workflow runs`, `workflow attention <id>`,
  `workflow logs <id> --follow`.

**The yes/no gate, typed by you in your terminal.** `workflow attention <id>` prints the exact
command. On the 0.20 line (`23689ce`):

```bash
archon workflow answer --ref <run-id>:<occurrence> --choose approve
```

```bash
archon workflow resume --run <run-id>
```

The second command is not needed while `archon serve` is running. On v0.19.0 one command does both:

```bash
archon workflow respond <run-id> approve --occurrence <occurrence>
```

Use `reject` to stop. Approve was tested this way on both versions; reject was tested under B.

**Limits of C:**

- Nothing stops the chat session from answering the gate itself: it has a shell. The skill tells it
  not to, which is an instruction, not a guarantee. A Claude Code deny rule on the answer commands
  would be a stronger guard, though command patterns can be worked around. I did not add one.
- Archon does not record the Grill's transcript or cost, and cannot resume it. `spec.json` is the
  only handover, so anything the build needs must be in it.
- The skill was not installed or run as a skill; I ran its commands.

### Rerun of the first tests on v0.19.0

Passed: loop with structured output, loop limit, custom block via `include:`, same-repo fan-out,
cross-repo scheduler, kill and resume mid-loop and mid fan-out, the `agy` plugin (rebuilt against
v0.19.0). One difference: v0.19.0 rejects the plugin's `not_checked` credential answer and logs
warnings; the run still succeeds. All runs were from source checkouts, not a Homebrew or binary
install.
