import Cocoa
import WebKit

class Hub: NSObject, NSApplicationDelegate, WKScriptMessageHandler {
    var window: NSWindow!
    var web: WKWebView!
    let queue = DispatchQueue(label: "hub.cli")
    let resources = Bundle.main.resourceURL!
    var workspace = UserDefaults.standard.string(forKey: "workspace") ?? ""
    func loadWorkspaces() -> [String] {
        var list = UserDefaults.standard.stringArray(forKey: "workspaces") ?? []
        if !workspace.isEmpty && !list.contains(workspace) { list.insert(workspace, at: 0) }
        var seen = Set<String>()
        var valid: [String] = []
        for item in list {
            var isDir: ObjCBool = false
            if !item.isEmpty, !seen.contains(item), FileManager.default.fileExists(atPath: item, isDirectory: &isDir), isDir.boolValue {
                seen.insert(item)
                valid.append(item)
            }
        }
        return valid
    }
    func rememberWorkspace(_ path: String) {
        workspace = path
        UserDefaults.standard.set(path, forKey: "workspace")
        var list = loadWorkspaces().filter { $0 != path }
        list.insert(path, at: 0)
        if list.count > 30 { list = Array(list.prefix(30)) }
        UserDefaults.standard.set(list, forKey: "workspaces")
    }

    enum Theme: String {
        case system, light, dark

        func apply() {
            switch self {
            case .system: NSApp.appearance = nil
            case .light: NSApp.appearance = NSAppearance(named: .aqua)
            case .dark: NSApp.appearance = NSAppearance(named: .darkAqua)
            }
        }
    }
    let preferences = UserDefaults.standard

