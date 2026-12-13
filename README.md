# doc-harness

A document-driven vibecoding harness CLI (`dh`) and agent skill bundle. It enforces your project's policies, glossary, and change lifecycle through a single zero-runtime-dependency ESM bundle (`tooling/doc-harness/dh.mjs`) and 7 agent skills.

Related documentation: [Implementation Plan](docs/plan.md), [Layout & CLI Contract](docs/spec/layout.md), [Lifecycle Contract](docs/spec/lifecycle.md), [Rule Message Contract](docs/spec/rules.md), [Config & Manifest Contract](docs/spec/config.md), [Agent Adapter Contract](docs/spec/adapters.md), [Codex Live Run Guide](e2e/agent-run.md), [Codex Live Run Record](e2e/agent-runs/codex-2026-12-12/README.md).

## What It Is

`doc-harness` is a language-agnostic, document-driven vibecoding harness. Any project can commit the single `tooling/doc-harness/dh.mjs` bundle (zero runtime `node_modules` dependencies) alongside its documentation, skills, and adapters to enforce consistent rules from policy decisions through implementation, documentation sync, and merge gating.

- **7 skills (`.agents/skills/dh-*/SKILL.md`)**: `dh-run`, `dh-change`, `dh-decide`, `dh-implement`, `dh-sync-docs`, `dh-check`, `dh-close`.
- **Policy, glossary, and change lifecycle**: Manages policy drafts (`초안` — draft) inside a change (`docs/changes/<id>/`) → human decisions and approval (`승인` — approved, pinning `rulesHash`) → TDD implementation (`policy:KEY` references in code and tests) → promotion to enforced (`시행` — enforced, moved under `docs/policies/**`) and retirement (`retired`) when closing a change ([docs/spec/lifecycle.md](docs/spec/lifecycle.md)).
- **70 check rules + optional stack adapter**: 63 core check rules (28 policy, 15 lifecycle, 14 glossary, 6 other) + 7 `doctor` items = 70 lines total (`dh rules` output). Rules for the optional `ts-pnpm` stack adapter (`ts-missing-term`) are kept separate in `stackRules` so they never mix with the 63 core rules or the 70-line `dh rules` output ([docs/spec/rules.md](docs/spec/rules.md)).
- **All 3 agent adapters installed together**: Always installs adapters for Claude Code, Codex CLI, and Gemini CLI side by side. `AGENTS.md` and `.agents/skills/` are the single source of truth for rules and skills, while agent-specific configs (`.claude/`, `.codex/`, `.gemini/`, `CLAUDE.md`) act as thin wiring layers ([docs/spec/adapters.md](docs/spec/adapters.md)).
- **Final enforcement**: Agent hooks act as in-session guardrails; final enforcement is handled by the exact same `dh check` running in local `lefthook` (pre-commit / pre-push) and GitHub Actions CI (`check` / `gate` jobs).

## Requirements

### Runtime Environment (Installed Projects)

- **Node.js**: `22` or later (verified by `doctor-node-version`).
- **git**: Required for working-tree listing, base branch (`baseRef`) diffs, and worktree support.
- **lefthook**: Required to activate local git hooks (verified locally with `2.3.1`). In environments without `lefthook` (such as sandboxes), `dh check` still passes and emits only a `doctor-git-hooks` warning (fails only under `doctor --strict`).

### Source Repository Development & Build Environment

- **Node.js**: `^22.18.0 || >=23.6.0` (supports running `node scripts/*.ts` and `node e2e/run.ts` with native type stripping and no extra flags).
- **pnpm**: `10.32.1` (pinned via `packageManager`).
- **git**: Required for build commit injection (`sourceCommit`) and running tests.
- **lefthook**: Required for full `DH_E2E_REQUIRE_LEFTHOOK=1 pnpm e2e` verification.

### Supported Platforms

