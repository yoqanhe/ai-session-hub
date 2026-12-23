# AI Session Hub

[简体中文](README.md) · English · [Download](https://github.com/yoqanhe/ai-session-hub/releases/latest) · [Installation](docs/INSTALL.md) · [Development](docs/DEVELOPMENT.md) · [Privacy](SECURITY.md)

Continue a development task across coding assistants on one Mac. A shared task links native chats in the same workspace, keeps versioned checkpoints and retrieves history on demand. The desktop UI currently uses Chinese labels. This is a source preview, independent of the client vendors. A macOS package is published on [GitHub Releases](https://github.com/yoqanhe/ai-session-hub/releases/latest); building from source is also supported.

![Task and destination selector with synthetic data](docs/images/overview.png)

## Try it locally

**Direct download (recommended):** get `AI-Session-Hub-macOS.zip` from [GitHub Releases](https://github.com/yoqanhe/ai-session-hub/releases/latest), unzip it, and move `AI Session Hub.app` to a stable location such as your Applications folder. The app is not notarized by Apple, so on first launch right-click it in Finder and choose **Open** to confirm; see the release notes for details. Verify the download with the accompanying `.sha256` file:

```bash
shasum -a 256 -c AI-Session-Hub-macOS.zip.sha256
```

**Build from source:** install Node.js 22.18 or later and Xcode Command Line Tools. From the source directory run

```bash
npm ci
npm run desktop
npm run demo
open dist/demo.html
```

The demo is an offline browser page with fictional tasks. Try selecting a tool, expanding a conversation, filtering by source and switching themes. It cannot launch clients or install hooks. To use the actual app, open `dist/AI Session Hub.app` in a stable location.

**Chat text and Git metadata are stored in plaintext locally.** Read [SECURITY.md](SECURITY.md) before indexing a workspace. Review handoff content before sending it to a client or model.

## Hand off a task

1. Choose the project root with **选择项目**. Use the same real directory in each client.
2. Click **同步历史**, create a task with **新建**, preview a conversation and select **关联到当前任务**.
3. Save a concise checkpoint with **编辑交接摘要**. Switch to a destination and click **继续对话** or **新建对话**. Check the workspace before submitting any prefilled command.
4. **环境管理** installs or removes Cursor and Codex integrations for the current user. Review changes and restart clients. Enable optional Hook switches individually. A configured hook may still require approval in the client.

| Client | History | Handoff |
| --- | --- | --- |
| Cursor | Local transcripts, Stop hook | Editor bridge or prefilled draft |
| Codex | Local sessions, Stop hook | Thread or new draft via deep link |
| Claude Code | Main JSONL sessions, Stop hook | CLI resume or registered link |
| Qoder | Project transcripts, Stop hook | CLI if it recognizes the session, IDE for new chats |
| DeepSeek Harness | Local v4 compressed logs | Single terminal turn, Enter to send |
| Trae / Trae CN | Local memory summaries | Version-dependent editor bridge |
| Other tools | Manual paste | Review and copy a portable handoff |

The project chat view checks indexed records on focus and every ten seconds while active. Missing files are hidden, with cached text retained. Use manual sync for new files without hooks. Imported notes have no native thread to reopen.

![Markdown preview using sample history](docs/images/history.png)

## Context in existing Cursor and Codex threads

Select a destination to include all other linked chats by default, or choose **自定义同步** in the linked chats header and pick a source and destination thread. Toggle tools or individual chats and set a cap per chat (1–100 messages or turns, default 5 messages). Choose **最近消息** for recent history within the token budget. Cursor and Codex load the selection on the next prompt within 15 minutes. Paste the copied context manually in other tools.

Automatic context is off by default. Confirm **自动上下文同步** for the listed conversations. Stop hooks index turns and submit hooks attach new messages from the opposite client, up to 1500 tokens per prompt. Each destination has its own offset. This requires compatible, trusted hooks. Global revocation, archiving or changing bindings requires new consent. No prompt is submitted by Hub.

## CLI and MCP

From the target project directory, replace the example path and task ID.

```bash
hub=/absolute/path/to/ai-session-hub/hub.mjs
node "$hub" create '{"title":"Offline maps"}'
node "$hub" list
node "$hub" bind '{"id":"TASK_ID","native":"cursor:CHAT_ID"}'
node "$hub" checkpoint '{"id":"TASK_ID","revision":0,"agent":"cursor","summary":"Cache ready. Test reconnect."}'
node "$hub" resume TASK_ID --default
node "$hub" search '{"id":"TASK_ID","query":"cache"}'
```

Use the latest revision when writing a checkpoint. To connect another trusted stdio MCP client, set its command to the absolute Node executable and its arguments to `["/absolute/path/to/ai-session-hub/hub.mjs","mcp"]`. Supply the absolute workspace path to the session tools. See the [configuration examples](README.md#两端接入).

Use `$session resume TASK_ID` in Codex or `/session resume TASK_ID` in Cursor. Omit the ID only for a single active task.

| Mode | Contents |
| --- | --- |
| `--lite` | Task and latest summary |
| `--default` | Summary, Git state and post-checkpoint messages, or the last two per chat without a checkpoint |
| `--full` | Summary, Git state and recent history within the token budget |

The default cap is 4096 estimated tokens per resume response. Set `HUB_TOKEN_BUDGET` for the service or lower it with `--budget` (minimum 256). The cap excludes other calls, model responses and protocol overhead. Check `budget.truncated` before assuming the full history is present.

[Contributing](CONTRIBUTING.md) · [Changelog](CHANGELOG.md) · [MIT license](LICENSE) · [Third-party notices](THIRD_PARTY_NOTICES.md)

### Git worktrees

Open the main checkout and choose **工作区**. Create or enroll a linked checkout, bind a task and launch a client in that directory. Enrolled checkouts share the task database. Existing chats retain their original directory. The desktop offers change previews, package setup, staging, commits, fast-forward pulls, pushes, merge checks and cleanup. Removing a checkout keeps its branch and chat history. See the [desktop guide](desktop/guide.md).
