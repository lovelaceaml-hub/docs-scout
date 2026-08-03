import Foundation
import Vision
import ImageIO

guard CommandLine.arguments.count == 2 else {
  fputs("usage: vision-ocr.swift /absolute/image/path\n", stderr)
  exit(2)
}

let imageURL = URL(fileURLWithPath: CommandLine.arguments[1]) as CFURL
guard let source = CGImageSourceCreateWithURL(imageURL, nil),
      let image = CGImageSourceCreateImageAtIndex(source, 0, nil) else {
  fputs("could not read image\n", stderr)
  exit(1)
}

let request = VNRecognizeTextRequest()
request.recognitionLevel = .accurate
request.usesLanguageCorrection = true
request.recognitionLanguages = ["en-US"]

do {
  try VNImageRequestHandler(cgImage: image, options: [:]).perform([request])
  let rows = (request.results ?? []).compactMap { observation -> (CGRect, String)? in
    guard let text = observation.topCandidates(1).first?.string.trimmingCharacters(in: .whitespacesAndNewlines),
          !text.isEmpty else { return nil }
    return (observation.boundingBox, text)
  }.sorted { left, right in
    if abs(left.0.maxY - right.0.maxY) > 0.02 { return left.0.maxY > right.0.maxY }
    return left.0.minX < right.0.minX
  }.map { $0.1 }
  let data = try JSONSerialization.data(withJSONObject: ["lines": rows], options: [])
  print(String(data: data, encoding: .utf8)!)
} catch {
  fputs("Vision OCR failed: \(error)\n", stderr)
  exit(1)
}
