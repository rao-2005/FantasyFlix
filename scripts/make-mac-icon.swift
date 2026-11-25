// Builds build/icon.icns from build/icon.png.
//
// The source art is a rounded app tile sitting on a full-bleed dark square. macOS does not round
// third-party icons, so the square showed in the DMG and in Finder. This crops to the tile,
// clips it to macOS's rounded-square shape, leaves the area outside transparent, and applies
// the standard layout (an 824 px body inside a 1024 px canvas, with a soft shadow).
//
// Usage: swift scripts/make-mac-icon.swift build/icon.png build/icon.icns
import Cocoa

let args = CommandLine.arguments
guard args.count == 3, let src = NSImage(contentsOfFile: args[1]),
      let cg = src.cgImage(forProposedRect: nil, context: nil, hints: nil) else {
    print("usage: make-mac-icon.swift <source.png> <out.icns>"); exit(1)
}

// The tile's bounds inside the 1254 px source (measured: it spans about 158...1096 on both axes).
let scale = CGFloat(cg.width) / 1254.0
let tile = CGRect(x: 160 * scale, y: 160 * scale, width: 934 * scale, height: 934 * scale)
guard let cropped = cg.cropping(to: tile) else { print("crop failed"); exit(1) }

func render(_ px: Int) -> Data {
    let canvas = CGFloat(px)
    let body = canvas * 824.0 / 1024.0
    let inset = (canvas - body) / 2
    let rect = CGRect(x: inset, y: inset, width: body, height: body)
    let radius = body * 0.2237                      // macOS icon corner proportion

    let ctx = CGContext(data: nil, width: px, height: px, bitsPerComponent: 8, bytesPerRow: 0,
                        space: CGColorSpaceCreateDeviceRGB(),
                        bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
    ctx.interpolationQuality = .high

    // Soft shadow under the body, as every system icon has.
    ctx.saveGState()
    ctx.setShadow(offset: CGSize(width: 0, height: -canvas * 0.012), blur: canvas * 0.02,
                  color: CGColor(gray: 0, alpha: 0.35))
    ctx.setFillColor(CGColor(gray: 0.1, alpha: 1))
    ctx.addPath(CGPath(roundedRect: rect, cornerWidth: radius, cornerHeight: radius, transform: nil))
    ctx.fillPath()
    ctx.restoreGState()

    // The artwork, clipped to the same rounded shape.
    ctx.saveGState()
    ctx.addPath(CGPath(roundedRect: rect, cornerWidth: radius, cornerHeight: radius, transform: nil))
    ctx.clip()
    ctx.draw(cropped, in: rect)
    ctx.restoreGState()

    let rep = NSBitmapImageRep(cgImage: ctx.makeImage()!)
    return rep.representation(using: .png, properties: [:])!
}

let iconset = NSTemporaryDirectory() + "fantasyflix.iconset"
try? FileManager.default.removeItem(atPath: iconset)
try! FileManager.default.createDirectory(atPath: iconset, withIntermediateDirectories: true)
for (name, px) in [("16x16", 16), ("16x16@2x", 32), ("32x32", 32), ("32x32@2x", 64),
                   ("128x128", 128), ("128x128@2x", 256), ("256x256", 256), ("256x256@2x", 512),
                   ("512x512", 512), ("512x512@2x", 1024)] {
    try! render(px).write(to: URL(fileURLWithPath: "\(iconset)/icon_\(name).png"))
}
let task = Process()
task.executableURL = URL(fileURLWithPath: "/usr/bin/iconutil")
task.arguments = ["-c", "icns", iconset, "-o", args[2]]
try! task.run(); task.waitUntilExit()
try? FileManager.default.removeItem(atPath: iconset)
print(task.terminationStatus == 0 ? "wrote \(args[2])" : "iconutil failed")
