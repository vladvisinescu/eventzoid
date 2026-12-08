# EventZoid

EventZoid is an Obsidian Desktop week calendar with live, read-only Google events, vault-local shadow events, and Markdown notes grouped by date.

## Build and test

Run `node scripts/build.cjs` and `node --test`. The plugin package is built in `dist/eventzoid/`. For a manual install, copy that folder into the test vault’s `.obsidian/plugins/`, then enable **EventZoid** under **Settings → Community plugins**. Open it with **EventZoid: Open week view** in the command palette.

## Connect Google

1. In [Google Personal mode](https://console.cloud.google.com/auth/overview/personal), create a **Desktop app** registration under the Google account whose calendar you want to see. Download its JSON file. Enable the [Google Calendar API](https://console.cloud.google.com/apis/library/calendar-json.googleapis.com) in the same project.
2. Run **EventZoid: Google Calendar sign-in**. Select the downloaded JSON and choose **Sign in with Google**. Finish authorization in your browser and return to Obsidian.
3. EventZoid reads the primary calendar and the calendars selected in Google. Use the cloud button in the Week toolbar to refresh or disconnect. Google tokens are stored in Obsidian’s local secret storage.

## Calendar and notes

- The toolbar’s **+** creates a shadow event in this vault. Edit or delete it from its event pane. Repeating events support daily and weekly patterns, with **This occurrence** and **Whole series** actions. Weekly rules can include multiple weekdays.
- Click any event and choose **Open notes sidebar**. The sidebar lists the date’s notes below the event details. **New note** creates a Markdown file and opens it in Obsidian’s editor beside the week view. Click a note in the list to open it in the same editor pane.
- Notes created by EventZoid live under `EventZoid Notes/`. A Markdown note with the `eventzoid-date` property appears on that date’s cards. The event that led to a note can move while the note stays with its date.
- Use **Work hours** in the toolbar to set the faint background range. EventZoid uses the vault’s current theme.