    func applicationDidFinishLaunching(_ notification: Notification) {
        if let icon = NSImage(contentsOf: resources.appendingPathComponent("SessionHub.icns")) {
            NSApp.applicationIconImage = icon
            NSApp.dockTile.display()
        }
        let menu = NSMenu()
        for (title, actions) in [("Hub", [("退出","terminate:","q")]), ("编辑", [("撤销","undo:","z"),("剪切","cut:","x"),("复制","copy:","c"),("粘贴","paste:","v"),("全选","selectAll:","a")])] {
            let item = NSMenuItem()
            menu.addItem(item)
            let sub = NSMenu(title: title)
            item.submenu = sub
            for (name, action, key) in actions {
                sub.addItem(withTitle:name, action:NSSelectorFromString(action), keyEquivalent:key)
            }
        }
        NSApp.mainMenu = menu
        let theme = Theme(rawValue: preferences.string(forKey: "theme") ?? "") ?? .system
        theme.apply()
        let config = WKWebViewConfiguration()
        config.userContentController.addUserScript(WKUserScript(
            source: "document.documentElement.dataset.theme='\(theme.rawValue)'",
            injectionTime: .atDocumentStart, forMainFrameOnly: true))
        config.userContentController.add(self, name:"hub")
        web = WKWebView(frame:.zero, configuration:config)
        window = NSWindow(contentRect:NSMakeRect(0,0,1080,720), styleMask:[.titled,.closable,.miniaturizable,.resizable], backing:.buffered, defer:false)
        window.title = "AI Session Hub"
        window.contentView = web
        window.minSize = NSSize(width:840,height:560)
        window.center()
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps:true)
        let html = resources.appendingPathComponent("index.html")
        web.loadFileURL(html, allowingReadAccessTo:resources)
    }
    func applicationShouldTerminateAfterLastWindowClosed(_ sender:NSApplication) -> Bool { true }

    func reply(_ id:Int, _ data:Data, _ failed:Bool = false) {
        DispatchQueue.main.async {
            self.web.evaluateJavaScript("receive(\(id),'\(data.base64EncodedString())',\(failed))")
        }
    }
    func userContentController(_ controller:WKUserContentController, didReceive message:WKScriptMessage) {
        guard message.frameInfo.isMainFrame, message.frameInfo.request.url?.isFileURL == true,
              let body = message.body as? [String:Any], let id = body["id"] as? Int,
              let action = body["action"] as? String, var args = body["args"] as? [String:Any] else { return }
        if action == "openFolder", let folder = args["folder"] as? String, folder.hasPrefix("/") {
            let url = URL(fileURLWithPath:folder,isDirectory:true)
            if args["terminal"] as? Bool == true, let terminal = NSWorkspace.shared.urlForApplication(withBundleIdentifier:"com.apple.Terminal") {
                NSWorkspace.shared.open([url],withApplicationAt:terminal,configuration:NSWorkspace.OpenConfiguration()) { _,err in
                    self.reply(id,Data((err?.localizedDescription ?? "true").utf8),err != nil)
                }
            } else {
                let ok = NSWorkspace.shared.open(url)
                reply(id,Data((ok ? "true" : "打开目录失败").utf8),!ok)
            }
            return
        }
        if action == "openLink" {
            guard let value = args["url"] as? String, let url = URL(string:value),
                  ["https","http"].contains(url.scheme?.lowercased() ?? ""),
                  url.host != nil, NSWorkspace.shared.open(url) else {
                reply(id,Data("无法打开该链接".utf8),true)
                return
            }
            reply(id,Data("true".utf8))
            return
        }
        if action == "setTheme" {
            guard let theme = Theme(rawValue: args["theme"] as? String ?? "") else {
                reply(id,Data("无效主题".utf8),true)
                return
            }
            preferences.set(theme.rawValue, forKey:"theme")
            theme.apply()
            reply(id,Data("true".utf8))
            return
        }
        if action == "copyHandoff", let text = args["text"] as? String, !text.isEmpty, text.utf8.count <= 1000000 {
            NSPasteboard.general.clearContents()
            let ok = NSPasteboard.general.setString(text, forType:.string)
            reply(id,ok ? Data("true".utf8) : Data("复制失败".utf8),!ok)
            return
        }
        if action == "copyTaskID", let task = args["id"] as? String, UUID(uuidString:task) != nil {
            NSPasteboard.general.clearContents()
            let ok = NSPasteboard.general.setString(task, forType:.string)
            reply(id,ok ? Data("true".utf8) : Data("复制失败".utf8),!ok)
            return
        }
        if action == "continueTask" || action == "copyCommand" {
            guard let handoff = Handoff(args, workspace: args["folder"] as? String ?? workspace) else {
                reply(id,Data("恢复参数无效，请刷新任务".utf8),true)
                return
            }
            if action == "copyCommand" {
                NSPasteboard.general.clearContents()
                let ok = NSPasteboard.general.setString(handoff.command, forType:.string)
                reply(id,ok ? Data("true".utf8) : Data("复制失败".utf8),!ok)
            } else {
                handoff.launch { error in
                    self.reply(id,Data((error ?? "true").utf8),error != nil)
                }
            }
            return
        }
        if action == "choose" || action == "current" {
            if action == "choose" {
                let panel = NSOpenPanel()
                panel.canChooseFiles = false
                panel.canChooseDirectories = true
                if panel.runModal() == .OK, let path = panel.url?.path {
                    rememberWorkspace(path)
                }
            }
            reply(id, try! JSONEncoder().encode(workspace))
            return
        }
        if action == "selectProject" {
            guard let path = args["path"] as? String, !path.isEmpty else {
                reply(id, Data("无效的项目路径".utf8), true)
                return
            }
            var isDir: ObjCBool = false
            guard FileManager.default.fileExists(atPath: path, isDirectory: &isDir), isDir.boolValue else {
                reply(id, Data("项目目录不存在：\(path)".utf8), true)
                return
            }
            rememberWorkspace(path)
            reply(id, try! JSONEncoder().encode(workspace))
            return
        }
        if action == "recentProjects" {
            let list = loadWorkspaces()
            UserDefaults.standard.set(list, forKey: "workspaces")
            reply(id, try! JSONEncoder().encode(list))
            return
        }
        if action == "removeProject" {
            if let path = args["path"] as? String {
                let list = loadWorkspaces().filter { $0 != path }
                UserDefaults.standard.set(list, forKey: "workspaces")
                reply(id, try! JSONEncoder().encode(list))
                return
            }
            reply(id, try! JSONEncoder().encode(loadWorkspaces()))
            return
        }
        if !["hooks","setup","projects"].contains(action) {
            guard !workspace.isEmpty, ["worktree","list","sync","context","chatSnapshot","resumePreview","codexTarget","resume","bind","unbind","preview","archive","create","importChat","portable","rename","delete","checkpoint","search"].contains(action) else {
                reply(id,Data("请先选择项目".utf8),true)
                return
            }
            args["workspace"] = workspace
        }
        let input = args
        queue.async {
            do {
                let runtime = self.resources.appendingPathComponent("runtime")
                let p = Process(), stdin = Pipe(), stdout = Pipe()
                p.executableURL = runtime.appendingPathComponent("node")
                p.arguments = ["--no-warnings",runtime.appendingPathComponent("hub.mjs").path,action,["sync","hooks","setup","projects"].contains(action) ? "-" : "--cached"]
                if action == "worktree" {
                    var env = ProcessInfo.processInfo.environment
                    env["PATH"] = runtime.path + ":/opt/homebrew/bin:/usr/local/bin:" + (env["PATH"] ?? "/usr/bin:/bin")
                    p.environment = env
                }
                p.standardInput = stdin
                p.standardOutput = stdout
                p.standardError = stdout
                try p.run()
                stdin.fileHandleForWriting.write(try JSONSerialization.data(withJSONObject:input))
                stdin.fileHandleForWriting.closeFile()
                let result = stdout.fileHandleForReading.readDataToEndOfFile()
                p.waitUntilExit()
                self.reply(id,result,p.terminationStatus != 0)
            } catch { self.reply(id,Data(error.localizedDescription.utf8),true) }
        }
    }
}
let app = NSApplication.shared
let hub = Hub()
app.delegate = hub
app.setActivationPolicy(.regular)
app.run()
