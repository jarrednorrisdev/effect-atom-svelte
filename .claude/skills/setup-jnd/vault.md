# Setup jnd: a vault

A vault (a repo of notes synced with `sync.mjs --profile vault`) has no tracker, PRs, review or tests, so it needs three small files, not the coding set. The same rules hold: explore, present, confirm with Jarred, then write; **fill gaps only**.

## 1. Explore

- `CLAUDE.md` / `AGENTS.md`: the folders, page conventions, git rules and anything on shopping or prices already written there.
- `git remote -v` and the branch agents push to.
- Any method page for research or shopping in the wiki, and the country, currency and retailers it assumes.
- `docs/agents/`, and whether `.gitignore` ignores `.cache/`.

## 2. Present, confirm, write

Propose each file filled in from what you read, led by your recommendation, and write them once Jarred agrees. Leave out anything `CLAUDE.md` already says: every thread loads it, and a copy here goes stale.

`docs/agents/issue-tracker.md`:

```markdown
# Tracker and PRs

None: this repo is a vault. No tracker, no PRs, no review, no tests. Commit only the paths you changed, straight to `<branch>`, and push after each change without asking.
```

`docs/agents/root.md`:

```markdown
# The root thread

mode: vault

- **Status**: as `root`'s `vault.md` says; stale items from `node .claude/skills/tidy/check.mjs .`.
- **Root state file**: `.cache/root/state.md`, untracked.

## This machine

<anything specific to this machine, or "nothing yet">
```

`docs/agents/vault.md`:

```markdown
# The vault

Settings `capture`, `shop` and `tidy` read. Folders, page conventions and git: see `CLAUDE.md`.

## Shopping

- **Buyer**: <country>, prices in <currency>, from retailers that ship there.
- **New or second-hand**: <new only, unless Jarred says otherwise>.
- **Retailers and communities worth checking**: <from the method page, or "none yet">.
- **Method page**: <[[page]] holding the vault's own additions, or "none">.

## Tidy

- **Stale price**: checked more than <30> days ago.
```

Then add `.cache/` to `.gitignore` if it's missing, and the block below to whichever of `CLAUDE.md` / `AGENTS.md` exists:

```markdown
## Agent skills

The jnd skills read this vault's settings from `docs/agents/`: no tracker or PRs (`issue-tracker.md`), the root thread in vault mode (`root.md`), and shopping and tidy settings (`vault.md`). File notes and links with `capture`, research purchases with `shop`, health-check the vault with `tidy`.
```

Commit only those paths and push, as the vault's git rules say. Tell Jarred what was written.
