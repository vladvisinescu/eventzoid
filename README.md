# EventZoid

EventZoid is a daily planner for Obsidian. Capture tasks in Inbox, schedule them in Week, and use Day to work through your tasks, track habits and write your journal. Projects, contacts, memos and saved layouts share the same vault. The core planner works offline without an account.

**[0.11.0 is a public beta](https://github.com/vladvisinescu/eventzoid/releases/tag/0.11.0)** for Obsidian 1.11.5 or later. Desktop has the full workspace. [Mobile](#mobile) is experimental.

![Day with a journal, habits and tasks alongside the Platform 42 project](docs/screenshots/day-and-projects.png)

## Install and start

### BRAT (recommended)

Start in a test vault. [BRAT](https://github.com/TfTHacker/obsidian42-brat) installs EventZoid from GitHub and can keep it updated as new betas are published.

1. In Obsidian, open **Settings → Community plugins → Browse**. Install and enable **BRAT**.
2. Open the command palette and search for **BRAT** → **Add a beta plugin for testing**.
3. Paste `vladvisinescu/eventzoid` and choose **Latest version** to follow updates. Choose **0.11.0** instead to stay on this beta.
4. Select **Add plugin**, then check that **EventZoid** is enabled under **Settings → Community plugins**.

### Manual installation

Download `main.js`, `manifest.json` and `styles.css` from the same [GitHub release](https://github.com/vladvisinescu/eventzoid/releases/tag/0.11.0). Put them directly in `<vault>/.obsidian/plugins/eventzoid/`, restart Obsidian and enable EventZoid. When updating, disable the plugin and replace only those three files so your settings stay intact.

### Try your first task

Search the command palette for **EventZoid: Open Inbox**. Type `Review pull request tomorrow at 9 #work` and save. Name your first task calendar when prompted. Open **Day** and select tomorrow to see the task.

## Mobile

Tap the four-square icon to switch between **Day**, **Week**, **Inbox**, **Memo**, **Projects** and **Contacts**.

- **Day** opens on today’s journal. Tap the date to jump directly to another day.
- **Week** scrolls continuously through local tasks and habits. Tap the month to jump, a date to open Day, or **+** to add a task. Check off a habit or task right in the agenda. Habits appear only for today and past dates in both Week and Day. Browsing Week leaves journals untouched.
- **Inbox** keeps Upcoming and Tags handy. Tap a task to edit or use **…** to reschedule, organize subtasks and open linked notes. Return adds a new line in descriptions. Tap **Add** to save.
- **Projects** lets you create, pin, edit and delete projects. Deleting a project keeps its tasks. Use **Contacts** to manage people and businesses.
- **Memo** opens Markdown notes in Obsidian’s editor. Use Back to return to the list.

External integrations, the desktop calendar grid, Home, Brain dump, saved layouts, mind maps and Canvas in Memo are desktop features.

<img src="docs/screenshots/mobile-agenda.png" width="300" alt="Week agenda with timed habits and colour-coded tasks for Friday and Saturday">

*Browser preview of the mobile build at 390 px with Ona’s demo data. Obsidian’s native controls and theme may differ.*

## Desktop guide

[Week and calendars](docs/guide.md#calendar-views-and-settings) · [Day and habits](docs/guide.md#day-dashboard) · [Quick add](docs/guide.md#quick-add-and-task-views) · [Projects](docs/guide.md#projects) · [Contacts](docs/guide.md#contacts) · [Memo](docs/guide.md#memo) · [Workspaces](docs/guide.md#workspaces)

![A Markdown memo and its mind map beside the task Inbox](docs/screenshots/memo-and-inbox.png)

Both desktop screenshots use the fictional Ona Vellut demo vault. Some toolbar controls have changed since these captures.

## Data and privacy

EventZoid has no telemetry. It reads Markdown across your vault to find checkboxes and linked notes. Checking a task from a regular note edits that note. Opening Day can create a journal. The plugin also writes task calendars, notes, habit logs and memos in the vault. Contacts, projects, settings and workspace layouts are in the plugin’s `data.json`. Include that file if you want to sync those records. Your sync service may copy all of these files to other devices.

**Private** hides a calendar in the interface. Its Markdown stays readable. When EventZoid detects damaged task metadata, it skips the damaged tasks and blocks changes to that calendar. Check the named file against a known good copy before editing its metadata. If another device changed an open task, reopen it to see the latest version.

Optional desktop features use the following services. Google, Zoho and Todoist require accounts and use Obsidian secret storage for credentials. Keep credentials, client files and vault data out of issue reports.

| Feature | What it accesses |
| --- | --- |
| Google Calendar | Opens Google sign-in in your browser and listens temporarily on `127.0.0.1` for the callback. Reads calendars and events. Creating and rescheduling events require separate write access. |
| Zoho Calendar | Reads calendar lists and events at your selected Zoho data centre. |
| Todoist | Reads projects and tasks. Checking a task sends a completion request to Todoist. |
| Weather | Sends your city search and the selected location’s forecast coordinates to [Open-Meteo](https://open-meteo.com/). |

## Build and test

Use Node.js 24 and pnpm 11.25.0. Run the following in the repository root.

```sh
pnpm install --frozen-lockfile
pnpm test
pnpm build
pnpm check:release
```

The installable files are in `dist/eventzoid/`. See the [release checklist](docs/release.md) for native testing and distribution.

## License

EventZoid is distributed under the [Mozilla Public License 2.0](LICENSE). The built `main.js` includes the source link and license notices for bundled dependencies.
