// Reads the minutes in the last two hour rows (23 and 0) of the weekday panel of a Tokyu
// station timetable page rendered to PNG, with Apple's Vision text recognition.
// Prints {"rows":[{"readings":[{"numbers":[..],"afterMarker":[..]}, <second reading>],"marker":bool,"ink":int}, <row 0>]}
// or {"error":"..."} when the page does not have the standard layout. "afterMarker" holds
// minutes to the right of the dark "1" label, that is trains of hour 1.
// Build: swiftc -O tokyu-timetable-ocr.swift -o <out>   (macOS only)
import Foundation
import Vision
import AppKit

guard CommandLine.arguments.count >= 2,
      let img = NSImage(contentsOfFile: CommandLine.arguments[1]),
      let cg = img.cgImage(forProposedRect: nil, context: nil, hints: nil) else { print("{\"error\":\"load\"}"); exit(0) }
let W = cg.width, H = cg.height
let space = CGColorSpaceCreateDeviceRGB()
var pixels = [UInt8](repeating: 0, count: W * H * 4)
let ctx = CGContext(data: &pixels, width: W, height: H, bitsPerComponent: 8, bytesPerRow: W * 4, space: space, bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)!
ctx.draw(cg, in: CGRect(x: 0, y: 0, width: W, height: H))
func dark(_ x: Int, _ y: Int) -> Bool {
  let i = (y * W + x) * 4
  let l = (Int(pixels[i]) + Int(pixels[i + 1]) + Int(pixels[i + 2])) / 3
  return l < 100
}
// Dark (label) column: the x with the most dark pixels in a band of x.
func darkCount(_ x: Int) -> Int { var n = 0; for y in stride(from: Int(Double(H) * 0.12), to: Int(Double(H) * 0.97), by: 2) where dark(x, y) { n += 1 }; return n }
var bestX = 0, best = 0
for x in stride(from: Int(Double(W) * 0.004), to: Int(Double(W) * 0.05), by: 2) { let n = darkCount(x); if n > best { best = n } }
for x in stride(from: Int(Double(W) * 0.004), to: Int(Double(W) * 0.05), by: 2) where darkCount(x) * 10 >= best * 9 { bestX = x + 6; break }
var bestX2 = 0, best2 = 0
for x in stride(from: Int(Double(W) * 0.40), to: Int(Double(W) * 0.60), by: 2) { let n = darkCount(x); if n > best2 { best2 = n } }
for x in stride(from: Int(Double(W) * 0.40), to: Int(Double(W) * 0.60), by: 2) where darkCount(x) * 10 >= best2 * 9 { bestX2 = x; break }
if best < 100 || best2 < 100 { print("{\"error\":\"layout\"}"); exit(0) }
// Row runs along the label column.
var runs: [(Int, Int)] = []
var start = -1
for y in Int(Double(H) * 0.12)..<Int(Double(H) * 0.97) {
  if dark(bestX, y) { if start < 0 { start = y } } else if start >= 0 { if y - start > Int(Double(H) * 0.012) { runs.append((start, y)) }; start = -1 }
}
if runs.count != 1 || runs[0].1 - runs[0].0 < Int(Double(H) * 0.3) { print("{\"error\":\"rows\"}"); exit(0) }
let labelRight = bestX + Int(Double(W) * 0.012)
let panelRight = bestX2 - Int(Double(W) * 0.004)

