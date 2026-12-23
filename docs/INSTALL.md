# 安装与卸载 / Installation

## 从源码构建 / Build locally

需要 macOS、Xcode Command Line Tools、Git 和 Node.js 22.18+。建议使用官方 Node 22 发行包。构建时 npm 需要访问依赖源。以下命令在源码目录执行。

Use macOS with Xcode Command Line Tools and a full Node.js 22.18+ installation. From the project root run

```bash
node --version
xcrun --find swiftc
npm ci
npm run privacy
npm test
npm run desktop
codesign --verify --strict "dist/AI Session Hub.app"
```

若构建找不到 Node 许可证，设置 `NODE_LICENSE_FILE` 指向与当前 Node 版本一致的完整 LICENSE 后重新构建。不要用项目自己的 MIT 文件代替。

If your Node installation omits its license, set `NODE_LICENSE_FILE` to the complete LICENSE of the exact Node release and rebuild. The app embeds that runtime for its architecture. The build is ad-hoc signed without Apple notarization.

## 启动 / Start

1. 退出旧版，再将应用放到固定位置。仅试用模拟数据可执行 `npm run demo`，在浏览器打开 `dist/demo.html`。
2. 在「环境管理」按需安装 Cursor 或 Codex。安装会修改当前用户的命令、技能、MCP 和 Hook 配置。重启客户端，检查并确认是否信任 Hook。
3. 选择项目，执行「同步历史」，预览后再关联。Claude Code 与 Qoder 的 Hook 可单独启用。各端能力见[使用指南](../desktop/guide.md)。
4. 首次使用编辑器桥接时会安装本地 VSIX。只有在信任该构建时才允许打开外部链接或执行命令。

Quit older versions first. Keep the app at a stable path. Follow the [English walkthrough](../README.en.md#hand-off-a-task). Client apps and CLI executables must be installed separately. Review any prompt to install a bridge or trust a hook.

## 升级与卸载 / Upgrade and remove

移动应用前请先关闭额外 Hook，在「环境管理」卸载接入，再退出应用。替换后从新路径重新安装。卸载接入不会删除本机数据库、第三方客户端及其聊天。如需移除本地桥接，在编辑器扩展管理中卸载 AI Session Hub — Open Chat。

Before moving or removing the app, disable additional hooks and uninstall the managed integrations. Remove the optional bridge in your editor. Reinstall integrations after moving the app. Data retention and removal are described in [SECURITY.md](../SECURITY.md).
