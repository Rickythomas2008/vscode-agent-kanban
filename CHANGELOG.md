# Changelog

## 0.2.0 - 2026-12-01

- Watch the Copilot session-state and team-memory folders and refresh the board about 1–2 s after a session writes its transcript, todo database or run record; the 300 s timer is now only a fallback.
- Re-check every `agentProgress.activeCheckSeconds` (default 20 s) while any session is running, so progress keeps moving even when no file change is observed.
- Treat `inuse.<pid>.lock` with a live process as "running", so a working session is not missed when its transcript is quiet or its timestamps are stale; a lock left by a closed host is ignored.
- Show the currently executing session title on the project card ("正在执行"), and add the running session count to the status bar.
- Include `session.db-wal` / `session.db-shm` in activity timestamps and in the todo cache key, and keep the last good todos when a read races a writer.
- Refresh in place: only the board body is replaced, so the filter text and scroll position survive background updates.
- New settings: `agentProgress.watchSessionFiles` (default on) and `agentProgress.activeCheckSeconds` (default 20).

## 0.1.9 - 2026-11-27

- Check project progress on a background timer every 300 seconds (`agentProgress.progressCheckSeconds`), including while the dashboard is closed; the status bar shows the last check time and cadence.
- Log every check with its trigger and duration, and skip overlapping checks instead of queuing them.
- Deprecate `refreshIntervalMinutes`; it is still honoured when explicitly set.

## 0.1.8 - 2026-11-27

- Derive session activity from the newest of `workspace.yaml`, `events.jsonl`, `session.db` and folder timestamps so resumed conversations no longer look days old.
- Add a "running" state (default 30 minutes of real activity) and only send running projects to the in-progress lane; day-long activity is labelled separately.
- Aggregate project todos over the recently active sessions instead of the newest session only, merging repeated todo ids with the newest status.

## 0.1.7 - 2026-11-27

- Treat a blocked session todo as pending once all of its recorded prerequisites are complete; keep session data read-only.

## 0.1.6 - 2026-11-27

- Restore an Activity Bar sidebar view with actions to reopen the editor dashboard and refresh data.
- Run the local-data extension in the UI host to avoid remote-host path mismatches.

## 0.1.5 - 2026-11-26

- Add a persistent status bar shortcut to reopen the dashboard after its editor tab is closed.

## 0.1.4 - 2026-11-26

- Remove machine-specific project-root defaults.
- Add Marketplace metadata, privacy details, a PNG listing icon, and release documentation.

## 0.1.3 - 2026-11-26

- Open the dashboard in an editor tab when the extension activates.
- Remove the Activity Bar container and sidebar view.
- Keep the dashboard command for reopening the tab.

## 0.1.2 - 2026-11-26

- Add read-only Kanban lanes for pending, in-progress, blocked, completed, and untracked projects.
- Show an in-progress WIP indicator and prioritize blocked projects.
- Filter projects by recent execution records.

## 0.1.1

- Open project folders and Copilot sessions from the dashboard.
- Verify editor-tab session opening and provide fallback actions.

## 0.1.0

- Aggregate local project, session, todo, Git, and closeout data.
- Add the VS Code dashboard and JSON snapshot export.
