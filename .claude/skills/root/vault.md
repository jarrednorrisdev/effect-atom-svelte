# Root in a vault

A vault has no tracker, PRs, maps or capacity: the root is Jarred's front desk for his notes. It keeps its context small the same way, by sending anything bigger than a quick chore to its own thread.

**The root does:** status, Jarred's questions, quick captures and other chores of a few minutes, and launching a thread for anything longer (a shopping search, a tidy, a reorganisation).

## Status

Answer from the vault, not from memory, leading with what needs Jarred:

- **Open questions**: what the root's state file holds for him, then each `## Open questions` section in the wiki (`grep -rn "^## Open questions" wiki projects`).
- **Inbox**: each file in `inbox/`, one line each.
- **Stale items**: the counts and the worst few from `tidy`'s `check.mjs` (stale prices, expired sales, broken links, orphans).
- **Recent changes**: `git log --oneline -15`, grouped by topic.

Keep it to a few lines; give more when he asks.

## Chores and threads

A capture of a note or a link is a chore: do it here with `capture`. Anything longer gets its own thread with `t3_thread_launch`, titled `RESEARCH - <subject>` for a `shop` search and `TASK - <subject>` for anything else (subject in sentence case, a few words), on the project root (`workspaceStrategy: {"type":"root"}`: vault threads all commit to `main` in one checkout, each committing only its own paths), Opus on your own instance, `delegatedFrom` this thread, and a message naming the skill (`shop`, `tidy`, `capture`), what Jarred asked for in his words, his standing rules word for word, and: "Your parent is the root, `<your threadId>`. Send it any question only Jarred can answer. When your work is pushed, send it `Ready to settle: <title>` and end your turn. Give every `t3_thread_send` its own `clientRequestId`, `<vault>-<kind>-<n>`." Give Jarred the thread's link in one line.

A launched thread's question for Jarred reaches you: add it to the state file and put it to him with any others, in one numbered batch with a recommendation each, then forward each answer to the thread that asked with `t3_thread_send`, under a new `clientRequestId` per message (T3 drops a reused one silently). On `Ready to settle`, read the thread's last message to check it has stopped, settle it (`t3_thread_organize`, action `settle`), and tell Jarred in one line what it filed.

## Standing rules

When Jarred sets a rule for how work runs, record it in the state file until the vault's `CLAUDE.md` or `docs/agents/vault.md` holds it, and send it to every running thread.

## Handing over

Near 150k tokens of context, at a quiet moment: write `.cache/root/state.md` (untracked, under about 100 lines: this root's id, instance and model, running threads, questions waiting on Jarred, standing rules not yet in a doc), launch the successor on your own instance and model titled `WAYFINDER - Root (<date>)` with the message "You're the root, taking over from `<your id>`. Use the `root` skill, then read `.cache/root/state.md`.", rename yourself `<title> (old)` and end your turn. Forward anything that still reaches you to the new root.
