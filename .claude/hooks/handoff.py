#!/usr/bin/env python3
"""Drives the handoff skill (.claude/skills/handoff/SKILL.md).

PostToolUse, UserPromptSubmit: measure context use and, once per level between
two compactions, tell Claude to save a handoff note.
PreCompact: tell the summarizer what to keep.
SessionStart: put the note back in context after a compaction, or point to it.

HANDOFF_COMPACT_AT=<tokens> overrides the estimated auto-compact point.
Any failure is silent: this must never get in the way of a session.
"""
import json
import os
import re
import subprocess
import sys
import tempfile

LEVELS = ((0.80, "urgent"), (0.60, "checkpoint"))
NOTE_CHARS = 8000  # hook output is capped at 10,000 characters
# Models with a 1M window compact at about 400K unless configured otherwise.
DEFAULT_COMPACT_WINDOW = 400_000

ROOT = os.environ.get("CLAUDE_PROJECT_DIR") or os.getcwd()


def tokens(value):
    """'150000', '200k' or '1m' as an int; None if unusable."""
    m = re.fullmatch(r"(\d+(?:\.\d+)?)([km]?)", str(value or "").strip().lower())
    if not m:
        return None
    return int(float(m[1]) * {"": 1, "k": 1_000, "m": 1_000_000}[m[2]]) or None


def compact_point(window):
    override = tokens(os.environ.get("HANDOFF_COMPACT_AT"))
    if override:
        return override
    limit = tokens(os.environ.get("CLAUDE_CODE_AUTO_COMPACT_WINDOW")) or DEFAULT_COMPACT_WINDOW
    limit = min(limit, window or 200_000)
    pct = tokens(os.environ.get("CLAUDE_AUTOCOMPACT_PCT_OVERRIDE")) or 100
    return limit * min(pct, 100) / 100


def context_used(path):
    """Tokens in context at the last main-thread reply; None if unknown.

    The transcript is written with a small delay, so this can be one step old.
    """
    if not os.path.exists(path):
        return None  # first prompt of a session
    size = os.path.getsize(path)
    span = 256 * 1024
    while True:
        with open(path, "rb") as f:
            f.seek(max(0, size - span))
            lines = f.read().split(b"\n")
        if span < size:
            lines = lines[1:]  # probably cut in the middle
        for line in reversed(lines):
            if b'"compact_boundary"' not in line and b'"usage"' not in line:
                continue
            try:
                entry = json.loads(line)
            except ValueError:
                continue
            if entry.get("subtype") == "compact_boundary":
                return None  # older figures describe the context before it
            if entry.get("type") != "assistant" or entry.get("isSidechain"):
                continue
            usage = (entry.get("message") or {}).get("usage") or {}
            total = sum(usage.get(k) or 0 for k in (
                "input_tokens", "cache_creation_input_tokens",
                "cache_read_input_tokens", "output_tokens"))
            if total:
                return total
        if span >= size:
            return None
        span *= 4


def note_path():
    branch = subprocess.run(
        ["git", "-C", ROOT, "branch", "--show-current"],
        capture_output=True, text=True, timeout=5).stdout.strip()
    return "docs/handoff/%s.md" % (branch or "detached").replace("/", "-")


def read_note(path):
    try:
        with open(os.path.join(ROOT, path), encoding="utf-8") as f:
            return f.read()
    except OSError:
        return ""


def state_file(session):
    folder = os.path.join(tempfile.gettempdir(), "claude-handoff-%d" % os.getuid())
    os.makedirs(folder, mode=0o700, exist_ok=True)
    return os.path.join(folder, re.sub(r"[^\w-]", "_", session) + ".json")


def load(path):
    try:
        with open(path) as f:
            return json.load(f)
    except (OSError, ValueError):
        return {}


def save(path, state):
    with open(path, "w") as f:
        json.dump(state, f)


def inject(event, text):
    print(json.dumps({"hookSpecificOutput": {
        "hookEventName": event, "additionalContext": text}}))


def on_activity(event, data, path, state):
    window = (data.get("context_window") or {}).get("context_window_size")
    if window and window != state.get("window"):
        state["window"] = window  # UserPromptSubmit does not receive it
        save(path, state)
    used = context_used(data["transcript_path"])
    if not used:
        return
    share = used / compact_point(state.get("window"))
    for threshold, level in LEVELS:
        if share >= threshold:
            break
    else:
        return
    if state.get("warned", 0) >= threshold:
        return
    state["warned"] = threshold
    save(path, state)
    when = ("Save it now, before any other work"
            if level == "urgent" else "Save it as soon as the current small step is done")
    inject(event, (
        "[handoff] %s: context is at about %dk tokens, %d%% of the way to auto-compaction. "
        "Use the handoff skill to write or refresh %s. %s, then carry on with the task. "
        "Skip this if the task is about to finish."
    ) % (level, used // 1000, min(share * 100, 100), note_path(), when))


def on_pre_compact():
    print(
        "Keep, in this order: the user's goal and their exact constraints and decisions; "
        "the next concrete step; what is verified and what is only assumed; approaches that "
        "failed and why; exact paths, IDs, URLs, commands and error messages still needed; "
        "open questions. Drop file contents and tool output that can be read again. "
        "The handoff note is %s: say so, and say what happened since it was last saved." % note_path())


def on_session_start(data, path, state):
    source = data.get("source")
    note_at = note_path()
    note = read_note(note_at)
    if source == "compact":
        with open(data["transcript_path"], "rb") as f:
            seen = sum(b'"subtype":"compact_boundary"' in line for line in f)
        count = max(state.get("compactions", 0) + 1, seen)
        state.update(compactions=count, warned=0)
        save(path, state)
        text = "[handoff] This session has been compacted %d time(s). " % count
        if count >= 2:
            text += ("Detail is now being lost repeatedly: if real work remains, use the handoff "
                     "skill to move to a new session at the next stopping point. ")
        if note:
            text += ("Handoff note %s follows. It may be older than the summary: check it "
                     "against git before relying on it.\n\n%s" % (note_at, note[:NOTE_CHARS]))
            if len(note) > NOTE_CHARS:
                text += "\n\n[Cut here: read the file for the rest.]"
        else:
            text += ("There is no handoff note yet. If work remains, use the handoff skill to "
                     "write %s now, while the summary is fresh." % note_at)
        inject("SessionStart", text)
    elif note and not re.search(r"^Status:\s*done\b", note, re.M | re.I):
        inject("SessionStart", (
            "[handoff] Unfinished work on this branch is described in %s. If the user's request "
            "continues it, read it first (handoff skill, Resume)." % note_at))


def main():
    data = json.load(sys.stdin)
    if data.get("agent_id"):
        return  # subagents have their own context
    event = data.get("hook_event_name")
    path = state_file(data.get("session_id") or "unknown")
    state = load(path)
    if event in ("PostToolUse", "UserPromptSubmit"):
        on_activity(event, data, path, state)
    elif event == "PreCompact":
        on_pre_compact()
    elif event == "SessionStart":
        on_session_start(data, path, state)


if __name__ == "__main__":
    try:
        main()
    except Exception:
        if os.environ.get("HANDOFF_DEBUG"):
            raise
    sys.exit(0)
