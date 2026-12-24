# EventZoid 0.11.0 code review

The review covers the plugin from its first commit `f0798b4` through `81dca69` (37 commits including the root), plus local mobile and beta changes. Two reviewers checked the resulting plugin independently. The reference documents were the existing README and the approved release requirements. The repository had no separate coding standard. Source locations below refer to the reviewed code before fixes. The two reviews overlap.

## Standards

No hard violations of documented repository standards were identified. The following are engineering judgments. Each finding includes the change made in response.

1. **High · Possible Duplicated Code** — `src/main.js:3223–3265` and `src/projects.js:119–143`. Desktop rebuilt settings from cached directories, while mobile used the latest data. Saving a desktop preference could erase a contact just synced from a phone. Both platforms now re-read settings inside the save queue, apply the requested change and preserve unrelated fields. Directory edits reject changed records.
2. **High · Possible Primitive Obsession** — `src/main.js:1687,2778–2787,3600–3610`. A positional `protectExisting` switch let the full editor bypass conflict checks and series safeguards. The editor now passes a named snapshot and calendar ID. Saves compare the current record and protect exceptions and linked occurrence notes.
3. **High · Possible Duplicated Code** — `src/task-calendars.js:444–492,630–643`. Multiple append paths assumed a successful write meant the result was a visible task. An unfinished Markdown fence could swallow a branch before the original was removed. Shared verification now parses the destination and checks IDs and parent links before accepting the change.
4. **Medium · Possible Shotgun Surgery** — `src/task-calendars.js:271–286,580–588`. A completed series could gain more dates while retaining a checked box and completion date. Rendering now reconciles the checkbox and completion fields with the next occurrence.
5. **Medium · Possible Primitive Obsession** — `src/task-calendars.js:173,214,357–385` and `src/calendar.js:352`. A raw `"history":null` could stop every calendar loading. The parser now validates history, reports affected files and blocks writes to a damaged calendar while leaving other calendars usable.
6. **Low · Possible Speculative Generality** — `src/overview.js:28–58` and `src/main.js:3526–3535`. Checking a regular Markdown task still wrote a completion index after its dashboard consumer was removed. Removed the unused index writes and reader. The checkbox edit and file revision checks remain.

## Spec

The reviewers identified eight behavioral issues and two inaccurate instructions. No additional unrequested feature was identified. The quoted phrases refer to the previous README or the release brief.

1. **Synced directories** — “Mobile uses the same vault files as desktop” and “Updating and restarting preserves tasks, journal entries, settings and saved workspaces.” Fixed the desktop settings overwrite in `src/main.js` and `src/projects.js`. Covered by `test/event-inspector.test.cjs` and `test/mobile.test.cjs`.
2. **Stale full editor** — The release requirement to prevent data loss was violated when a title edit replaced a newly synced description. The editor now rejects a changed task or source calendar. Covered by `test/mobile.test.cjs`.
3. **Whole-series edits** — “A whole local series change is blocked when that would strand linked occurrence notes or invalidate edited or skipped dates.” The full editor now checks these constraints in addition to the rescheduling controls. Covered by `test/reschedule.test.cjs`.
4. **Calendar moves** — “Edit a task to change its calendar.” A destination ending inside a Markdown code fence could hide the moved task. The source now survives a failed destination check. Covered by `test/task-calendars.test.cjs`.
5. **Malformed history** — One broken task could prevent the planner loading and violate the startup requirement. Invalid history is now isolated without rewriting damaged metadata. Covered by `test/task-calendars.test.cjs`.
6. **Recurring tasks** — Completing a recurring task “advances the same checkbox to the next open date.” Extending a finished series now reopens the checkbox and clears its completion date. Covered by `test/task-calendars.test.cjs`.
7. **Mobile journal retry** — “Tap Inbox in the top bar and Day to return to the date you were viewing.” A failed journal read left navigation disabled and the same date could not be retried. Fixed in `src/day.js` and `src/main.js`. Covered by `test/day.test.cjs`.
8. **Google inspector** — “Use the cloud button to refresh or disconnect.” The selected event could remain visible after disconnect or disappear from the calendar while its details stayed open. A disconnect or a successful refresh without the event now clears the inspector. Covered by `test/event-inspector.test.cjs`.
9. **Day notes** — “Date-only notes are available in Day.” The view shows linked event notes and the daily journal. Corrected the README. A standalone date-only notes list remains outside the current feature set.
10. **Subtask controls** — “Use a task’s tree button in Day.” The actual controls are **Add sub-task**, branch collapse and desktop drag operations. Corrected the README, including the mobile limitation.

Automated tests use mock Obsidian APIs. A passing run does not demonstrate real device sync, provider behavior or directory acceptance. See the [native checklist](release.md#native-checks).

**Standards** — 6 judgments, worst risk was losing synced directory records. **Spec** — 10 findings, worst risk was a stale editor silently overwriting task data.
