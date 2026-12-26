# EventZoid

EventZoid is a daily planner for Obsidian. Capture tasks in Inbox, schedule them in Week, and use Day to work through your tasks, track habits and write your journal. Projects, contacts, memos and saved layouts share the same vault. The core planner works offline without an account.

**0.11.0 is a beta candidate.** Requires Obsidian 1.11.5 or later. Desktop has the full workspace. [Mobile](#mobile) is experimental and has a smaller set of views.

## Install and start

1. Start with a test vault. Back up existing vault data before testing an upgrade.
2. Build from source below or, once published, download `main.js`, `manifest.json` and `styles.css` from the same [GitHub release](https://github.com/vladvisinescu/eventzoid/releases).
3. With EventZoid disabled, place those three files directly in `<vault>/.obsidian/plugins/eventzoid/`. Use your vault’s configuration folder if you changed it. Keep any existing `data.json` and `opentodo.json` when upgrading.
4. Enable **EventZoid** under **Settings → Community plugins**. On desktop run **EventZoid: Open week view** and choose **Calendars → New task calendar**.
5. Run **EventZoid: Open Inbox and focus quick add**. Enter `Review pull request tomorrow at 9 #work`. Open **EventZoid: Open Day** and select tomorrow to see the task.

For beta updates after publication, you can also use [BRAT](https://github.com/TfTHacker/obsidian42-brat) with `https://github.com/vladvisinescu/eventzoid` and select the published beta version.

**Upgrading from 0.10.x** — The Sessions panel has been removed. Restoring a saved EventZoid layout leaves its old tab empty. To keep the former shortcuts, assign **Brain dump** (Mod+Shift+B) and **Open Inbox and focus quick add** (Mod+Shift+N) in **Settings → Hotkeys**. Mod is Command on macOS and Control on Windows or Linux.

## Build and test

Use Node.js 24 and pnpm 11.25.0. Run the following in the repository root.

```sh
pnpm install --frozen-lockfile
pnpm test
pnpm build
pnpm check:release
```

The installable files are in `dist/eventzoid/`. The test suite uses a temporary local HTTP server for Assist. See the [release checklist](docs/release.md) for native testing and distribution.

## Data and privacy

EventZoid has no telemetry. It reads Markdown across your vault to find checkboxes and linked notes. Checking a task from a regular note edits that note. Opening Day can create a journal. The plugin also writes task calendars, notes, habit logs and memos in the vault. Contacts, projects, settings and workspace layouts are in the plugin’s `data.json`. Include that file if you want to sync those records. Your sync service may copy all of these files to other devices.

**Private** hides a calendar in the interface. Its Markdown stays readable, including by Assist. When EventZoid detects damaged task metadata, it skips the damaged tasks and blocks changes to that calendar. Check the named file against a known good copy before editing its metadata. If another device changed an open task, reopen it to see the latest version.

Optional desktop features use the following services. Google, Zoho and Todoist require accounts and use Obsidian secret storage for credentials. Keep credentials, client files and vault data out of issue reports.

| Feature | What it accesses |
| --- | --- |
| Google Calendar | Opens Google sign-in in your browser and listens temporarily on `127.0.0.1` for the callback. Reads calendars and events. Creating and rescheduling events require separate write access. |
| Zoho Calendar | Reads calendar lists and events at your selected Zoho data centre. |
| Todoist | Reads projects and tasks. Checking a task sends a completion request to Todoist. |
| OpenTodo | Opens your configured HTTPS server in Obsidian Web viewer. |
| Weather | Sends your city search and the selected location’s forecast coordinates to [Open-Meteo](https://open-meteo.com/). |
| Assist | Queries a local Llama server over HTTP on `127.0.0.1`. On macOS, runs `/usr/bin/defaults read app.llama.Llama serverPort` to find its port. A summary sends Markdown paths and content from the selected creation dates, including sensitive notes. Use only a local server you trust. |

## Mobile

Enable EventZoid in Community plugins. The mobile app opens today’s Day view when the vault loads. Tap **Inbox** in the top bar and **Day** to return to the date you were viewing. You can also run **EventZoid: Open Inbox**, **EventZoid: New task**, or **EventZoid: Open Day** from the command palette. Inbox includes Upcoming and Tags. Tap a task to edit it, or tap its checkbox to mark it done. In a new vault, the first task prompts you to name a task calendar, the Markdown file that stores the list.

Day includes the journal, habits, overdue tasks and scheduled tasks. Opening Day creates the selected date’s journal if it doesn’t exist. Tap the **four-square grid** in the toolbar to switch between Day, Inbox and three more views.

- **Memo** lists Markdown memos by last edit. Search by title, open a memo or tap **New memo**. Obsidian’s editor handles writing and saving. Use Back to return to the list.
- **Projects** lets you search, edit and pin existing projects and work on their tasks. Create and delete projects on desktop.
- **Contacts** lets you manage people and businesses and work on their tasks.

Mobile uses the same vault files as desktop. Week, Brain Dump, Memo canvases, Assist and external integrations stay on desktop.

## OpenTodo

Enable the **Web viewer** core plugin on desktop. To opt in for a vault, put
`opentodo.json` beside EventZoid’s installed `main.js` with just the server address,
for example `{"url":"https://todo.example.com"}`. Reload EventZoid and use the
globe icon or **EventZoid: Open OpenTodo**. The command returns to the existing
server tab, preserving its position in a split layout. Save the layout as an
EventZoid workspace to return to it later.

Sign in through OpenTodo. Keep passwords and setup tokens out of this file.
Web Viewer shares its cookies with installed plugins, so use a trusted vault.
EventZoid does not read or synchronize OpenTodo tasks.

## Todoist

1. Run **EventZoid: Open Todoist** or click the list icon on the ribbon.
2. Get your personal API token from **Developer** in [Todoist integrations](https://app.todoist.com/app/settings/integrations). Paste it into the panel and choose **Connect Todoist**.

**Inbox** includes every active task in your Todoist Inbox project, with or without a due date. **Added today**, **No date** and **All** cover all active projects. Added today uses your local day. Use the refresh button after capturing tasks on your phone. Click a title to open Todoist. Hover for the description and labels.

The checkbox completes a task in Todoist. [Todoist advances recurring tasks and closes subtasks with their parent](https://developer.todoist.com/api/v1/). EventZoid asks before closing a parent with active children. Tasks stay in Todoist. Nothing is imported into your vault.

## Zoho Calendar

1. Run **EventZoid: Zoho Calendar settings** or use **Calendars** in Week. Select the data centre matching your Zoho Calendar domain.
2. Open the API Console and create a [Self Client](https://www.zoho.com/developer/oauth/self-client/authorization-code-flow.html). Paste the client ID and secret into EventZoid.
3. On **Generate Code**, request only `ZohoCalendar.calendar.READ,ZohoCalendar.event.READ`. Paste the short-lived code into EventZoid and choose **Connect read-only**.
4. Choose calendars and select **Apply Zoho changes**. The default calendar starts selected when available.

Click the color swatch beside a calendar to choose its display color, then select **Apply Zoho changes**. The reset arrow restores the current Zoho color. Closing the dialog without applying discards edits. Colors stay with the connection on this device and never change the calendar in Zoho.

Week shows the selected calendars alongside local and Google events. Home includes timed events in its schedule. Day shows all-day events. Run **EventZoid: Refresh Zoho calendars** for changes made elsewhere. [Zoho's expanded recurring events](https://www.zoho.com/calendar/help/api/get-events-list.html) can have fewer details. EventZoid only reads calendar data. Local event notes stay in Obsidian.

Each integration is optional. Credentials use Obsidian secret storage. **Disconnect** clears local credentials. To revoke access at the provider, regenerate your Todoist API token or revoke the Zoho authorization.

## Calendar views and settings

Select **5 days** beside **Today** for a rolling calendar that starts today. **Yesterday** adds a sixth column on the left. The arrows move five days at a time in either layout. Browsing pauses the midnight rollover until you click **Today**. Select **5 days** again to return to the Monday–Sunday week. The view and its range are saved with the workspace.

Use **Calendars** for task calendar visibility, colour and privacy (saved immediately), Google selections (**Apply Google changes**) and Zoho. **Calendar settings** opens Schedule in the calendar and Habits in Day. Display preferences save immediately. Schedule, time windows and individual habits have separate save actions.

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

CalDAV calendars are currently unsupported.

## Calendar and notes

- Use **Calendars → New task calendar** to create a named, colored calendar such as Personal or Work. Each calendar is a Markdown note under `EventZoid Tasks/`; its checkboxes use Markdown with inline date fields. EventZoid works with the Obsidian Tasks plugin disabled. Update visibility and colors in **Calendars**, or use the file button to open the note.
- Set a task calendar to **Private** in **Calendars** to hide it from Week and Day. The eye button next to **Assist** shows or hides all private calendars for the current session. Their source notes still show the original tasks.
- Double-click an empty timed slot, or use **New task event** in the toolbar to create a timed or all-day task. Edit a task to change its calendar. Dotted edges identify task events. Repeating events support daily and weekly patterns and can be edited per occurrence or as a whole series.
- **Calendars → Import shadow events** moves existing shadow events into a task calendar you choose. Series, occurrence edits and linked notes carry over.
- Click an event to show its details and notes alongside the calendar in Week or Day. Drag the divider to resize the sidebar. Recurring events have **Series** notes shared by every occurrence and **This time** notes for one session. Open a note or click **+ Note** to edit it in a split to the right. When there is already a split to the right, each note gets its own tab there. Use the trash icon to move a file to Trash. For a date without an event, write in the **Day** journal. Day does not list standalone date-only notes.
- Calendar notes live under `EventZoid Notes/`. `eventzoid-date` records the date selected when the note was created. The `eventzoid-event` property links it to an event or series, and `eventzoid-type` supplies its label in Day.
- Use **Calendar settings → Schedule** in the toolbar to set the faint background range. Under **Visible hours**, show the full day, match the work hours, or choose a custom time range. **Default event duration** sets new timed events to 15, 30, or 60 minutes. EventZoid uses the vault’s current theme.
- Week dims events after they end by default. Change this with **Calendar settings → Display → Dim past events**.
- Choose **Weather location** in the week toolbar and search for a city. Forecast icons appear next to dates covered by Open-Meteo. Click an icon for the high, low, chance of precipitation, and maximum wind.

## Home and Brain dump

Open **EventZoid: Open Home** or the house ribbon icon for today’s task, event and remaining habit counts. Select a count to open Day. Home also shows pinned projects and the next five timed items. Home is an optional tab.

Use **EventZoid: Brain dump** or the button in Home. Type or paste one task per line. Blank lines are ignored. **Tab** indents the whole task or selected lines by four spaces, even with the cursor in the middle of a title. **Shift+Tab** moves them back one level. **Enter** starts another task at the same indentation. At the start of a task or on an indented blank line, **Backspace** removes one tab or up to four leading spaces. The first line stays flush left. Each line can go at most one level deeper than the previous line, including when you paste a list. Outdenting a parent moves any children that would otherwise skip a level. When pasting an indented outline at the top, the editor removes the first line’s indentation from lines that share it. **Cmd+Enter** or **Ctrl+Enter** saves the entire batch to Inbox. Escape keeps a draft in memory until the plugin unloads. No date or project is assigned. Storage uses a visible non-private calendar named Inbox, otherwise the first visible non-private calendar. EventZoid creates an Inbox calendar if necessary.

Week shows the planned time per day, gaps with room for labels and a clock line across the current week. Overlapping intervals count once. All-day and cancelled events are excluded. The summary measures calendar time, not time worked.

## Day dashboard

Run **EventZoid: Open Day**, use the Day ribbon icon, or click a date number in Week. The date open in Day has a purple badge in Week. If it is today, the purple ring surrounds the Today badge. EventZoid creates a journal for that date in `EventZoid Days/`. **New memo** opens a blank memo in Memo view and puts the cursor in its editor.

Write directly under **Journal**. Obsidian saves your edits to the dashboard Markdown file. Use **New habit** in Day or **Calendar settings → Habits → Add habit** from Day or Week to create a habit starting on the selected date. Choose the weekdays and add exact times or named windows, or use **Any time**. Add an optional **Label** to group it with other habits in Day.

All-day Google and legacy shadow events appear above **Habits**. The **Tasks** section below Habits shows timed and all-day tasks on the selected date. Create, edit or check off tasks there, or open a task's details to reschedule it, delete it or jump to its Markdown checkbox. Only standalone tasks can repeat. Completing a recurring task logs the occurrence in its metadata and advances the same checkbox to the next open date. Past completions are visible in the sidebar. Ordinary tasks support cancellation and restoring from the sidebar. Managed tasks use automatic creation, completion and cancellation dates.

On today’s page, expand **Overdue** under **Tasks** to see unfinished tasks from earlier days, oldest first. The section starts collapsed and disappears when there’s nothing overdue.

Choose **Add sub-task** on a non-repeating task in Day to create a child. On desktop, drag tasks within the same calendar to change their nesting. Mobile does not support dragging. Subtasks use native indented checkboxes and appear under the parent in Day, even when scheduled for another day or left unscheduled. Overdue subtasks already listed above today’s tasks appear only once. Use the chevron to collapse the branch.

### Quick add and task views

Type `Send invoice tomorrow at 9 @Alex #work` in the task name. The composer previews the date and time, links a matching contact and keeps the tag on the Markdown checkbox. Tap a highlighted phrase or its preview to keep the wording in the title instead. Open **Schedule** to adjust the preview.

- **Dates** include `today` (`tod`), `tomorrow` (`tom`, `tmr`), `day after tomorrow`, `fri`, `next Friday`, `this weekend`, `next weekend` (`nwe`), `next week` (`nw`), `next month`, `in 3 days`, `in 2 weeks` and `in 1 month`. Use `25 Dec`, `December 25` or `25/12` for the next occurrence of a specific day.
- A weekday includes today. **Next** uses the following Monday-based week. **This weekend** follows the Weekend shortcut and **next weekend** is seven days later. **Next month** picks the first day of that month.
- **Times** such as `at 10`, `10am`, `14:30` and `noon` use the configured event duration on the selected day or today. For a same-day range use `10:00-11:30` or `from 2pm to 4pm`. Use **Repeat** for repeating tasks.
- **Contacts and tags** use `@` to find a saved person or business and `#` to find or create a tag. A unique full contact name links automatically. A draft on a contact’s page keeps that contact.
- **Suggestions** appear as you type. Tap a result or use **↑/↓** and **Enter** to accept it. **Escape** closes the list. **Backspace** immediately after a selection restores the previous text. With the list closed, **Enter** saves.

#### Task controls and views

- In a task title, **Tab** nests the draft under the task above it. **Shift+Tab** moves it up one level. When the draft cannot move in that direction, the shortcut moves keyboard focus as usual.
- In Day, **New task** opens the full task editor and preserves any inline draft. In Inbox, **New task** focuses the inline composer. Task scheduling supports a time range, daily or weekly repeats and an optional end date. **New habit** opens a separate dialog for the selected day with a name, description, label, weekdays and time slots. The task draft stays in place. Missed habits stay unchecked on that day. Unfinished recurring tasks can appear in Overdue.
- Inbox also includes Markdown checkboxes from regular notes. Click a title to jump to the source line. Checking or reopening a row changes only the checkbox marker. EventZoid skips managed calendar notes during discovery and adds no metadata to regular notes.
- Press **Shift+Enter** after the title to add a description. Press it again for another line. **Enter** saves the task. In **Event details**, choose **Add description** or the pencil beside existing text. Enter adds a line. Click **Save** or press **Cmd+Enter** (**Ctrl+Enter** on Windows and Linux). Escape cancels. For repeating tasks, the editor indicates whether you are editing the series or a separately edited occurrence. The calendar note keeps each line as a Markdown bullet under the checkbox.
- Use the controls below the title to schedule, tag or choose a calendar. The start and end clocks sit below **No date**. Picking a time without a date selects today. A positioned draft inherits its anchor's calendar. **Weekend** picks the next Saturday, including today. Change it to Sunday under **Calendar settings → Schedule → Weekend shortcut** and save the schedule.
- Type in **Tags** to filter existing task tags. Use the up and down arrows and **Enter** to select a result or **Enter** to create a tag when nothing matches. Backspace in the empty field removes the last tag. You can also write `#tags` in the title.
- Open **EventZoid Inbox** to switch between **Inbox**, **Upcoming** and **Tags**. Expand **Completed** below the Inbox composer to load finished task trees and checked note tasks. Collapse it to unload those rows. **Upcoming** and **Tags** hide fully completed trees. Checked subtasks stay with an unfinished tree.
- In **Upcoming**, drag a task from Overdue or any date onto another date’s heading or list. Timed tasks keep their start time and duration. For repeats, choose one occurrence or the whole series. Dropping an undated subtask on another date schedules it as all-day. Within a group, drag to reorder or nest tasks.
- Click a task to open details. A parent above the task card links to its own details. The pencil still opens the editor. Choose **No date** in quick add or turn off **Schedule task** in the editor to leave a task in Inbox.

Use **Calendar settings → Display → Habit placement** in Week to choose **Day header**, **Inline in calendar**, or **Hidden**. Inline habits sit at their scheduled time or the start of their time window, and **Any time** habits stay in the header. Check off habits in Day.

**Calendar settings → Time windows** sets the shared hours for Morning, Noon, Evening, and Night. An end time earlier than the start means the window ends the next day. Routine data stays in the Obsidian vault.

Use the pencil on a habit row to rename the habit, change its label, weekdays, or timing, or to archive or delete it. **Calendar settings → Habits** lists all available habits with individual **Edit**, **Archive** and **Delete** buttons. Schedule edits start on the selected date and apply until the next existing schedule change. **Archive** stops the habit from the selected date and keeps earlier days and their check-ins. **Delete** permanently removes the habit and all its check-ins from every day. To delete an archived habit, open a day from before it was archived.

Checking a habit slot records the date and time you clicked. Unchecking clears that timestamp, and checking again saves a fresh one. Habit definitions live in `EventZoid Habits/routines.json`, with a separate log per tracked date in `EventZoid Habits/Logs/`.

## Projects

Open **EventZoid: Open Projects** from the command palette or use the folder icon on the ribbon. The panel docks on the right, so it can stay visible beside Day or Week.

- **New project** needs just a title. Use **Tasks links** for the web address of a board or issue list and **Git link** for the repository’s web address. Existing tracker links appear under **Tasks links**. Open the project and click **Tasks** or **Git** to visit either page in your browser.
- Set **Default task calendar** to preselect a calendar for new tasks in this project, including when you choose the project in quick add or the task editor. You can override it for one task. Existing tasks stay put and subtasks inherit their parent’s calendar. Choose **No preference** to clear the default.
- Search projects by title or description. Pinned projects come first. Select a title to see the full description and assigned tasks.
- In an active project, click **New task** or type below the task list. Press **Enter** to save. The composer stays assigned to the open project for the next task. Tasks are unscheduled unless you pick a date.
- Once a task and all its subtasks are complete, the whole tree moves below the composer. Click **Completed** to collapse or expand the list. Reopening a task brings its tree back above the composer.
- Hover over a non-repeating task in an active project and click **Add sub-task** to create a child in the same project and calendar. Subtasks nest under their parent even across dates. Use the chevron to collapse or expand a branch. If the parent is outside the project, the subtask appears at the top level.
- On desktop, drag an existing task onto the **middle** of another task in the same calendar to make it a subtask. Drop at the top or bottom edge to move it before or after that task. Repeating tasks must stay at the top level.
- Change **Status** to **Parked** to remove a project from active lists and clear its pin. Set **Resurface on** to bring it back on a future date, or leave it blank until you reactivate it. **Finished** projects stay in the searchable archive. Existing assignments and dates stay intact in either state.
- **Pin to Day** keeps up to three projects above Tasks on every day. Click a title to see the full description and assigned tasks from visible calendars. Click a site icon or arrow to open the linked page. Linear, Jira, Todoist, GitHub and GitLab icons are bundled locally using [Simple Icons](https://github.com/simple-icons/simple-icons).
- Choose a **Color** when creating or editing a project. It appears in the Projects list, the project header, pinned Day pills and small project labels on assigned tasks in Day, Inbox and Upcoming. Pick **Default** for a neutral label. Task calendar colors stay independent.
- The pie after each project title in Projects and Day shows the share of assigned tasks checked off across all dates. Hover for the percentage and count. Each assigned checkbox counts once, including subtasks and recurring tasks. Cancelled tasks and hidden calendars are excluded.
- Choose **Project** in the task composer or change it in the task editor. Each managed task can belong to one project, independently of its calendar, tags and parent. A recurring task belongs to the same project across occurrences. Select the project title in task details to open its description and task list. Habits and ordinary note checkboxes stay separate.
- Use the pencil to edit or delete a project. Deletion leaves its tasks in place and they appear unassigned. Project records live in the vault’s EventZoid plugin data. Managed tasks store a project ID in their existing metadata.

## Contacts

Run **EventZoid: Open Contacts** or click the contact card on the ribbon. Choose **New contact**, pick **Person** (silhouette) or **Business** (storefront), and enter a name. Notes, phone, email, website, Instagram and color are optional.

- Enter an **Instagram** username, @handle or profile link. EventZoid saves just the username. Click the @handle in contact details to open the profile.
- Use **Add link** for each additional web address on a person or business. Use the × beside a link to remove it. Blank rows are skipped when you save.
- Website and extra links show local icons for recognised sites, including Instagram, LinkedIn, Facebook and GitHub. Other sites keep the external-link arrow. EventZoid checks the address without contacting the site.
- Search by name, type, notes, phone, email, website or Instagram handle. Open a name to see its details and tasks from visible calendars. Use the pencil to edit or delete it.
- Create a task on a contact’s page to link it automatically. After you save your first contact, **Contact** also appears in the task composer and editor. One task can link to both a contact and a project. A recurring task shares its contact across occurrences.
- Contact details live in the vault’s EventZoid plugin data. Managed tasks store only the contact ID. Deleting a contact leaves its tasks and their project assignments intact.

## Memo

Run **EventZoid: Open Memo** or use the Memo ribbon icon. Memo opens the most recently edited item beside a list grouped by day of last edit. Click a memo to open its tab. Middle-click a tab or use its close button to close it. **New memo** creates an ordinary Markdown file in `EventZoid Scratch/` and opens it in a Memo tab. Use the calendar ribbon icon or **EventZoid: Open week view** to return to the calendar.

To make your New note shortcut open Memo from anywhere in the vault, move the binding from Obsidian’s **Create new note** to **EventZoid: New memo** in **Settings → Hotkeys**.

On desktop, **Mind map** opens a live outline beside the current memo or below it in narrow panes. Use a single `#` heading or a single parent bullet as the root. Otherwise the memo name becomes the title. Add branches with subheadings, nested bullets, numbered lists and tasks. Body paragraphs, properties and fenced code stay in the editor. Images appear as plain labels. The preview runs locally without any extra plugins.

Put ` -- ` between a title and its description to show the description under the branch line. Only the first standalone separator splits the label.

```md
- Radio station supply run
  - Batteries -- Bring two spare sets for the handheld radios.
  - Radio check -- Call the station before leaving.
```

**Classic** grows to the right. **Two-sided** alternates branches around the root. Each memo starts in Classic with a maximum text width of **340 px**. Adjust **Wrap at** to change the width for the current tab. Switching tabs preserves these choices until the tab or view closes.

Click a branch to fold it. Drag the background to pan, use the bottom controls to zoom or fit, and use the top-right button to expand the map or return to split view. Edit the Markdown to change the map. The preview follows the Obsidian theme and leaves existing Markmap settings in the file untouched.

**New canvas** saves a `.canvas` file in `EventZoid Scratch/` and opens the native Canvas editor in a Memo tab. Canvases appear in the same date-grouped list as your memos. Enable the built-in **Canvas** plugin to create or open them.

Use the trash icon next to a memo or canvas and confirm **Move to Trash** to remove the actual file from the vault. If its tab is open, it closes.

## Workspaces

Use the **Switch EventZoid workspace** ribbon button to load a saved workspace or open **Manage EventZoid workspaces**. New workspaces save the current layout and open tabs. Edit the name, icon or color, or choose **Replace saved layout with the current layout** to update the snapshot. Deleting a workspace removes its snapshot.

## Assist

Run [Llama.app](https://github.com/ggml-org/Llama-macOS) and open **Assist** in Week. Choose an installed model and click **Sum week** or **Sum range** in five-day view. EventZoid sends the text of Markdown notes created during the visible dates to the local Llama server and shows the reply in a modal. It reads Llama.app’s local port on macOS and remembers your model in this vault. Closing the summary cancels the request.

Use the refresh icon next to the picker to fetch the latest model list. **Model settings** saves temperature, reply length, and reasoning separately for each model in this vault. For Qwen2.5-Coder 3B Instruct Q4_K_M it also offers a copyable 8K, single-slot launch preset for Llama.app.

## License

EventZoid is distributed under the [Mozilla Public License 2.0](LICENSE). The built `main.js` includes the source link and license notices for bundled dependencies.
