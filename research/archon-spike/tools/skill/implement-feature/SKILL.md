---
name: implement-feature
description: Collect requirements for a feature in chat, write spec.json, and start the Archon build workflow. Use when the user asks to implement a feature end to end.
---

1. Grill: ask the user about the feature, a few questions at a time, until you can write
   acceptance criteria that can be checked. This is an ordinary conversation.
2. Write `spec.json` with exactly these fields: `title` (string), `summary` (string),
   `acceptance` (array of strings, at least one). Show it and get the user's OK.
3. Start the build from the target repo and keep the `runId` it prints:

   `archon workflow run build-c --input-file spec=spec.json --detach --json "<title>"`

4. To report progress, run `archon workflow wait <runId> --json --timeout 1800` in the background.
   Exit 0 means the run finished or needs an answer; exit 3 means it is still running.
   `archon workflow get <runId>` shows each node.
5. When the run asks a question (for example whether to create the PR), show the user the output of
   `archon workflow attention <runId>` and ask them to run the answer command in their own terminal.
   Without `archon serve`, a `workflow answer` also needs `archon workflow resume <runId>`
   (`--run <runId>` on the 0.20 line). Never answer it yourself, by CLI or by API.
