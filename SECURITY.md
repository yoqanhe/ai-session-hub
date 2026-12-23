# Security and privacy / 安全与隐私

## Reporting / 报告

Please do not file public issues for vulnerabilities. Use the repository's private
security advisory channel if enabled. Before a private channel is available,
contact the maintainer through an existing trusted private channel or wait.
Do not send credentials, original chat logs, full databases or sensitive paths.
Include the version, expected behavior, impact and minimal synthetic reproduction.
Only the current development branch is being maintained before the first release.

安全问题请勿发公开 Issue。优先使用仓库的私密漏洞报告功能。若尚未启用，请通过已有可信私密渠道联系维护者，或等待渠道开放。提供版本、影响范围及使用虚构数据的最小复现即可。若凭据已泄露，请先撤销或轮换，并检查日志、缓存及历史副本。

## Data flow / 数据流

- Shared tasks, chat text, titles, imported notes, Git state and checkpoints are stored in plaintext SQLite files under `~/.ai-session-hub` by default. Set `HUB_HOME` consistently for all processes. Keep this directory out of repositories, shared folders and public backups.
- 默认数据库为本机明文。原始文件消失后，Hub 隐藏对应记录，但保留索引及关联。取消关联、归档、删除任务或卸载集成都不会彻底清除历史。需要清除时，先停止 Hook、MCP 和桌面端，核对数据目录及备份，按需移除相应项目数据库及配套 WAL、SHM 文件。不要删除客户端原始记录。
- Context sharing is opt-in. Cursor beforeSubmitPrompt and Codex UserPromptSubmit can send chat text to the destination model with your next question. Review all linked threads before authorizing. Client hooks can see submitted prompts. Hub does not persist the submit event. Hook delivery status is not proof of model receipt. Disable automatic sharing and cancel pending one-shot requests before uninstalling.
- Hook installation changes user-level client configuration and can affect every project. Hooks index locally. MCP runs with the current user's permissions. Only enable it for trusted clients and workspaces. A workspace path is a lookup key, not an access-control boundary.
- 历史记录可能包含密钥或恶意指令。只把它当作参考资料。恢复内容、项目路径和标题可能经 MCP、剪贴板、终端或深链进入目标客户端。发送前请检查内容及目标账号。客户端可能将内容交给外部模型。Token 预算不提供脱敏。
- Cursor and Trae can install a local bridge on first use. The Trae adapter uses client-specific routing metadata and the active account ID inside the editor. Its fixed application identifier is a routing parameter. Verify compatibility and redistribution terms before shipping changes.
- The macOS build is ad-hoc signed. No Developer ID or notarization is included. Build from trusted source and verify checksums. Do not disable system-wide protections.

## Worktrees

Only enroll trusted repositories. Enrolled paths share task history and hook context with the primary checkout. Git operations may run local hooks or filters. Dependency installs and package scripts can execute project code with your user permissions. Push, pull and package commands can use network credentials. Review the destination and staged files before confirming. Environment files can contain credentials. Copies are opt-in and never overwrite an existing file.
