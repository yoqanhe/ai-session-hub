# AI Session Hub

简体中文 · [English](README.en.md) · [下载安装包](https://github.com/yoqanhe/ai-session-hub/releases/latest) · [安装](docs/INSTALL.md) · [开发](docs/DEVELOPMENT.md) · [安全与隐私](SECURITY.md)


同一台 Mac 上的 Cursor、Codex、Claude Code、Qoder IDE、DeepSeek Harness 和 Trae 可共享开发任务。每个项目有独立的 SQLite 数据库。原生聊天可以多对一绑定到共享任务，交接时优先读取最新结构化摘要，按需检索历史。

![用模拟任务在不同工具之间继续对话](docs/images/overview.png)

**本地数据默认以明文保存。** 使用前请阅读[数据保留与隐私说明](SECURITY.md)。本项目与各客户端厂商无隶属关系。macOS 安装包已发布到 [GitHub Releases](https://github.com/yoqanhe/ai-session-hub/releases/latest)，也可从源码构建。

## 桌面版快速开始

**直接下载（推荐）：** 前往 [GitHub Releases](https://github.com/yoqanhe/ai-session-hub/releases/latest) 下载 `AI-Session-Hub-macOS.zip`，解压后将 `AI Session Hub.app` 放到固定位置（如「应用程序」文件夹）。应用未经过 Apple 公证，首次打开时在 Finder 中右键点击应用选「打开」确认放行，详见 Releases 说明。可用随附的 `.sha256` 文件校验完整性：

```bash
shasum -a 256 -c AI-Session-Hub-macOS.zip.sha256
```

**从源码构建：** 在 macOS 安装 Node.js 22.18+ 和 Xcode Command Line Tools 后，在源码目录执行以下命令。

```bash
npm ci
npm run desktop
open "dist/AI Session Hub.app"
```

想先试用界面，可在构建后执行 `npm run demo`，用浏览器打开 `dist/demo.html`。切换工具、展开关联消息或在项目聊天中按来源筛选。演示页只使用虚构数据，不会调用本机客户端。

![深色模式下的 Markdown 预览](docs/images/history.png)


将 AI Session Hub.app 放在固定位置，启动后打开「环境管理」，可一键安装两端或单独安装 Cursor、Codex 的接入配置。应用内置 Node、SQLite、Hub 和运行依赖，无需手动安装 npm 包。重载客户端并按提示确认 Hook 信任。点击「使用文档」可离线查看[操作指南](desktop/guide.md)。

卸载仅移除本工具的命令、技能、Hook 和 MCP 注册，保留本地任务、聊天及其他服务。移动应用后重新安装配置。若安装器报告同名文件冲突，检查对应文件再操作。

Claude Code 与 Qoder 支持本地历史和单独的 Stop Hook 开关。DeepSeek Harness 支持 v4 压缩会话按需同步，Trae / Trae CN 支持本地记忆摘要。其他工具可粘贴导入并复制交接内容。详见[多工具操作指南](desktop/guide.md)。六个工具均有继续和新建入口，部分通过终端或本地扩展打开。

## 源码与 CLI 快速开始

使用 Node.js 22.18+。首次安装依赖运行 `npm ci`，执行 `npm test` 验证 MCP 双向交接。直接在需要开发的项目根目录执行以下命令，CLI 默认使用当前目录。

```bash
hub=/absolute/path/to/ai-session-hub/hub.mjs
node "$hub" list
node "$hub" search '{"query":"首屏"}'
node "$hub" create '{"title":"首屏优化"}'
node "$hub" bind '{"id":"共享任务ID","native":"cursor:原生ID"}'
node "$hub" bind '{"id":"共享任务ID","native":"codex:原生ID"}'
node "$hub" checkpoint '{"id":"共享任务ID","revision":0,"agent":"cursor","summary":"已修改首页占位，下一步验证慢网"}'
node "$hub" resume '{"id":"共享任务ID"}'
node "$hub" archive '{"id":"共享任务ID"}'
```

替换示例 ID。共享任务 ID 由 create 返回，原生 ID 取自 list。每个原生聊天只能绑定一个共享任务。保存时使用最近读取的 revision，版本冲突时先恢复再合并进度。list 支持 offset 分页，每页 40 项，search 每页 30 项。archive 传 archived=false 可恢复。参数也可传 - 从标准输入读 JSON。

## 恢复模式与预算

Codex 输入 `$session resume [任务ID]`，Cursor 输入 `/session resume [任务ID]`。只有一个进行中的任务时可省略 ID。更新后重启两端的 Hub MCP 服务以获取新参数。

| 参数 | 恢复范围 |
| --- | --- |
| `--lite` | 任务标识和最新摘要，无摘要时不回退，不读取 Git |
| 默认或 `--default` | 摘要、Git 状态和检查点后的消息。无摘要时每个聊天取最近 2 条。旧检查点缺少位置且消息无时间戳时，对更新过的日志取最近 2 条 |
| `--full` | 摘要、Git 状态及预算内的最近消息，从各对话轮流读取，不限制为 10 条 |

```bash
node "$hub" resume --lite --budget 800
node "$hub" resume
node "$hub" resume --full --budget 3000
node "$hub" resume '{"id":"共享任务ID","mode":"full","budget":3000}'
node "$hub" search '{"id":"共享任务ID","query":"回滚原因"}'
```

MCP 的 session_resume 使用同名 JSON 字段，另传 workspace。每次恢复的紧凑 JSON 整体用本地 o200k_base 分词计数，包含元数据和所有聊天。默认上限 4096，可在 CLI 或两端 MCP 服务环境中设置 HUB_TOKEN_BUDGET，单次 budget 只能调低，两者最小值均为 256。优先保留摘要，再放入当前 Git 信息，剩余空间按聊天轮流取最近消息。budget.limit 表示有效上限，budget.truncated 表示有字段因长度或预算被省略或截短。原始记录不受影响。

此预算只约束单次 resume 返回文本。模型分词可能不同，工具协议、提示词、后续 search 调用和模型输出另计。桌面端本地编辑仍读取未截断的摘要和每个聊天最近 5 条，不发送给模型。

## 两端接入

把以下配置分别合并到用户配置中，保留原有条目。Node 路径用本机 `which node` 的结果。服务按 stdio 模式启动，两端共享本机数据库，无需开放端口。

Codex 的 ~/.codex/config.toml

```toml
[mcp_servers.ai-session-hub]
command = "/absolute/path/to/node"
args = ["/absolute/path/to/ai-session-hub/hub.mjs", "mcp"]
```

Cursor 的 ~/.cursor/mcp.json

```json
{
  "mcpServers": {
    "ai-session-hub": {
      "command": "/absolute/path/to/node",
      "args": ["/absolute/path/to/ai-session-hub/hub.mjs", "mcp"]
    }
  }
}
```

手动安装时，先在模板副本中把 /absolute/path/to/ai-session-hub/hub.mjs 替换为实际路径。桌面安装器自动完成替换。将 integrations/codex/session 复制到 ~/.agents/skills/session，将 integrations/cursor/session.md 复制到 ~/.cursor/commands/session.md。重载配置后可使用以下流程。

1. 在 Cursor 输入 `/session create 首屏优化`，记录共享任务 ID。可用 `/session list` 获取聊天 ID，再用 `/session bind 共享任务ID cursor:原生ID` 关联历史。
2. 完成一轮开发后输入 `/session save 共享任务ID`。
3. 在 Codex 输入 `$session resume 共享任务ID`。核对交接摘要后继续开发。按需绑定 Codex 聊天，收尾时输入 `$session save 共享任务ID`。
4. 切回 Cursor 输入 `/session resume 共享任务ID`。只有一个活跃任务可省略恢复参数。

## 数据范围和限制

- sync、list、search、bind、resume 按需扫描本机 JSONL。Cursor 使用 ~/.cursor/projects 下按路径编码的 agent-transcripts，Codex 使用 CODEX_HOME 下的 sessions 和 archived_sessions。只读取可访问的本机日志。Cursor 的路径编码存在同名碰撞可能，绑定前核对预览。
- 文件大小和修改时间相同则跳过，变化文件按文件重建索引。SQLite 用字面子串搜索，支持中文。原生文件消失后隐藏对应记录，保留本地历史索引以支持文件恢复。归档只隐藏共享任务。
- 数据以明文保存在 ~/.ai-session-hub，可通过 HUB_HOME 指定目录。仅接入可信客户端。服务进程使用当前用户权限，工作区参数用于分库。历史文本只作资料。通过工具返回的消息片段会进入相应模型上下文。
- 结构化摘要保存依赖 Agent 执行技能指令或桌面端手动保存。退出窗口前用 save 确保交接。没有常驻监听、自动弹窗、原生执行状态迁移或文件写锁。并行改同一文件需要自行协调。

## 在已关联的 Cursor 与 Codex 对话中恢复

- 手动一次。在目标会话点击同步方向（默认全选其他聊天），或在「已关联聊天」标题栏点击「自定义同步」选择来源和目标聊天。按工具或聊天勾选，每条聊天默认最多 5 条消息，可设 1–100 条消息或轮对话。「最近消息」从最新记录取起，受 Token 预算限制。Cursor 和 Codex 在 15 分钟内下次提问时加载，其他工具需要手动粘贴。
- 按任务自动同步。默认关闭，点击任务开关核对范围后确认。只共享开启后的对端增量，每次提问最多 1500 Token。全局撤销、归档或改变关联后需要重新授权。
- 提问 Hook 依赖客户端版本和信任状态。内容可能包含代码和隐私信息，请只在可信任务启用。[详细步骤](desktop/guide.md)

## Hooks 自动同步

在桌面应用左侧「聊天记录索引」分别切换 Cursor 和 Codex，无需选择项目。开关对本机当前用户的全部项目生效，关闭只移除对应的 Hub Hook，保留历史及手动同步功能。点击「刷新状态」可重新读取配置。已配置仅表示条目存在，客户端可能仍需重载或确认信任。

也可以在本仓库运行以下命令。默认管理两端，也可以在动作后追加 cursor 或 codex。

```bash
npm run hooks -- status
npm run hooks -- install
npm run hooks -- remove
```

安装会合并用户级 ~/.cursor/hooks.json 和 ~/.codex/hooks.json（支持 CODEX_HOME），对所有项目生效。重启客户端，按客户端提示核对命令并信任 Hook。status 仅检查配置是否存在。配置必须是标准 JSON。迁移仓库前先移除，升级 Node 后重新安装。

Cursor stop 和 Codex Stop 从标准输入读取工作区和聊天 ID，只更新相应 JSONL 的本地索引。Cursor 多根项目、缺少 ID、日志尚未落盘或写入中可能跳过。可用桌面「同步历史」补扫。Cursor 或 Codex 对话首条用户消息精确匹配对应客户端的恢复指令时会尝试自动关联。Hook 不生成摘要或推进 revision。使用自定义数据路径时，两端与桌面进程需要一致的环境变量。

## macOS 桌面管理

安装 Xcode Command Line Tools 后，在仓库执行 `npm run desktop`，双击 dist/AI Session Hub.app。应用使用 AppKit 和系统 WebKit，通过标准输入调用本机 Node，无需浏览器或端口。构建时将当前架构的 Node 可执行文件及打包后的运行依赖放入应用。构建产物使用本机临时签名。

选择项目根目录，首次点击「同步历史」。之后用「刷新」读取 Hooks 更新。可新建任务、关联聊天、搜索项目消息、查看最近对话、编辑交接摘要、归档及恢复任务。切换任务或刷新前请保存编辑内容。遇到版本冲突，先复制草稿，再刷新并合并最新摘要。

`npm test` 验证 MCP 和两端模拟 Hook。构建后运行 `bash desktop/smoke.sh` 在临时数据库验证桌面新建、保存及归档。

桌面界面使用 [Astryx Neutral](https://github.com/meta/astryx) 的颜色、圆角和 Figtree 字体，支持系统浅色和深色外观。构建时 desktop/theme.mjs 将主题变量、字体和 Lucide 图标嵌入应用，运行时无需联网。组件布局及交互样式在 desktop/ui.css，修改后执行 npm run desktop 重新构建。


## 项目维护

- [安装及卸载](docs/INSTALL.md) · [开发、测试与打包](docs/DEVELOPMENT.md)
- [贡献指南](CONTRIBUTING.md) · [变更记录](CHANGELOG.md) · [安全报告](SECURITY.md)
- 项目源码采用 [MIT 许可证](LICENSE)。第三方组件请参阅[许可声明](THIRD_PARTY_NOTICES.md)。

### Git Worktree 管理

选择主仓库根目录，打开「工作区」，发现已有检出、创建分支并绑定任务。支持在六个客户端中打开指定目录的任务、跨目录同步聊天、查看变更、初始化环境、分路径暂存、提交、拉取、推送、冲突预检、合并及安全清理。仅显式纳管的目录共享主项目任务库。参见[操作指南](desktop/guide.md#git-工作区管理)。