func recognize(_ rect: CGRect, scale: Int, digitsOnly: Bool, invert: Bool = false) -> [(String, Double)] {
  guard let c = cg.cropping(to: rect) else { return [] }
  let w = c.width * scale, h = c.height * scale
  let cx = CGContext(data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: 0, space: space, bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)!
  cx.interpolationQuality = .high
  cx.draw(c, in: CGRect(x: 0, y: 0, width: w, height: h))
  if invert, let d = cx.data {
    let p = d.bindMemory(to: UInt8.self, capacity: cx.bytesPerRow * h)
    for yy in 0..<h { for xx in 0..<w { let i = yy * cx.bytesPerRow + xx * 4; p[i] = 255 - p[i]; p[i + 1] = 255 - p[i + 1]; p[i + 2] = 255 - p[i + 2] } }
  }
  let req = VNRecognizeTextRequest()
  req.recognitionLevel = .accurate
  req.recognitionLanguages = ["en-US"]
  req.usesLanguageCorrection = false
  try? VNImageRequestHandler(cgImage: cx.makeImage()!, options: [:]).perform([req])
  var out: [(String, Double)] = []
  for o in req.results ?? [] {
    guard let cand = o.topCandidates(1).first else { continue }
    out.append((cand.string, Double(rect.minX) + Double(o.boundingBox.minX) * Double(rect.width)))
  }
  return out.sorted { $0.1 < $1.1 }
}

let top = runs[0].0, bottom = runs[0].1
// Row count: tinted stripes along a column at the right end of the weekday panel (no numbers there).
func light(_ x: Int, _ y: Int) -> Int { let i = (y * W + x) * 4; return (Int(pixels[i]) + Int(pixels[i + 1]) + Int(pixels[i + 2])) / 3 }
var stripes = 0, inStripe = false
let probeX = panelRight - Int(Double(W) * 0.012)
for y in top..<bottom {
  let tinted = light(probeX, y) < 248 && light(probeX, y) > 150
  if tinted && !inStripe { stripes += 1; inStripe = true } else if !tinted { inStripe = false }
}
if stripes < 18 || stripes > 23 { print("{\"error\":\"stripes\"}"); exit(0) }
let pitch = Double(bottom - top) / Double(stripes)
let lastTwo = [(Int(Double(bottom) - 2 * pitch), Int(Double(bottom) - pitch)), (Int(Double(bottom) - pitch), bottom)]
var result: [[String: Any]] = []
for run in lastTwo {
  let rowH = run.1 - run.0
  // Hour-1 marker: dark run on the row's centre line inside the panel.
  let cy = (run.0 + run.1) / 2
  var markerStart = -1, markerEnd = -1, ms = -1
  for x in labelRight..<panelRight {
    if dark(x, cy) { if ms < 0 { ms = x } } else if ms >= 0 { if x - ms > Int(Double(W) * 0.008) { markerStart = ms; markerEnd = x }; ms = -1 }
  }
  let band = CGRect(x: labelRight, y: run.0 + Int(Double(rowH) * 0.30), width: panelRight - labelRight, height: Int(Double(rowH) * 0.70))
  // Two readings at different scales; the caller keeps a time only when both agree.
  var readings: [[String: Any]] = []
  for scale in [3, 5] {
    var before: [Int] = [], after: [Int] = []
    for (text, x) in recognize(band, scale: scale, digitsOnly: true) {
      if markerStart >= 0 && Double(x) >= Double(markerStart) - 4 && Double(x) <= Double(markerEnd) { continue }
      for p in text.split(whereSeparator: { !$0.isNumber }) {
        guard let n = Int(String(p)), n < 60, p.count <= 2 else { continue }
        if markerStart >= 0 && x > Double(markerEnd) { after.append(n) } else { before.append(n) }
      }
    }
    readings.append(["numbers": before, "afterMarker": after])
  }
  // Ink in the band outside the marker: tells an empty row from a row the recognition missed.
  var ink = 0
  for y in stride(from: Int(band.minY), to: Int(band.maxY), by: 2) {
    for x in stride(from: Int(band.minX), to: Int(band.maxX), by: 2) where light(x, y) < 110 {
      if markerStart >= 0 && x >= markerStart - 4 && x <= markerEnd { continue }
      ink += 1
    }
  }
  result.append(["readings": readings, "marker": markerStart >= 0, "ink": ink])
}
let json = try JSONSerialization.data(withJSONObject: ["rows": result])
print(String(data: json, encoding: .utf8)!)
