---
name: handoff
description: Save the state of the work in a handoff note so nothing important is lost to compaction, and move to a fresh session when that is better than compacting again. Use when a [handoff] hook message appears, when the user says "hand off", "handoff", "save your context", "continue in a new session" or "wrap up for later", before a long or risky phase when context is already high, and at the start of a session that continues earlier work.
argument-hint: "[save | new-session | resume]"
---

# Handoff

Every compaction is a lossy summary, and a summary of a summary loses more.
The handoff note is the copy that does not degrade: it is written while the
details are still in context, and it lives in git.

**Note path:** `docs/handoff/<branch>.md`, with each `/` in the branch name
replaced by `-`. One note per branch. Rewrite it in place; never append a log.

## When to do what

| Situation | Action |
|---|---|
| `[handoff] checkpoint` message (about 60% of the way to compaction) | Finish the current small step, then **save** and continue working |
| `[handoff] urgent` message (about 80%) | **Save** now, before any other tool call, then continue |
| Just compacted | Read the note and check it against `git status` and `git log` before continuing |
| Compacted twice or more, with real work left | **Save**, then **move to a new session** at the next stopping point |
| A phase is finished and the next one is unrelated | **Move to a new session**: the old context is only noise |
| Task nearly done, or a short conversation | Do nothing. Finish the task |

Saving needs no permission and should not interrupt the user: do it, mention it
in a few words at most, and keep going. Do not save again if nothing that
matters has changed since the last save.

## Save

1. Run `git status -sb` and `git log --oneline -10`, so the note states facts
   and not memories.
2. Write the note with the template below.
3. Commit the note on the working branch, and push where the session's git rules
   allow it. A cloud container is deleted when idle, so an unpushed note can
   vanish. Commit only the note, plus finished work: do not sweep up half-done
   changes; describe those in the note.

```markdown
# Handoff: <task in a few words>

Status: active
Updated: <date>, branch `<branch>`, at commit `<short sha>`

## Goal
What the user wants and what "done" means. Quote their key words.

## User's rules and decisions
Constraints, preferences and choices they stated, with the reason if given.

## State
- Done and verified: <what, and how it was checked>
- Done, not verified: <what>
- In progress: <file:line, what is half-finished, uncommitted changes>

## Next steps
1. <The very next action, concrete enough to start without asking>

## Learned the hard way
- Tried <X>; failed because <Y>. Do not retry.
- <Non-obvious fact>, source: <file, URL or command>

## Open questions
- <Question>, and whether it is blocking

## Where things are
- <path, URL, ID or command>: <why it matters>
```

Drop empty sections. Aim for under 100 lines: the hook reloads only the first
8,000 characters after a compaction, so the most important parts come first.

### What makes a note good

- **Keep what cannot be recovered**: user decisions, reasons, dead ends, exact
  error messages, IDs, URLs, and partial results of long searches.
- **Leave out what can**: file contents, diffs, and the story of the session.
  Point to the path or commit.
- **Separate verified from assumed.** The next session will trust every word.
- **Save bulky findings to their own file** and link it. A long research table
  does not belong in the note, but must not exist only in the conversation.
- **Never include** passwords, tokens or keys. Do not copy personal details of
  living people into the note: point to the record that holds them.

Test before finishing: could someone who never saw this conversation do the
first next step correctly from the note alone? If not, fix the note.

## Move to a new session

1. Stop at a clean point: work committed, no background task left running.
2. **Save**, and confirm the push succeeded.
3. Tell the user in one or two sentences why a fresh session is better now, and
   give this prompt ready to paste:

   > Continue the work on branch `<branch>`. Read `docs/handoff/<branch>.md`
   > first, check it against `git log`, then start at "Next steps".

4. If a tool can create a session (`create_session` in cloud sessions), offer to
   start it. Start it without asking only if the user has already said to do so.
   Give it this repository, `source_revision` and `outcome_branch` set to the
   working branch, and the prompt above.
5. Once it has started, stop working here: two sessions on one branch collide.

## Resume

1. Read the note, then run `git status -sb` and `git log --oneline -10`. If they
   disagree with the note, git wins; correct the note.
2. Say in one or two sentences where things stand, then do the first next step.
   Do not ask the user to repeat what the note already answers.
3. When the task is finished, set `Status: done`, which stops the reminders.
