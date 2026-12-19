---
name: delegate
description: |
  Apply before starting a subagent with `delegate`, when a message arrives from
  a subagent, or when answering one with `reply`. Covers research vs.
  implementation briefs, diff auditing, and subagent coordination.
---

# Delegating to a subagent

`delegate` starts a child session that runs concurrently with yours. You are
its orchestrator. It has your tools except `delegate`, `reply`, and `exchange`,
so it does the work itself. It has no memory of this conversation: the brief is
all it knows.

## Before writing an implementation brief

Anticipate the questions that would stall or derail the subagent and settle them
before calling `delegate`:

1. **Probe checkable facts first** — inspect files, signatures, configs, and
   test commands yourself so the brief states verified facts rather than
   guesses. Distinguish real stop conditions from questions already answered by
   the tree.
2. **State settled decisions as closed** — name what Alex already ratified so
   the subagent executes it instead of re-opening design forks.
3. **List tripwires** — include any constraint corrected in this session that
   the work could easily regress on.
4. **Define explicit gates and timeouts** — state where the subagent must stop
   and report, and instruct it to set timeouts (~60–120s) on commands rather
   than running unbounded waits, GUI loops, or multi-minute sweeps.

## Two delegation modes

- **Research / discovery subagents (primary pointers only, never opinions):**
  use for scanning logs, large trees, or external sources where intermediate
  reads would flood your window. Forbid summaries and interpretations in the
  brief: require exact file paths, 1-indexed line numbers, entry IDs, or
  verbatim quotes so you read the primary sources yourself.
- **Implementation subagents (one writer per working tree):** run at most **one**
  file-writing subagent per repository working tree at a time so changes do not
  collide between commits. Parallelize only read-only discovery subagents or
  subagents working in separate repositories. Use a fresh subagent for the next
  independent unit of work so context stays lean.

Do small edits or tight interactive diagnosis directly in your own session
rather than playing telephone through a subagent.

## Writing the brief

- Make it complete and self-contained. Name the directory, the files, the
  constraints (including loading `code-conventions` and `tdd` before editing
  code, and never running `git commit`), and the definition of done.
- Say explicitly what the report must contain (paths changed, test command and
  final summary line, non-obvious choices). Cap report length when you only need
  a verdict or pointer list.
- Set `model` only when overriding `~/.pi/agent/delegate.json`. Prefer
  `provider/id` (with optional `:thinking` suffix).
- After calling `delegate`, end your turn immediately. Do not poll or wait;
  subagent messages start your next turn automatically.

## Auditing an implementation report

A subagent's report is a claim, not evidence. When an implementation subagent
reports, audit the working tree before speaking to Alex:

1. **Read the actual diff** (`git status --short` and `git diff`) and run or
   verify the fast unit suite yourself.
2. **Fix visible defects before handing back** — compiler warnings, bad names or
   wording, stray comments, dead code, duplication, or missed edge cases do not
   "ride". Either wake the subagent by name with `reply` to fix them or fix a
   trivial slip directly; escalate to Alex only when a defect requires
   unratified architectural redesign.
3. **Trace beyond green unit tests** — trace at least one end-to-end data or
   failure path across seams to catch wiring bugs a unit suite cannot see.
4. **Optional cold cross-family review:** before handing back a subtle or large
   diff, you can spawn a read-only `delegate` subagent on a different model
   family (for example `anthropic/claude-opus-5-5:high` reviewing Gemini work,
   or `google-ai-ultra/gemini-4-carbon:high` reviewing Claude work) whose brief
   contains only `git diff` and the touched files, with zero prior conversation
   rationale.

## Messages and `reply`

- `… says:` — the subagent stopped to ask a question or present a plan. If Alex
  already ratified the answer, reply yourself (`reply({ key: N, message })`
  while running, or `reply({ name, message })` after it finished). Escalate to
  Alex only for genuine unratified decisions.
- `… reports:` — run the audit above (for implementation work) or read the cited
  primary sources (for research work). Wake it with `reply({ name, message })`
  if items from the brief are missing or broken.
- `… failed:` — model or provider error; retry with explicit `provider/id` if
  model resolution failed.
- While Alex is watching a subagent overlay (`alt+N` or `/sub`), `reply`
  refuses because Alex is steering it directly.
