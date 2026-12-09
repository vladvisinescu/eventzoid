# EventZoid

EventZoid is an Obsidian Desktop week calendar with live, read-only Google events, vault-local shadow events, and Markdown notes grouped by date.

## Build and test

Run `node scripts/build.cjs` and `node --test`. The plugin package is built in `dist/eventzoid/`. For a manual install, copy that folder into the test vault’s `.obsidian/plugins/`, then enable **EventZoid** under **Settings → Community plugins**. Open it with **EventZoid: Open week view** in the command palette.

## Connect Google

1. In [Google Personal mode](https://console.cloud.google.com/auth/overview/personal), create a **Desktop app** registration under the Google account whose calendar you want to see. Download its JSON file. Enable the [Google Calendar API](https://console.cloud.google.com/apis/library/calendar-json.googleapis.com) in the same project.
2. Run **EventZoid: Google Calendar sign-in**. Select the downloaded JSON and choose **Sign in with Google**. Finish authorization in your browser and return to Obsidian.
3. EventZoid starts with the primary calendar and calendars selected in Google. Use **Calendars** in the week toolbar to show or hide individual calendars in this vault. Use the cloud button to refresh or disconnect. Google tokens are stored in Obsidian’s local secret storage.
4. To create Google events, choose **New Google event** and approve event write access using the same Google account. Select a writable calendar and choose whether the event repeats daily, weekly, monthly, or yearly. Weekly rules can include multiple weekdays, and repeats can end on a date.

## Calendar and notes

- Double-click an empty timed slot or space in the all-day row to create a shadow event in this vault. The toolbar’s **+** also opens the creation form. Edit or delete shadow events from the event sidebar. Repeating events support daily and weekly patterns, with **This occurrence** and **Whole series** actions. Weekly rules can include multiple weekdays.
- Click an event to open its details and notes in the right sidebar. Recurring events have **Series notes** shared by every occurrence and **This occurrence** notes for one session. Click a note to open its Markdown file beside the calendar, or use its trash icon to move the file to Trash. Date-only notes are available in **Day**.
- Calendar notes live under `EventZoid Notes/`. `eventzoid-date` records the date selected when the note was created. The `eventzoid-event` property links it to an event or series, and `eventzoid-type` supplies its label in Day.
- Use **Work hours** in the toolbar to set the faint background range. Under **Visible hours**, show the full day, match the work hours, or choose a custom time range. EventZoid uses the vault’s current theme.
- Choose **Weather location** in the week toolbar and search for a city. Forecast icons appear next to dates covered by Open-Meteo. Click an icon for the high, low, chance of precipitation, and maximum wind.

## Day dashboard

Choose **Day** in the mode switch, or click a date number in Week. EventZoid creates a dashboard note for that date in `EventZoid Days/` and embeds the shared `Day items.base`. **New day note** adds a note for the date on screen and opens it beside the table. The table includes dated items, Scratch notes, and notes linked to occurrences or series on the selected date. Set `eventzoid-date` and `eventzoid-type` on another Markdown item, or link a file from the dashboard note, to include it in the same view. Enable Obsidian’s built-in Bases plugin to render the table.

Write directly under **Journal**. Obsidian saves your edits to the dashboard Markdown file. Below the journal, **Add routine** creates a habit or medication schedule starting on the displayed date. Choose the weekdays and add exact times or named windows. A habit can also be set to **Any time**. The medication section appears on days with scheduled slots.

**Time windows** sets the shared hours for Morning, Noon, Evening, and Night. An end time earlier than the start means the window ends the next day. Week shows a compact marker at the exact time or the first visible part of the window, alongside any overlapping events. Click it to find the check-in in Day. Hide these markers with **Calendars → Timed routines**. Routine data stays in the Obsidian vault.

Use the pencil on a habit row or medication pill to edit that slot’s timing. The change starts on the date shown in Day and applies until the next existing schedule change. Earlier days retain their timing, and all check-ins stay attached to their original dates.

Checking a habit or medication slot records the date and time you clicked. Unchecking clears that timestamp, and checking again saves a fresh one. Routine definitions live in `EventZoid Habits/routines.json`, with a separate log per tracked date in `EventZoid Habits/Logs/`.

## Scratch notes

Choose **Scratch** in the week toolbar or run **EventZoid: Open Scratch**. A fresh Scratch view opens the most recently edited note beside a list grouped by day of last edit. Click another note to open its own tab inside Scratch. Middle-click a tab or use its close button to close it. **New scratch note** creates an ordinary Markdown file in `EventZoid Scratch/` and opens it in a Scratch note tab. Choose **Week** to return to the calendar.

To make your New note shortcut open Scratch from anywhere in the vault, move the binding from Obsidian’s **Create new note** to **EventZoid: New scratch note** in **Settings → Hotkeys**.

## Assist

Run [Llama.app](https://github.com/ggml-org/Llama-macOS) and open **Assist** in Week. Choose an installed model and click **Sum week**. EventZoid sends the text of Markdown notes created during the week on screen to the local Llama server and shows the reply in a modal. It reads Llama.app’s local port on macOS and remembers your model in this vault. Closing the summary cancels the request.

Use the refresh icon next to the picker to fetch the latest model list. **Model settings** saves temperature, reply length, and reasoning separately for each model in this vault. For Qwen2.5-Coder 3B Instruct Q4_K_M it also offers a copyable 8K, single-slot launch preset for Llama.app.
