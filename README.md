# EventZoid

EventZoid is an Obsidian Desktop week calendar with live Google events (read-only by default), vault-local task calendars, and Markdown notes grouped by date.

## Build and test

Run `node scripts/build.cjs` and `node --test`. The plugin package is built in `dist/eventzoid/`. For a manual install, copy that folder into the test vault’s `.obsidian/plugins/`, then enable **EventZoid** under **Settings → Community plugins**. Open it with **EventZoid: Open week view** in the command palette.

## Connect Google

1. In [Google Personal mode](https://console.cloud.google.com/auth/overview/personal), create a **Desktop app** registration under the Google account whose calendar you want to see. Download its JSON file. Enable the [Google Calendar API](https://console.cloud.google.com/apis/library/calendar-json.googleapis.com) in the same project.
2. Run **EventZoid: Google Calendar sign-in**. Select the downloaded JSON and choose **Sign in with Google**. Finish authorization in your browser and return to Obsidian.
3. EventZoid starts with the primary calendar and calendars selected in Google. Use **Calendars** in the week toolbar to show or hide individual calendars in this vault. Use the cloud button to refresh or disconnect. Google tokens are stored in Obsidian’s local secret storage.
4. To create Google events, choose **New Google event** and approve event write access using the same Google account. Select a writable calendar and choose whether the event repeats daily, weekly, monthly, or yearly. Weekly rules can include multiple weekdays, and repeats can end on a date.

## Reschedule an event

Drag a timed event onto the Week grid or, in a split layout, drag an all-day event from **Day** to a date heading in **Week**. Its preview stays at the destination while you decide. Click **Cancel** or press **Escape** to put it back unchanged. The inspector's **Reschedule** button opens an editable date and time form without dragging.

Drag the top or bottom handle on a timed event to adjust just its start or end. The handles appear on hover or keyboard focus; press Enter on one to enter a date and time instead. The calendar snaps gestures to 15-minute increments, and resizing requires at least 15 minutes. A clipped edge of a multi-day event is not a resize handle.

For a repeating event, choose **Only this event** to keep its original occurrence identity and linked notes, or **All events in series** to change the series master once. A whole local series change is blocked when that would strand linked occurrence notes or invalidate edited or skipped dates. Google whole-series edits are limited to future first occurrences in simple daily or weekly series, with no exceptions and the current display time zone for timed events. Some rules and unsafe changes are disabled with a reason.

Task events are saved in the vault. To move Google events, enable write access from the Google Calendar cloud menu. Only ordinary events you organize on writable calendars are eligible. Guest update emails are not requested; reschedule in Google Calendar itself when you need to notify guests. If another client already changed the event, EventZoid refreshes instead of overwriting it.

### Self-hosted calendars

[Radicale](https://radicale.org/v3.html) is an appropriate optional CalDAV server; EventZoid does not currently connect to it. A provider should start with an explicitly configured HTTPS collection URL and credentials in Obsidian secret storage, then retrieve the visible window with calendar-query REPORT. Use a proper iCalendar parser so timed, all-day, time-zone and recurrence data survive a round trip. For writes, fetch the full event resource, preserve its UID, unrelated properties and recurrence exceptions, then use an ETag-conditional PUT. Test conflict, daylight-saving and occurrence behavior with a disposable calendar before adding provider discovery or enabling writes. It does not replace Google Calendar and requires no deployment for today's work.

## Calendar and notes

- Use **Calendars → New task calendar** to create a named, colored calendar such as Personal or Work. Each calendar is a Markdown note under `EventZoid Tasks/`; its checkboxes use your Obsidian Tasks format. Update visibility and colors in **Calendars**, or use the file button to open the note.
- Set a task calendar to **Private** in **Calendars** to hide it from Week and Day. The eye button next to **Assist** shows or hides all private calendars for the current session. Their source notes and Obsidian Tasks still show the original tasks.
- Double-click an empty timed slot, or use **New task event** in the toolbar to create a timed or all-day task. Edit a task to change its calendar. Dotted edges identify task events. Repeating events support daily and weekly patterns and can be edited per occurrence or as a whole series.
- **Calendars → Import shadow events** moves existing shadow events into a task calendar you choose. Series, occurrence edits and linked notes carry over.
- Click an event to show its details and notes alongside the calendar in Week or Day. Drag the divider to resize the sidebar. Recurring events have **Series** notes shared by every occurrence and **This time** notes for one session. Open a note or click **+ Note** to edit it in a split to the right. When there is already a split to the right, each note gets its own tab there. Use the trash icon to move a file to Trash. Date-only notes are available in **Day**.
- Calendar notes live under `EventZoid Notes/`. `eventzoid-date` records the date selected when the note was created. The `eventzoid-event` property links it to an event or series, and `eventzoid-type` supplies its label in Day.
- Use **Work hours** in the toolbar to set the faint background range. Under **Visible hours**, show the full day, match the work hours, or choose a custom time range. **Default event duration** sets new timed events to 15, 30, or 60 minutes. EventZoid uses the vault’s current theme.
- Week dims events after they end by default. Change this with **Calendars → Dim past events**.
- Choose **Weather location** in the week toolbar and search for a city. Forecast icons appear next to dates covered by Open-Meteo. Click an icon for the high, low, chance of precipitation, and maximum wind.

## Day dashboard

Run **EventZoid: Open Day**, use the Day ribbon icon, or click a date number in Week. The date open in Day has a purple badge in Week. If it is today, the purple ring surrounds the Today badge. EventZoid creates a journal for that date in `EventZoid Days/`. **New memo** opens a blank memo in Memo view and puts the cursor in its editor.

Write directly under **Journal**. Obsidian saves your edits to the dashboard Markdown file. Use **Work hours → Habits → Add habit** from Day or Week to create a habit starting on the selected date. Choose the weekdays and add exact times or named windows, or use **Any time**. Add an optional **Label** to group it with other habits in Day.

All-day Google and legacy shadow events appear above **Habits**. The **Tasks** section below Habits shows timed and all-day tasks on the selected date. Create, edit or check off tasks there, or open a task's details to reschedule it, delete it or jump to its Markdown checkbox. A repeating EventZoid series shares one checkbox.

Use a task’s tree button in Day to add a subtask, move it under another task in the same calendar, or make it top level. Subtasks use native indented checkboxes and appear under the parent in Day, even when scheduled for another day or left unscheduled. Use the chevron to collapse the branch.

Open **EventZoid Inbox** from the ribbon or command palette to see unscheduled tasks in the right sidebar. Use **Schedule task** when editing a task to give it a date or move it back to Inbox.

Use **Work hours → Habits → Habit placement** or **Calendars → Habit placement** in Week to choose **Day header**, **Inline in calendar**, or **Hidden**. Inline habits sit at their scheduled time or the start of their time window, and **Any time** habits stay in the header. Check off habits in Day.

Under **Work hours → General**, **Time windows** sets the shared hours for Morning, Noon, Evening, and Night. An end time earlier than the start means the window ends the next day. Routine data stays in the Obsidian vault.

Use the pencil on a habit row to rename the habit, change its label, weekdays, or timing, or to archive or delete it. **Work hours → Habits** lists all available habits with individual **Edit**, **Archive** and **Delete** buttons. Schedule edits start on the selected date and apply until the next existing schedule change. **Archive** stops the habit from the selected date and keeps earlier days and their check-ins. **Delete** permanently removes the habit and all its check-ins from every day. To delete an archived habit, open a day from before it was archived.

Checking a habit slot records the date and time you clicked. Unchecking clears that timestamp, and checking again saves a fresh one. Habit definitions live in `EventZoid Habits/routines.json`, with a separate log per tracked date in `EventZoid Habits/Logs/`.

## Memo

Run **EventZoid: Open Memo** or use the Memo ribbon icon. Memo opens the most recently edited item beside a list grouped by day of last edit. Click a memo to open its tab. Middle-click a tab or use its close button to close it. **New memo** creates an ordinary Markdown file in `EventZoid Scratch/` and opens it in a Memo tab. Use the calendar ribbon icon or **EventZoid: Open week view** to return to the calendar.

To make your New note shortcut open Memo from anywhere in the vault, move the binding from Obsidian’s **Create new note** to **EventZoid: New memo** in **Settings → Hotkeys**.

**New canvas** saves a `.canvas` file in `EventZoid Scratch/` and opens the native Canvas editor in a Memo tab. Canvases appear in the same date-grouped list as your memos. Enable the built-in **Canvas** plugin to create or open them.

Use the trash icon next to a memo or canvas and confirm **Move to Trash** to remove the actual file from the vault. If its tab is open, it closes.

## Workspaces

Use the **Switch EventZoid workspace** ribbon button to load a saved workspace or open **Manage EventZoid workspaces**. New workspaces save the current layout and open tabs. Edit the name, icon or color, or choose **Replace saved layout with the current layout** to update the snapshot. Deleting a workspace removes its snapshot.

## Assist

Run [Llama.app](https://github.com/ggml-org/Llama-macOS) and open **Assist** in Week. Choose an installed model and click **Sum week**. EventZoid sends the text of Markdown notes created during the week on screen to the local Llama server and shows the reply in a modal. It reads Llama.app’s local port on macOS and remembers your model in this vault. Closing the summary cancels the request.

Use the refresh icon next to the picker to fetch the latest model list. **Model settings** saves temperature, reply length, and reasoning separately for each model in this vault. For Qwen2.5-Coder 3B Instruct Q4_K_M it also offers a copyable 8K, single-slot launch preset for Llama.app.

## Codex Sessions prototype

On macOS, run **EventZoid: Open Codex sessions** to open the right sidebar. The panel reads local activity from Nocilla’s existing Codex status hooks. It shows running sessions and turns that finished in the last 30 minutes while their hook host is still running.

When available, the local Codex app-server adds the title, model, and a short excerpt from the last saved reply in the three newest turns. Excerpts stay in memory while the panel is open. **Open in Codex** jumps to the session. Context fill and regular ChatGPT conversations are outside this first experiment.
