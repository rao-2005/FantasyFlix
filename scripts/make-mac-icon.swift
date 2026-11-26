// Builds rounded transparent-corner macOS (.icns) and desktop (.png) icons from the source artwork.
//
// The source art (public/app-logo.png) is a rounded app tile sitting on a full-bleed dark square.
// Neither macOS Dock/Finder nor Windows taskbar/EXE/portable rounds third-party square PNGs, so
// the dark outer square showed up. This crops to the inner tile, clips it to the rounded-square
// shape with transparent corners, and writes either:
//   - .icns (824/1024 macOS body + soft shadow across all iconset sizes)
//   - .png  (960/1024 body for crisp Windows/Linux taskbar, shortcut & EXE conversion)
//
// Usage:
//   swift scripts/make-mac-icon.swift public/app-logo.png build/icon.icns
//   swift scripts/make-mac-icon.swift public/app-logo.png build/icon.png
import Cocoa

let args = CommandLine.arguments
guard args.count == 3, let src = NSImage(contentsOfFile: args[1]),
      let cg = src.cgImage(forProposedRect: nil, context: nil, hints: nil) else {
    print("usage: make-mac-icon.swift <source.png> <out.icns|out.png>"); exit(1)
}

// Crop out the outer dark square from full-bleed 1254 px artwork (tile spans ~158..1096).
let hasOpaqueCorners = cg.alphaInfo == .none || cg.alphaInfo == .noneSkipLast || cg.alphaInfo == .noneSkipFirst
let cropped: CGImage
if hasOpaqueCorners {
    let scale = CGFloat(cg.width) / 1254.0
    let tile = CGRect(x: 160 * scale, y: 160 * scale, width: 934 * scale, height: 934 * scale)
    guard let c = cg.cropping(to: tile) else { print("crop failed"); exit(1) }
    cropped = c
} else {
    cropped = cg
}

let isPngOut = args[2].lowercased().hasSuffix(".png")

func render(_ px: Int, bodyRatio: CGFloat, withShadow: Bool) -> Data {
    let canvas = CGFloat(px)
    let body = canvas * bodyRatio
    let inset = (canvas - body) / 2
    let rect = CGRect(x: inset, y: inset, width: body, height: body)
    let radius = body * 0.2237                      // squircle corner proportion

    let ctx = CGContext(data: nil, width: px, height: px, bitsPerComponent: 8, bytesPerRow: 0,
                        space: CGColorSpaceCreateDeviceRGB(),
                        bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
    ctx.interpolationQuality = .high

    if withShadow {
        ctx.saveGState()
        ctx.setShadow(offset: CGSize(width: 0, height: -canvas * 0.012), blur: canvas * 0.02,
                      color: CGColor(gray: 0, alpha: 0.35))
        ctx.setFillColor(CGColor(gray: 0.1, alpha: 1))
        ctx.addPath(CGPath(roundedRect: rect, cornerWidth: radius, cornerHeight: radius, transform: nil))
        ctx.fillPath()
        ctx.restoreGState()
    }

    // The artwork, clipped to the rounded shape with transparent outside.
    ctx.saveGState()
    ctx.addPath(CGPath(roundedRect: rect, cornerWidth: radius, cornerHeight: radius, transform: nil))
    ctx.clip()
    ctx.draw(cropped, in: rect)
    ctx.restoreGState()

    let rep = NSBitmapImageRep(cgImage: ctx.makeImage()!)
    return rep.representation(using: .png, properties: [:])!
}

if isPngOut {
    try! render(1024, bodyRatio: 960.0 / 1024.0, withShadow: false).write(to: URL(fileURLWithPath: args[2]))
    print("wrote \(args[2])")
    exit(0)
}

let iconset = NSTemporaryDirectory() + "fantasyflix.iconset"
try? FileManager.default.removeItem(atPath: iconset)
try! FileManager.default.createDirectory(atPath: iconset, withIntermediateDirectories: true)
for (name, px) in [("16x16", 16), ("16x16@2x", 32), ("32x32", 32), ("32x32@2x", 64),
                   ("128x128", 128), ("128x128@2x", 256), ("256x256", 256), ("256x256@2x", 512),
                   ("512x512", 512), ("512x512@2x", 1024)] {
    try! render(px, bodyRatio: 824.0 / 1024.0, withShadow: true).write(to: URL(fileURLWithPath: "\(iconset)/icon_\(name).png"))
}
let task = Process()
task.executableURL = URL(fileURLWithPath: "/usr/bin/iconutil")
task.arguments = ["-c", "icns", iconset, "-o", args[2]]
try! task.run(); task.waitUntilExit()
try? FileManager.default.removeItem(atPath: iconset)
print(task.terminationStatus == 0 ? "wrote \(args[2])" : "iconutil failed")
