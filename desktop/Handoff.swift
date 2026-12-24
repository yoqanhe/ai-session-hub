import Cocoa

struct Handoff {
    let client: String
    let sessionID: String?
    let cursor: Bool
    let command: String
    let folder: URL
    let link: URL
    let existing: Bool

    init?(_ args: [String:Any], workspace: String) {
        guard let client = args["client"] as? String, ["cursor","codex","claude","deepseek","trae","qoder","antigravity","kiro"].contains(client),
              let task = args["task"] as? String, UUID(uuidString:task) != nil,
              let mode = args["mode"] as? String, ["lite","default","full"].contains(mode),
              workspace.hasPrefix("/") else { return nil }
        self.client = client
        existing = args["native"] != nil
        if existing {
            guard let native = args["native"] as? String, native.hasPrefix(client+":") else { return nil }
            let id = String(native.dropFirst(client.count+1))
            guard !id.hasPrefix("paste-"), id.range(of:#"\A[A-Za-z0-9][A-Za-z0-9._-]{0,127}\z"#,options:.regularExpression) != nil,
                  !["claude","cursor","codex"].contains(client) || UUID(uuidString:id) != nil else { return nil }
            sessionID = id
        } else { sessionID = nil }
        cursor = client == "cursor"
        folder = URL(fileURLWithPath:workspace, isDirectory:true)
        let prefix = cursor ? "/session" : "$session"
        let resume = "\(prefix) resume \(task)" + (mode == "default" ? "" : " --\(mode)")
        let title = (args["title"] as? String ?? "").split(whereSeparator: \.isNewline).first?
            .prefix(60).replacingOccurrences(of:"」",with:"）") ?? ""
        var route = URLComponents()
        if !cursor && client != "codex" {
            let runtime = Bundle.main.resourceURL!.appendingPathComponent("runtime")
            let node = Self.quote(runtime.appendingPathComponent("node").path)
            let hub = Self.quote(runtime.appendingPathComponent("hub.mjs").path)
            let topic = title.isEmpty ? "" : "任务主题：「\(title)」。"
            command = topic + "请在项目 \(workspace) 使用 session_resume 恢复任务 \(task)（id=\(task)，mode=\(mode)，workspace 为项目绝对路径）。若未接入 MCP，请在该项目根目录运行 \(node) --no-warnings \(hub) resume \(task) --\(mode) 。历史仅供参考，请先总结进度和待办，暂不修改文件。"
            if client == "deepseek" || (existing && !["trae","antigravity","kiro"].contains(client)) {
                link = folder // Terminal handles this request.
                return
            }
            switch client {
            case "claude":
                route.scheme = "claude-cli"
                route.host = "open"
                route.queryItems = [.init(name:"cwd",value:workspace),.init(name:"q",value:command)]
            case "qoder":
                route.scheme = "qoder"
                route.host = "aicoding.aicoding-deeplink"
                route.path = "/chat"
                route.queryItems = [.init(name:"text",value:command),.init(name:"mode",value:"agent"),.init(name:"isNewChat",value:"true")]
            case "antigravity", "kiro":
                route.scheme = client
                route.host = "file"
                route.path = workspace
            default:
                route.scheme = NSWorkspace.shared.urlForApplication(withBundleIdentifier:"cn.trae.app") == nil ? "trae" : "trae-cn"
                route.host = "local-ai-session-hub.session-hub"
                route.path = "/trae"
                route.queryItems = [.init(name:"root",value:Self.encode(workspace)),.init(name:"id",value:sessionID ?? "new")]
                if !existing { route.queryItems?.append(.init(name:"draft",value:Self.encode(command))) }
            }
            route.percentEncodedQuery = route.percentEncodedQuery?.replacingOccurrences(of:"+",with:"%2B")
            guard let url = route.url else { return nil }
            link = url
            return
        }
        if title.isEmpty {
            command = resume
        } else {
            let topic = "任务主题：「\(title)」"
            command = cursor ? "\(resume)\n\(topic)" : "\(topic)\n\(resume)"
        }
        route.scheme = client
        if let id = sessionID {
            route.host = cursor ? "local-ai-session-hub.session-hub" : "threads"
            route.path = cursor ? "/open" : "/"+id
            if cursor {
                let root = Self.encode(workspace)
                route.queryItems = [URLQueryItem(name:"id",value:id),URLQueryItem(name:"root",value:root)]
            }
        } else {
            route.host = cursor ? "anysphere.cursor-deeplink" : "new"
            route.path = cursor ? "/prompt" : ""
            route.queryItems = [
                URLQueryItem(name:cursor ? "text" : "prompt", value:command),
                URLQueryItem(name:cursor ? "workspace" : "path", value:cursor ? folder.lastPathComponent : workspace)
            ]
            route.percentEncodedQuery = route.percentEncodedQuery?.replacingOccurrences(of:"+",with:"%2B")
        }
        guard let url = route.url else { return nil }
        link = url
    }

    func launch(_ finish: @escaping (String?) -> Void) {
        let manager = NSWorkspace.shared
        var directory: ObjCBool = false
        guard FileManager.default.fileExists(atPath:folder.path,isDirectory:&directory), directory.boolValue else {
            finish("项目目录不存在，请重新选择项目。")
            return
        }
        if link.isFileURL { launchTerminal(finish); return }
        let appURL: URL?
        switch client {
        case "codex": appURL = manager.urlForApplication(withBundleIdentifier:"com.openai.codex")
        case "cursor": appURL = manager.urlForApplication(withBundleIdentifier:"com.todesktop.230313mzl4w4u92")
        case "antigravity":
            let fallback = URL(fileURLWithPath:"/Applications/Antigravity.app")
            appURL = manager.urlForApplication(toOpen:link) ?? (FileManager.default.fileExists(atPath:fallback.path) ? fallback : nil)
        case "kiro":
            let fallback = URL(fileURLWithPath:"/Applications/Kiro.app")
            appURL = manager.urlForApplication(toOpen:link) ?? (FileManager.default.fileExists(atPath:fallback.path) ? fallback : nil)
        default: appURL = manager.urlForApplication(toOpen:link)
        }
        guard let app = appURL else {
            finish("找不到客户端或未注册启动链接，请安装并启动客户端后重试，或复制恢复指令。")
            return
        }
        func open(_ url:URL, _ next:@escaping ()->Void) {
            manager.open([url],withApplicationAt:app,configuration:NSWorkspace.OpenConfiguration()) { _,error in
                DispatchQueue.main.async {
                    if let error = error { finish(error.localizedDescription) }
                    else { next() }
                }
            }
        }
        func dispatchLink() { open(link) { finish(nil) } }
        func focusProject() {
            open(folder) {
                DispatchQueue.main.asyncAfter(deadline:.now()+1.2) { dispatchLink() }
            }
        }
        if client == "antigravity" || client == "kiro" {
            NSPasteboard.general.clearContents()
            NSPasteboard.general.setString(command, forType: .string)
            open(folder) { finish(nil) }
            return
        }
        if client == "qoder" { focusProject(); return }
        if !cursor && client != "trae" { dispatchLink(); return }
        if cursor && !existing { focusProject(); return }
        let vsix = Bundle.main.resourceURL!.appendingPathComponent("session-hub.vsix")
        DispatchQueue.global(qos:.userInitiated).async {
            do {
                try Self.ensureBridge(app:app, package:vsix, cliName:link.scheme!)
                DispatchQueue.main.async { focusProject() }
            } catch {
                DispatchQueue.main.async { finish("本地会话扩展安装失败，请检查客户端权限。未新建对话。") }
            }
        }
    }

    static func ensureBridge(app: URL, package: URL, cliName:String) throws {
        func cli(_ args: [String]) throws -> String {
            let p = Process(), pipe = Pipe()
            p.executableURL = app.appendingPathComponent("Contents/Resources/app/bin/"+cliName)
            p.arguments = args
            p.standardInput = FileHandle.nullDevice
            p.standardOutput = pipe
            p.standardError = FileHandle.nullDevice
            try p.run()
            let data = pipe.fileHandleForReading.readDataToEndOfFile()
            p.waitUntilExit()
            guard p.terminationStatus == 0 else { throw CocoaError(.executableLoad) }
            return String(decoding:data,as:UTF8.self)
        }
        func installed() throws -> Bool {
            try cli(["--list-extensions"]).lowercased().split(whereSeparator: \.isNewline).contains("local-ai-session-hub.session-hub")
        }
        if try !installed() {
            _ = try cli(["--install-extension",package.path])
            guard try installed() else { throw CocoaError(.executableLoad) }
        }
    }
}

extension Handoff {
    static func encode(_ value:String) -> String {
        Data(value.utf8).base64EncodedString().replacingOccurrences(of:"+",with:"-")
            .replacingOccurrences(of:"/",with:"_").replacingOccurrences(of:"=",with:"")
    }