- **macOS, Linux**: Supported.
- **Windows**: Unsupported and unverified. In particular, shell-based agent hook commands do not support Windows ([Limitations and Unverified Items](#limitations-and-unverified-items)).

## Build and Init

### Source Repository Build and Verification

```sh
pnpm install
pnpm build
pnpm check
DH_E2E_REQUIRE_LEFTHOOK=1 pnpm e2e
```

- `pnpm install` runs `scripts/gen-embedded.ts` via the `prepare` script (replacing `postinstall`) to generate embedded modules. It does not run during consumer npm package installations.
- `pnpm build` produces the single zero-runtime-dependency ESM bundle `dist/dh.mjs`.
- `pnpm check` runs code generation, typechecking, linting, format checking, unit tests (with coverage), build, standalone bundle smoke (`smoke`), and offline isolated `npm pack` install smoke (`pack-smoke`) in one pass.
- `DH_E2E_REQUIRE_LEFTHOOK=1 pnpm e2e` builds `dist/dh.mjs` and runs an isolated copy through all phases `3-1` through `3-13` (lifecycle, merge gate, hooks, bare remote / detached HEAD CI conditions, worktrees, lefthook, live `ts-pnpm` toolchain, and installable CLI `npm pack`/`init`/`upgrade`).

### Using the Installable CLI (npm / npx)

Without cloning or building the source repository, you can initialize new projects (`init`) and upgrade existing installations (`upgrade`) with the npm package `@yangga/doc-harness` (MIT license, [LICENSE](LICENSE), current `package.json` version `0.1.0`).

```sh
# One-off execution (npx)
npx @yangga/doc-harness init <dir> [--stack none|ts-pnpm] [--owner @handle]
npx @yangga/doc-harness@latest upgrade

# Global install and running the binary (doc-harness)
npm i -g @yangga/doc-harness
doc-harness --version
doc-harness init <dir> [--stack none|ts-pnpm] [--owner @handle]
doc-harness upgrade
```

- **Automated release from the source repository (`.github/workflows/release.yml`):** Runs on pushes to `main` (and manual `workflow_dispatch` targeting `main`; any ref other than `refs/heads/main` is blocked) and serializes runs via `concurrency` (`release-main`, `cancel-in-progress: false`). After the `build` job completes `pnpm check`, `DH_E2E_REQUIRE_LEFTHOOK=1 pnpm e2e`, `npm pack`, and artifact SHA-256 verification, an isolated `publish` job re-verifies cross-hashes and exact `dh.mjs.sha256` equality. It then queries the public npm registry unauthenticated (`NODE_AUTH_TOKEN` unset, `--userconfig=/dev/null`) to check whether the current `package.json` version is already published. Only when unpublished (`E404`) does it publish using the GitHub repository secret `NPM_TOKEN` via `npm publish --provenance --access public` (`--tag next` for prereleases) and create the `v<version>` GitHub Release (attaching `dh.mjs`, `dh.mjs.sha256`, and the tarball — skipping an already-published release, or updating assets and publishing an existing draft release with `--target` set to the current commit). If the version is already published on npm, it cleanly skips both npm publish and the already-published `v<version>` GitHub Release without altering existing assets — even if `NPM_TOKEN` is unset or expired. However, if an abnormal mismatch occurs (the version is already on npm, yet the `v<version>` GitHub Release is missing or still a draft), it aborts with an error instead of creating or overwriting a past release with artifacts from the current commit. To publish a new version, bump `version` in `package.json` (SemVer 2.0.0 without build metadata `+`) and merge to `main`.

### Installing into a New Project (`init`)

```sh
# Installable CLI (recommended)
npx @yangga/doc-harness init <dir> [--stack none|ts-pnpm] [--owner @handle]
# Or after global install:
doc-harness init <dir> [--stack none|ts-pnpm] [--owner @handle]

# Running a local source repository build directly
node dist/dh.mjs init <dir> [--stack none|ts-pnpm] [--owner @handle]
```

- `--stack` defaults to `none`. Pass `--stack ts-pnpm` to scaffold a TypeScript + pnpm project.
- Passing `--owner @handle` also generates `.github/CODEOWNERS` for protected paths (including 8 additional stack-protected paths when `--stack ts-pnpm` is selected).
- **Refusal conditions** (on violation, exits with code `1` without modifying disk; an unknown `--stack` value exits with code `2`):
  - Any target path that `init` needs to write already exists (including case-insensitive collisions, symlinks, broken symlinks, and parent/child path conflicts). Existing `README.md` and `LICENSE` files are allowed because `init` does not write them.
  - The target directory is nested inside another git repository, inside `.git/`, or inside a bare repository (also refused if `.git` is a symlink).
  - `.gitignore` is a symlink, a directory, or a case variant, or already contains the `# >>> doc-harness >>>` ~ `# <<< doc-harness <<<` marker block (if a regular `.gitignore` file lacks the marker block, existing bytes are preserved and the marker block is appended at the end).
  - The `--owner` handle format is invalid.
- If the target directory is not yet a git repository, `init` runs `git init -b main`, but **does not create an automatic commit**.

### Invocation Convention After Install

The installable CLI (`doc-harness`, `npx @yangga/doc-harness`) is used for initializing new projects (`init`) and upgrading existing ones (`upgrade`). Installed projects do not install a global `dh` command in `PATH`; all everyday commands in skills, docs, `lefthook.yml`, CI, and terminals run from the repository root using the full vendored bundle invocation string ([docs/spec/layout.md](docs/spec/layout.md#호출-문자열)):

```sh
node tooling/doc-harness/dh.mjs <command>
```

## Post-Install Setup

1. **Run `pnpm install` first if you chose `--stack ts-pnpm`**
   - Run `pnpm install` before the initial commit and commit `pnpm-lock.yaml` (required for `pnpm install --frozen-lockfile` in the CI workflow).
   - **`.prettierignore` root-execution prerequisite**: The Prettier CLI reads `.prettierignore` relative to the current working directory (`cwd`). Running `prettier` directly from a subdirectory bypasses the root `.prettierignore`, which can alter GFM table column padding in a policy's `## 규칙` (rules section) and break `rulesHash` (`policy-body-changed`) or single-line `registry.json` serialization. Always run `pnpm format` / `pnpm format:check` from the repository root, or explicitly pass `--ignore-path <repo-root>/.prettierignore` to protect `/docs/policies`, `/docs/draft-policies`, `/docs/changes`, `*.md`, and harness/adapter paths (`/tooling/doc-harness`, `/.agents/skills`, `/.claude`, `/.codex`, `/.gemini`) ([docs/spec/config.md](docs/spec/config.md#ts-pnpm-prettierignore-보호-계약-및-루트-실행-전제)).

2. **Run initial checks and create the first commit**

   ```sh
   node tooling/doc-harness/dh.mjs doctor
   node tooling/doc-harness/dh.mjs check
   git add -A
   git commit -m "chore: initial doc-harness setup"
   ```

3. **Run `lefthook install` once per clone**

   ```sh
   lefthook install
   ```

   - If you checked out the repository under `core.symlinks=false` and the `.claude/skills/dh-*` symlinks were materialized as regular files, run `node tooling/doc-harness/dh.mjs doctor --fix` to create directory copies, then run the following to hide them from working-tree status:

   ```sh
   git update-index --skip-worktree .claude/skills/dh-run .claude/skills/dh-change .claude/skills/dh-decide .claude/skills/dh-implement .claude/skills/dh-sync-docs .claude/skills/dh-check .claude/skills/dh-close
   ```

4. **Configure GitHub branch protection and `CODEOWNERS`**
   - In GitHub repository settings, enable branch protection on the base branch (`main`, or `config.baseRef`) and require **both the `check` and `gate` status checks** from `.github/workflows/check.yml`.
   - Review `.github/CODEOWNERS` generated by `init --owner @handle` (or add it manually if omitted) and require code owner reviews for changes to protected paths.

## Agent Trust Setup

Agent hooks are a secondary safety net. Even before trust approval, `lefthook` and CI block violations using the exact same `dh check` ([docs/spec/adapters.md](docs/spec/adapters.md#신뢰-조건)).

### Codex CLI (`0.172.0`, Live-Verified)

- Reads `AGENTS.md` (32 KiB limit, verified by `doctor-agents-size`) and `.agents/skills/` directly.
- For `.codex/hooks.json` hooks to run, Codex requires **project trust (`trust_level = "trusted"`)** and **per-hash approval of the hook definition**.
  - When you first open an interactive session (`codex`) in the project, the `Hooks need review` prompt appears. Choosing `2. Trust all and continue` writes `[hooks.state."..."] trusted_hash = "sha256:..."` to `~/.codex/config.toml`.
  - The trust hash covers only the contents of `.codex/hooks.json`, not `tooling/doc-harness/dh.mjs`. Upgrading the harness bundle does not require re-approval as long as `.codex/hooks.json` stays unchanged.
- Trust flags (`--trust --dangerously-bypass-hook-trust`) and session-resume procedures for non-interactive/headless execution (`codex exec`) are pinned in [e2e/agent-run.md](e2e/agent-run.md).
- When an exception is needed to edit protected paths, edit them manually as a human or start the session with `DH_ALLOW_PROTECTED=1`.

### Claude Code (Docs-Based, Not Live-Verified)

- Reads standing instructions via the `@AGENTS.md` import line and the Claude-specific line (`사람에게 물을 때는 AskUserQuestion 을 쓴다.`, meaning "Use `AskUserQuestion` when asking a human.") in `CLAUDE.md`.
  - **`CLAUDE.md` leading plain-text placement rule** (`2026-12-12` owner decision `item 53` `e2105`): From line 1 until both required lines (`@AGENTS.md` and `사람에게 물을 때는 AskUserQuestion 을 쓴다.`) appear, only blank lines, column-0 plain ATX headings (`# ...`), and the two required lines are permitted. UTF-8 BOM is not stripped, and a GFM table delimiter (containing `|` or `:`) or same-paragraph Setext underline (`=`/`-`) immediately following a required line is rejected. Everything below the two required lines can be written freely ([docs/spec/adapters.md](docs/spec/adapters.md#필수-내용-doctor-adapter-missing)).
- Skills are linked via relative symlinks `.claude/skills/dh-*` → `../../.agents/skills/dh-*` (in `core.symlinks=false` environments, `doctor --fix` restores embedded directory copies; follow the `git update-index --skip-worktree` step above).
- Hooks are defined in `.claude/settings.json` with no separate trust prompt. On protected-path edits, `guard` returns JSON with `permissionDecision: "ask"` to prompt for confirmation (treated as deny in headless `-p` mode). Personal overrides belong in `.claude/settings.local.json`, which is listed in `.gitignore`.

### Gemini CLI (Docs-Based, Not Live-Verified)

- `.gemini/settings.json` configures `context.fileName: ["AGENTS.md", "GEMINI.md"]` and hooks (`BeforeTool`/`AfterTool`/`AfterAgent`, timeout in milliseconds), and Gemini CLI reads `.agents/skills/` directly.
- When Gemini CLI's **Folder Trust** feature is enabled, project settings and skills are ignored until you trust the project directory, so approve folder trust on first launch (the official doc `docs/cli/trusted-folders.md` describes it as disabled by default, whereas the official schema defaults `security.folderTrust.enabled` to `true` — [docs/spec/adapters.md](docs/spec/adapters.md#gemini-cli-2026-12-06-오너-결정-3)).
- When an exception is needed to edit protected paths, edit them manually as a human or start the session with `DH_ALLOW_PROTECTED=1`.

## Command Reference

### Exit Codes

- **Common (all commands except `hook`)**: `0` pass (also `0` when `doctor` emits warnings only; `--strict` exits `1`), `1` rule violation or refusal condition (exits without modifying disk), `2` usage error or internal error.
- **`hook` exception**: `0` pass (or Claude `guard` `ask`), `2` block (protected path or violation), `1` usage or internal error (non-blocking).

### All CLI Commands

Run project installation (`init`) and harness upgrades (`upgrade`) via the installable CLI (`doc-harness` or `npx @yangga/doc-harness`, or `node dist/dh.mjs` from a local build). Inside an installed project, run all everyday commands via `node tooling/doc-harness/dh.mjs <command>`.

| Command | Description |
| --- | --- |
| `doc-harness init <dir> [--stack none\|ts-pnpm] [--owner @handle]` (or `npx @yangga/doc-harness init ...`, `node dist/dh.mjs init ...`) | Install harness files, bundle, and adapters into a new project (does not commit) |
| `doc-harness upgrade [<dir>] [--dry-run] [--allow-downgrade]` (or `npx @yangga/doc-harness@latest upgrade`) | Atomically replace harness-owned files, bundle, `.claude/skills/dh-*`, and `manifest.json` in an existing project (preserves `stack`, blocks downgrades by default, does not commit; [docs/spec/lifecycle.md](docs/spec/lifecycle.md#upgrade-의-동작과-거부-조건)) |
| `node tooling/doc-harness/dh.mjs check [--fast] [--gate merge]` | Run all 63 core checks (without `--fast`: `doctor`, `selftest`, and all `config.checks`; with `--fast`: `fast: true` checks only; `--gate merge` blocks open changes) |
| `node tooling/doc-harness/dh.mjs doctor [--fix] [--strict]` | Check Node version, harness-owned files, required adapters, `AGENTS.md` size, and git hooks (`--fix` repairs harness files; `--strict` fails on warnings too) |
| `node tooling/doc-harness/dh.mjs selftest [--on-disk]` | Self-test bundle-layer 63-rule coverage + project-layer probes (`--on-disk` runs the real process in a temporary git repository) |
| `node tooling/doc-harness/dh.mjs domain add <CODE> <folder> --name <name>` | Add a domain to `registry.json` and create `docs/glossary/<folder>.md` |
| `node tooling/doc-harness/dh.mjs change new <slug> --title <title>` | Create the 4-file change folder under `docs/changes/YYYY-MM-DD-<slug>/` |
| `node tooling/doc-harness/dh.mjs change status [<id>]` | List open changes or print policy, retirement, and drop status for a specific change |
| `node tooling/doc-harness/dh.mjs change close <id> [--dry-run]` | Promote approved + implemented policies, delete unimplemented drafts/approvals, retire `retires` entries and rewrite references, archive the change under `archive/` (`--dry-run` previews without modifying disk) |
| `node tooling/doc-harness/dh.mjs change retire <id> <KEY> [--superseded-by <KEY>]` | Register an enforced (`시행`) policy in the open change's `retires` list (pass `--superseded-by` when replacing it with a new key) |
| `node tooling/doc-harness/dh.mjs policy new <DOMAIN> <name> --title <title> --change <id>` | Issue the next sequential key, create 3 files under `docs/draft-policies/`, and register it as `초안` (draft) |
| `node tooling/doc-harness/dh.mjs policy decide <KEY> --decision <decision> --decider <decider> --reason <reason> [--question <number>]` | Record a decision row and remove the specified question number (allowed on `초안` (draft) and `승인` (approved) only; rejects AI deciders) |
| `node tooling/doc-harness/dh.mjs policy approve <KEY>` | Transition `초안` (draft) → `승인` (approved) (records approval date and `rulesHash`; validates open questions, placeholders, and sections) |
| `node tooling/doc-harness/dh.mjs policy reopen <KEY>` | Revert `승인` (approved) → `초안` (draft) (clears approval date and `rulesHash`) |
| `node tooling/doc-harness/dh.mjs policy drop <KEY> --reason <reason>` | Immediately delete the 3 files of a `초안` (draft) or `승인` (approved) policy and record `retired`, `change.json` `dropped`, and `decisions.md` |
| `node tooling/doc-harness/dh.mjs policy amend <KEY> --decider <decider> --reason <reason>` | Record a meaning-preserving wording edit in the rules section (`## 규칙`) of an `승인` (approved) or `시행` (enforced) policy and recompute `rulesHash` |
| `node tooling/doc-harness/dh.mjs policy rekey <OLD> [<NEW>] --change <id>` | Renumber a `초안` (draft) or `승인` (approved) policy key in an open change to resolve parallel-branch key collisions |
| `node tooling/doc-harness/dh.mjs stack ts-pnpm <glossary\|selftest>` | `ts-pnpm` stack command (`glossary`: checks `ts-missing-term`; `selftest`: verifies 3 baselines + 5 forbidden patterns in an isolated copy) |
| `node tooling/doc-harness/dh.mjs hook <guard\|after-edit\|stop> --agent <claude\|codex\|gemini>` | Agent hook entry point (reads stdin JSON) |
| `node tooling/doc-harness/dh.mjs rules` | Print 63 core check rules + 7 `doctor` items = 70 lines total |
| `node tooling/doc-harness/dh.mjs --version` | Option: print a single `<version> <sourceCommit>` line injected at build time |

### Policy Decision and Edit Rules Summary

- **`policy decide` is allowed only on `초안` (draft) and `승인` (approved)**: Running `policy decide` on a `시행` (enforced) policy is rejected with exit code `1` (`2026-12-07` owner decision `e918`).
- **Meaning-preserving typo or wording edits**: After polishing the wording in the `## 규칙` (rules section) of an `승인` (approved) or `시행` (enforced) policy, run `node tooling/doc-harness/dh.mjs policy amend <KEY> --decider <decider> --reason <reason>` to record the amendment and update `rulesHash`.
- **Changing the rule of an enforced (`시행`) policy**: Do not overwrite it in place — **replace it with a new policy key** (`2026-12-06` owner decision 4 `e760`). Open a new change and run `policy new` → decide/approve/TDD implementation → `change retire <id> <OLD> --superseded-by <NEW>` → `change close <id>`.

## Workflow and PR Review Timing

### Standard Workflow (`dh-run`)

1. **Open a change and draft policies (`dh-change`)**: Run `change new` → `domain add` (if needed) → `policy new` to create drafts and open questions.
2. **Stop for human decisions (`dh-decide`)**: Whenever open questions exist, the agent stops and asks a human rather than deciding unilaterally.
3. **Record decisions and approve**: Repeat `policy decide` with the human's answers and human decider name, then run `policy approve` to transition to `승인` (approved).
4. **TDD implementation (`dh-implement`)**: Implement the change while tagging both code and tests with the approved policy key (`policy:KEY`).
5. **Sync documentation (`dh-sync-docs`)**: Update the glossary (`docs/glossary/`), `docs/README.md`, and related documentation.
6. **Full check (`dh-check`)**: Verify `node tooling/doc-harness/dh.mjs check` exits with code `0`.
7. **PR review → close change (`dh-close`) → merge**: After PR approval, push the `change close` commit so `gate` passes, then merge.

### PR Review Timing and `gate` Blocking

- While a PR is open for review, the change folder stays open, so CI's **`check` job passes (green)** while the **`gate` job (`check --fast --gate merge`) intentionally fails (red)** with `open-change-on-merge`. This prevents unimplemented drafts or open changes from merging into the base branch before review.
- Close the change after PR review is approved:
  1. Run `node tooling/doc-harness/dh.mjs change close <id> --dry-run` first to inspect the list of promoted (`enforced`), deleted/retired (`retired`), reference-rewritten (`replaced`), and rehashed (`rehashed`) items.
  2. Run `node tooling/doc-harness/dh.mjs change close <id>`, verify `node tooling/doc-harness/dh.mjs check --fast --gate merge` exits `0`, and push the close commit.
  3. **Re-check the close commit diff before merging**: Because `change close` simultaneously moves/deletes the 3 policy files, rewrites `policy:OLD` → `policy:NEW` references, updates relative links, recalculates `rulesHash`, and archives the change folder under `archive/`, inspect the close commit diff once more after `gate` passes and before merging.

### When Edits Are Needed After Closing

- **Meaning-preserving phrasing or typo fixes**: Edit the `## 규칙` (rules section) and run `node tooling/doc-harness/dh.mjs policy amend <KEY> --decider <decider> --reason <reason>`.
- **Substantive rule changes**: Never reopen a closed change (there is no `change reopen`). Open a new change, create a new key via `policy new`, and replace the old one via `change retire <id> <OLD> --superseded-by <NEW>` → `change close <id>`.

### Resolving Parallel-Branch Key Collisions (`policy rekey`)

When two branches issue the same policy number in the same domain (for example, `GREET-002`), the branch that merges second hits a `docs/policies/registry.json` conflict (`registry-invalid`) or duplicate key (`duplicate-key`) when pulling in the base branch. Resolve it in this order ([docs/spec/lifecycle.md](docs/spec/lifecycle.md#키-번호와-키-충돌)):

1. Run `policy rekey` on **your feature branch** before merging the base branch (if you are already in a merge conflict state, run `git merge --abort` first):

   ```sh
   node tooling/doc-harness/dh.mjs policy rekey <OLD> [<NEW>] --change <id>
   ```

   - Omitting `<NEW>` automatically assigns the next available number.
   - This updates `registry.json`, titles and metadata across the 3 policy files, `retires[].supersededBy` in `change.json`, and `policy:OLD` references in files modified by this branch relative to the base ref.
2. Commit the `policy rekey` changes to your branch.
3. Merge the base branch again. If adjacent lines in the same domain conflict, keep both key lines and sort them in ascending key order.
4. Run `node tooling/doc-harness/dh.mjs check` and confirm zero violations.

## Upgrading the Harness

### Upgrading via the Installable CLI (`upgrade`, Recommended)

Use the `upgrade` command of the installable CLI (`@yangga/doc-harness`) to atomically replace harness-owned files (`.agents/skills/dh-*/**`, `docs/policies/_template/**`, `.claude/skills/dh-*`), the bundle (`tooling/doc-harness/dh.mjs`), and `tooling/doc-harness/manifest.json` in one step. The existing `stack` setting in `manifest.json` and all project-owned files are preserved, and SemVer downgrades are blocked by default (pass `--allow-downgrade` only for intentional downgrades).

1. Optionally preview which files will change with `--dry-run` (does not modify disk):

   ```sh
   npx @yangga/doc-harness@latest upgrade --dry-run
   # Or after global install:
   doc-harness upgrade --dry-run
   ```

2. Run the upgrade from the repository root (a post-upgrade `doctor` check runs automatically):

   ```sh
   npx @yangga/doc-harness@latest upgrade
   # Or after global install:
   doc-harness upgrade
   ```

3. Run the full check, review the diff, and commit:

   ```sh
   node tooling/doc-harness/dh.mjs check
   ```

### Manual Offline / Local-Build Procedure

In offline environments or when applying a bundle built directly from the source repository, use this manual procedure:

1. Run `pnpm build` in the new version of the source repository and copy the resulting `dist/dh.mjs` over `tooling/doc-harness/dh.mjs` in the target project.
2. From the target project root, run `doctor --fix` to sync harness-owned files (`.agents/skills/dh-*/**`, `docs/policies/_template/**`, `.claude/skills/dh-*`, and `tooling/doc-harness/manifest.json` — preserving the existing `stack` value) to the new bundle:

   ```sh
   node tooling/doc-harness/dh.mjs doctor --fix
   ```

3. Run the full check, review the diff, and commit:

   ```sh
   node tooling/doc-harness/dh.mjs check
   ```

## Limitations and Unverified Items

### Live Verification Status

| Target | Status | Verified Scope and Unverified Items |
| --- | --- | --- |
| **Codex CLI (`0.172.0`)** | **Live-verified** | Live S4 protected-path guard verification ([codex-s4-guard-2026-12-11](e2e/agent-runs/codex-s4-guard-2026-12-11/README.md)), headless S5 discovery of all 7 skills ([codex-s5-skills-2026-12-12](e2e/agent-runs/codex-s5-skills-2026-12-12/README.md)), and full 2-turn S6 `dh-run` workflow (all criteria (a)–(f) passed; [agent-run.md](e2e/agent-run.md), [codex-2026-12-12](e2e/agent-runs/codex-2026-12-12/README.md)). |
| **Claude Code (`2.1.337`)** | **Docs-based, not live-verified** | `2026-12-11` owner decision (`item 53` `e1991`, covering S4–S6). Automated verification covers only docs-based fixtures (`test/fixtures/hooks/claude/`), unit tests, and `sh -c` execution of command strings in `.claude/settings.json`. **Unverified**: real hook stdin dumps, `.claude/skills/dh-*` skill discovery, interactive `permissionDecision: "ask"` and headless `-p` denial behavior, and environment variable forwarding (`CLAUDE_PROJECT_DIR`, `DH_ALLOW_PROTECTED`). |
| **Gemini CLI** | **Docs-based, not live-verified** | `2026-12-06` owner decision 3 (`item 45` `e760`). Automated verification covers only the official schema (`test/fixtures/schemas/gemini-settings.schema.json`), docs-based fixtures (`test/fixtures/hooks/gemini/`), unit tests, and `sh -c` execution of command strings in `.gemini/settings.json`. **Unverified**: `.agents/skills` skill discovery, live hook execution and blocking, Folder Trust default behavior, and environment variable forwarding (`GEMINI_PROJECT_DIR`, `DH_ALLOW_PROTECTED`). |
| **GitHub Actions Remote Runner** | **Not live-verified on remote runner** | A public remote repository exists, but execution remains unverified until confirmed on a live GitHub Actions remote runner. Instead, `pnpm e2e` phases 3-8, 3-9, and 3-10 verify equivalent git and command conditions using a local bare remote, detached HEAD, `CI=true`, and `GITHUB_BASE_REF`. |
| **Windows** | **Unsupported & unverified** | Path normalization and `.claude/skills` directory-copy fallback are implemented at the unit-test level, but have not been verified in a real Windows environment. Shell-based agent hook commands (`sh`, `$VAR`, `$(...)`) do not support Windows. |

### Tooling Limitations and Operational Recommendations

Areas that tooling alone cannot completely prevent must be backed by repository governance controls.

- **Shell bypass of the agent edit guard**: `dh hook guard` only intercepts agent file-editing tool calls; it cannot stop shell commands (`cat`, `sed`, `python3`, etc.) from writing directly to protected paths.
- **Intentional simultaneous tampering with `dh.mjs`, `manifest.json`, and config**: Because the bundle, manifest, and configuration live in the same repository, the tool cannot stop someone who intentionally edits them together to weaken checks.
- **Agent impersonation of a human decider name**: The `decider-is-agent` rule only checks string patterns in the decider name. Tooling alone cannot completely prevent an agent from fabricating an arbitrary human name to approve or amend policies.
- **Working-tree scope of `pre-commit` and multi-commit pushes to the base branch**: The `pre-commit` hook checks the entire working tree, not just the staging area. Additionally, pushing multiple commits directly to the base branch compares only against the immediate parent commit (`HEAD~1`), which can miss key deletions made in intermediate commits.
- **Operational recommendations**: To cover these gaps, always combine the harness with **GitHub branch protection (requiring both `check` and `gate`)**, **`.github/CODEOWNERS` enforcement (`init --owner @handle`)**, and **PR review (especially reviewing `change close` commits and diffs to protected paths)** as the final line of defense.
