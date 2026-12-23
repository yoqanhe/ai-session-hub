# Changelog

## Unreleased · 0.1.0 candidate

- Single-use resume and opt-in incremental Cursor/Codex handoffs on prompt submission.
- Shared tasks, versioned checkpoints and local SQLite search across six clients.
- Summary-first handoff with three recovery modes and a per-response token cap.
- macOS manager with Markdown previews, theme switching and client selection.
- Cursor and Codex setup, optional Stop hooks and file-backed chat visibility checks.
- Portable skill templates, synthetic examples, local privacy checks and bundled licenses.

### Upgrade notes

Quit all older Hub windows before replacing the application. Builds no longer ship
the legacy runtime.json with absolute paths. Install integrations again after
moving the app. Existing project databases stay in their configured data directory.
No public release has been made as part of this preparation.
