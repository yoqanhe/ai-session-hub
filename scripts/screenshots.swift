import Cocoa
import WebKit
let app = NSApplication.shared
let frame = NSRect(x:0,y:0,width:1200,height:840)
let window = NSWindow(contentRect:frame,styleMask:[.borderless],backing:.buffered,defer:false)
let web = WKWebView(frame:frame)
window.contentView = web
window.orderBack(nil)
let page = URL(fileURLWithPath:"dist/demo.html")
web.loadFileURL(page,allowingReadAccessTo:page)
DispatchQueue.main.asyncAfter(deadline:.now()+30){exit(1)}
func capture(_ name:String, _ js:String, _ next:@escaping ()->Void) {
    web.evaluateJavaScript(js) { _,error in
        if let error = error { fatalError(error.localizedDescription) }
        DispatchQueue.main.asyncAfter(deadline:.now()+0.6) {
            web.takeSnapshot(with:nil) { image,error in
                guard let data=image?.tiffRepresentation,
                      let png=NSBitmapImageRep(data:data)?.representation(using:.png,properties:[:]) else {exit(1)}
                try! png.write(to:URL(fileURLWithPath:"docs/images/"+name+".png"))
                next()
            }
        }
    }
}
DispatchQueue.main.asyncAfter(deadline:.now()+2){
    capture("overview","displayTheme('light'); if (!document.querySelector('.destination')) throw Error('Demo not ready')"){
        capture("history","displayTheme('dark'); document.querySelector('#linked .fold').click(); document.querySelector('#chatList .actions button').click(); document.querySelector('#chatList').scrollIntoView()"){exit(0)}
    }
}
app.run()
