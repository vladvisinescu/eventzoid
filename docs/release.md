# Releasing EventZoid

The first public beta, [0.11.0](https://github.com/vladvisinescu/eventzoid/releases/tag/0.11.0), was published on **2026-12-30 at 08:43:15 UTC**. The beta period starts at publication. Keep versions numeric and mobile experimental.

### 0.11.0 verification

- All 186 tests passed. The three public downloads matched the clean build byte for byte.
- BRAT 2.2.0 installed and enabled 0.11.0 using **Latest version** in a fresh Obsidian 1.16.2 desktop vault. Week opened, and a completed Inbox task survived disabling and re-enabling EventZoid.
- Chromium previews at 320, 390 and 430 px confirmed the textured task edges and checkbox alignment. Physical phone, sync, upgrade and minimum-version checks remain open.

## Before publishing a beta

- [ ] Review the [code review](review-0.11.0.md), pending changes and full history for personal information, credentials, private paths and licensing. A file removed today remains in Git history. Check that the release source URL will be public.
- [ ] Match the version in `manifest.json` and `package.json`. Use a clean checkout with Node 24 and pnpm 11.25.0. Run the [build and test commands](../README.md#build-and-test), then `node scripts/check-release.cjs 0.11.0` with the actual candidate version.
- [ ] Run the native checks below on the actual three files. Record versions, devices and results. Fix data loss, startup failures and regressions before publishing.
- [ ] Review the built-in desktop dependencies and platform guards against the [directory requirements](https://docs.obsidian.md/community-directory/submission-requirements-for-plugins). The manifest enables mobile. Desktop uses Node and Electron for Google sign-in and other features. Simulated mobile checks cannot establish eligibility for the directory.
- [ ] Use only fictional data in public examples. Keep announcements separate from the build and release steps.

## Native checks

Use disposable vaults and test accounts. Include the minimum supported Obsidian version (1.11.5) and a current version where available.

| Environment | Check |
| --- | --- |
| Clean desktop | Install the three files. Enable, disable and re-enable. Create a calendar, use quick add, drag a task in Week, edit a description, create a subtask, check off a repeat and inspect the Markdown. Restart and confirm persistence. |
| Desktop upgrade | Upgrade a populated 0.10.x test vault without replacing plugin data. Check journal text, notes, habits, tasks, private visibility, projects, contacts, settings and workspace tabs. Restore a layout containing the retired panel. Verify sibling tabs and saved layouts survive. |
| Desktop tools | Check Brain dump, Memo, mind maps, Canvas, Home, workspaces, theme contrast and a pop-out window. Test offline startup and verify no unexpected connections. |
| Opt-in integrations | Check Google read, write consent, refresh and disconnect. Check Zoho read-only, Todoist completion and weather. Confirm missing credentials and unavailable services leave local work usable. |
| Phone | On a phone, scroll across weeks in both directions. Jump to a date, check off a task and habit and compare with Day. Verify that only opening Day creates a journal. Try a repeat, a hidden calendar, multiline entry, linked notes, project creation and deletion, and returning to Upcoming and Memo. Check rotation, resume and restart. |
| Sync | Sync an isolated test vault including plugin data. Edit contacts on the phone and change a desktop setting. Confirm both persist. Try saving a stale task editor after syncing a change and confirm the newer text survives. Avoid concurrent live-vault edits. |

## GitHub prerelease

1. After approval, push the reviewed commit and tag it with the exact numeric version, for example `0.11.0`. Use a new patch version for each subsequent beta fix.
2. The [workflow](../.github/workflows/release.yml) tests and builds on pull requests, main and numeric-leading tags. Successful pushes keep the three verified plugin files in the **eventzoid** artifact for 30 days. It rejects a tag that differs from the manifest. Only the tag job can create a **draft prerelease**.
3. Inspect the draft, release notes, experimental mobile limitations and source link. Confirm the attached assets are exactly `main.js`, `manifest.json` and `styles.css`, with no vault data. GitHub adds its own source archives.
4. Publish the prerelease manually when ready. Confirm the published files install in a clean vault, including through [BRAT](https://docs.obsidian.md/plugins/releasing/beta-testing). Record the actual start time and track reports on GitHub.

## Official listing

Wait **at least 14 full days after the first public beta**. Continue testing for longer if issues remain. Close critical issues, repeat the native checks, resolve mobile eligibility and check [developer policies](https://docs.obsidian.md/community-directory/developer-policies). Verify the documentation, privacy disclosures, license, author, plugin ID and minimum version. Update the version compatibility mapping if the minimum changes.

Prepare **1.0.0** through the same checks. Every draft starts as a prerelease, so clear the prerelease flag manually for the stable release. Verify the public release installs, then follow the [official submission process](https://docs.obsidian.md/plugins/releasing/submit-plugin). The workflow never submits a directory entry.
