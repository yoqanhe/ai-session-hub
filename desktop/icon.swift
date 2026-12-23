import AppKit

// All geometry uses a 1024-point, bottom-left canvas.
func color(_ white: CGFloat, _ alpha: CGFloat = 1) -> NSColor {
    NSColor(srgbRed: white, green: white, blue: white, alpha: alpha)
}
func render(_ size: Int) throws -> Data {
    let bitmap = NSBitmapImageRep(bitmapDataPlanes:nil, pixelsWide:size, pixelsHigh:size,
        bitsPerSample:8, samplesPerPixel:4, hasAlpha:true, isPlanar:false,
        colorSpaceName:.deviceRGB, bytesPerRow:0, bitsPerPixel:0)!
    NSGraphicsContext.saveGraphicsState()
    defer { NSGraphicsContext.restoreGraphicsState() }
    let context = NSGraphicsContext(bitmapImageRep:bitmap)!
    NSGraphicsContext.current = context
    let scale = CGFloat(size)/1024
    context.cgContext.scaleBy(x:scale,y:scale)
    let plate = NSBezierPath(roundedRect:NSRect(x:100,y:100,width:824,height:824),
                             xRadius:186,yRadius:186)
    NSGraphicsContext.saveGraphicsState()
    let shadow = NSShadow()
    shadow.shadowColor = color(0,0.32)
    shadow.shadowBlurRadius = 24 * scale
    shadow.shadowOffset = NSSize(width:0,height:-14 * scale)
    shadow.set()
    color(0.1).setFill()
    plate.fill()
    NSGraphicsContext.restoreGraphicsState()
    NSGradient(starting:color(0.055),ending:color(0.235))!.draw(in:plate,angle:78)
    color(1,0.16).setStroke()
    plate.lineWidth=5
    plate.stroke()

    // Opposing speech bubbles share a single lens at the handoff.
    let bubble = NSBezierPath()
    bubble.move(to:NSPoint(x:249,y:397))
    bubble.line(to:NSPoint(x:276,y:486))
    bubble.curve(to:NSPoint(x:444,y:790),controlPoint1:NSPoint(x:184,y:627),controlPoint2:NSPoint(x:280,y:790))
    bubble.curve(to:NSPoint(x:444,y:396),controlPoint1:NSPoint(x:709,y:790),controlPoint2:NSPoint(x:709,y:396))
    bubble.curve(to:NSPoint(x:353,y:418),controlPoint1:NSPoint(x:408,y:396),controlPoint2:NSPoint(x:378,y:404))
    bubble.line(to:NSPoint(x:265,y:382))
    bubble.curve(to:NSPoint(x:249,y:397),controlPoint1:NSPoint(x:253,y:377),controlPoint2:NSPoint(x:245,y:385))
    bubble.close()
    let second = bubble.copy() as! NSBezierPath
    var flip = AffineTransform(translationByX:1024,byY:1024)
    flip.scale(-1)
    second.transform(using:flip)
    color(0.99).setFill()
    bubble.fill()
    second.fill()
    let gap:CGFloat = size <= 32 ? 45 : 34
    color(0.12).setStroke()
    for path in [bubble,second] {
        NSGraphicsContext.saveGraphicsState()
        (path === bubble ? second : bubble).addClip()
        path.lineWidth = 2 * gap
        path.stroke()
        NSGraphicsContext.restoreGraphicsState()
    }
    NSGraphicsContext.saveGraphicsState()
    bubble.addClip()
    second.addClip()
    NSGradient(starting:NSColor(srgbRed:0.19,green:0.81,blue:0.71,alpha:1),
               ending:NSColor(srgbRed:0.73,green:1,blue:0.91,alpha:1))!
        .draw(in:NSRect(x:340,y:360,width:344,height:304),angle:65)
    NSGraphicsContext.restoreGraphicsState()
    context.flushGraphics()
    return bitmap.representation(using:.png,properties:[:])!
}
let directory = URL(fileURLWithPath:CommandLine.arguments[1])
for points in [16,32,128,256,512] {
    for factor in [1,2] {
        let suffix = factor == 2 ? "@2x" : ""
        let file = "icon_\(points)x\(points)\(suffix).png"
        try render(points*factor).write(to:directory.appendingPathComponent(file))
    }
}