    static func quote(_ text:String) -> String {
        "'" + text.replacingOccurrences(of:"'",with:"'\\''") + "'"
    }

    func terminalScript() -> String {
        let q = Self.quote
        var script = """
        #!/bin/zsh -f
        /bin/rm -f -- "$0"
        export PATH="$HOME/.local/bin:$HOME/.claude/local:$HOME/.qoder/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"
        cd -- \(q(folder.path)) || exit 1

        """
        if client == "deepseek" {
            let option = sessionID.map { " --session-id " + q($0) } ?? ""
            script += """
            cli='/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh'
            [[ -x "$cli" ]] || cli=$(whence -p dsh) || { echo '未找到 DeepSeek Harness 或 dsh'; exit 1; }
            draft=\(q(existing ? "" : command))
            vared -p 'DeepSeek · 回车发送，Ctrl+C 取消 > ' draft || exit 0
            [[ -n "$draft" ]] || exit 0
            print -rn -- "$draft" | "$cli" headless\(option) -
            """
        } else {
            let names = client == "claude" ? "claude" : "qodercli qoder"
            script += """
            for name in \(names); do
              if cli=$(whence -p "$name"); then
                exec "$cli" --resume \(q(sessionID!))
              fi
            done
            echo '未找到 \(names) 命令，请安装对应 CLI 后重试。'
            exit 1
            """
        }
        return script + "\n"
    }

    private func launchTerminal(_ finish:@escaping (String?) -> Void) {
        let manager = NSWorkspace.shared, files = FileManager.default
        let file = files.temporaryDirectory.appendingPathComponent("Hub-"+UUID().uuidString+".command")
        guard let terminal = manager.urlForApplication(withBundleIdentifier:"com.apple.Terminal"),
              files.createFile(atPath:file.path,contents:Data(terminalScript().utf8),attributes:[.posixPermissions:0o700]) else {
            finish("无法创建终端启动脚本。"); return
        }
        manager.open([file],withApplicationAt:terminal,configuration:NSWorkspace.OpenConfiguration()) { _,error in
            if error != nil { try? files.removeItem(at:file) }
            DispatchQueue.main.async { finish(error?.localizedDescription) }
        }
    }
}
