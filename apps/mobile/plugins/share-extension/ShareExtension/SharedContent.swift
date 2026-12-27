import Foundation
import ImageIO
import LinkPresentation
import QuickLookThumbnailing
import UIKit
import UniformTypeIdentifiers

struct SharedFile {
  let url: URL
  let name: String
  let mimeType: String
}

enum SharedContent {
  case link(url: String, title: String?, image: URL?)
  case text(String)
  case files([SharedFile])

  /// Apps often attach several things at once, like a link with its preview
  /// image, so a link wins over files, and files win over their caption.
  static func load(from items: [NSExtensionItem]) async -> SharedContent? {
    removeOldFiles()
    let providers = items.flatMap { $0.attachments ?? [] }

    for provider in providers {
      if let page = await provider.webPage() { return page }
    }
    for provider in providers where !provider.isFile {
      if let url = await provider.object(URL.self), url.isWeb {
        let title = items.first?.attributedContentText?.string
        return .link(
          url: url.absoluteString, title: title?.contains("://") == true ? nil : title, image: nil)
      }
    }

    var files: [SharedFile] = []
    for provider in providers {
      if let file = await provider.file() { files.append(file) }
    }
    if !files.isEmpty { return .files(files) }

    for provider in providers {
      if let text = await provider.text(), !text.isEmpty {
        return firstLink(in: text).map { .link(url: $0, title: nil, image: nil) } ?? .text(text)
      }
    }
    return nil
  }

  /// Files copied for earlier shares. Recent ones may still be uploading.
  private static func removeOldFiles() {
    let files = try? FileManager.default.contentsOfDirectory(
      at: FileManager.default.temporaryDirectory,
      includingPropertiesForKeys: [.addedToDirectoryDateKey])
    for file in files ?? [] {
      // The copies keep the creation date of the original.
      let added = try? file.resourceValues(forKeys: [.addedToDirectoryDateKey])
        .addedToDirectoryDate
      if let added, added.timeIntervalSinceNow < -3600 {
        try? FileManager.default.removeItem(at: file)
      }
    }
  }

  private static func firstLink(in text: String) -> String? {
    let detector = try? NSDataDetector(types: NSTextCheckingResult.CheckingType.link.rawValue)
    return detector?
      .matches(in: text, range: NSRange(text.startIndex..., in: text))
      // It also finds bare domains, which are rarely meant as links.
      .first { match in
        Range(match.range, in: text).map { text[$0].lowercased().hasPrefix("http") } ?? false
      }?
      .url?.absoluteString
  }
}

extension URL {
  fileprivate var isWeb: Bool { ["http", "https"].contains(scheme?.lowercased()) }

  /// The site's name as people know it, without "www.".
  var displayHost: String? {
    host.map { $0.hasPrefix("www.") ? String($0.dropFirst(4)) : $0 }
  }
}

// MARK: - Reading attachments

extension NSItemProvider {
  /// The types the server stores as they are.
  private static let uploadable: [UTType] = [.jpeg, .png, .gif, .webP, .pdf]

  fileprivate var isFile: Bool {
    hasItemConformingToTypeIdentifier(UTType.image.identifier)
      || hasItemConformingToTypeIdentifier(UTType.pdf.identifier)
      || hasItemConformingToTypeIdentifier(UTType.fileURL.identifier)
  }

  fileprivate func object<T: _ObjectiveCBridgeable>(_ type: T.Type) async -> T?
  where T._ObjectiveCType: NSItemProviderReading {
    guard canLoadObject(ofClass: type) else { return nil }
    return await withCheckedContinuation { continuation in
      _ = loadObject(ofClass: type) { object, _ in continuation.resume(returning: object) }
    }
  }

  /// Safari's selected text can only be read this way, not as an object.
  fileprivate func text() async -> String? {
    let type = UTType.plainText.identifier
    guard hasItemConformingToTypeIdentifier(type) else { return nil }
    switch try? await loadItem(forTypeIdentifier: type) {
    case let text as String: return text
    case let data as Data: return String(data: data, encoding: .utf8)
    case let file as URL: return try? String(contentsOf: file, encoding: .utf8)
    default: return nil
    }
  }

  /// What ShareExtensionPreprocessor.js read from the page in Safari.
  fileprivate func webPage() async -> SharedContent? {
    let type = UTType.propertyList.identifier
    guard hasItemConformingToTypeIdentifier(type),
      let item = try? await loadItem(forTypeIdentifier: type) as? NSDictionary,
      let page = item[NSExtensionJavaScriptPreprocessingResultsKey] as? [String: Any],
      let url = (page["url"] as? String).flatMap(URL.init), url.isWeb
    else { return nil }
    return .link(
      url: url.absoluteString, title: page["title"] as? String,
      image: (page["image"] as? String).flatMap { URL(string: $0, relativeTo: url)?.absoluteURL })
  }

  fileprivate func file() async -> SharedFile? {
    func isUploadable(_ type: UTType) -> Bool {
      Self.uploadable.contains { type.conforms(to: $0) }
    }
    let types = registeredTypeIdentifiers.compactMap { UTType($0) }
    if let type = types.first(where: isUploadable) { return await copyFile(type) }

    var original: SharedFile?
    if let type = types.first(where: { $0.conforms(to: .image) }) {
      original = await copyFile(type)
    } else if let source = await object(URL.self), source.isFileURL,
      let type = UTType(filenameExtension: source.pathExtension)
    {
      // Some apps only say where the file is, not what it is.
      if isUploadable(type) { return SharedFile(copying: source, as: type) }
      if type.conforms(to: .image) { original = SharedFile(copying: source, as: type) }
    }
    guard let original else { return nil }
    defer { try? FileManager.default.removeItem(at: original.url) }
    return original.convertedToJPEG()
  }

  private func copyFile(_ type: UTType) async -> SharedFile? {
    await withCheckedContinuation { continuation in
      _ = loadFileRepresentation(forTypeIdentifier: type.identifier) { source, _ in
        // The original is deleted as soon as this returns.
        continuation.resume(returning: source.flatMap { SharedFile(copying: $0, as: type) })
      }
    }
  }
}

extension SharedFile {
  fileprivate init?(copying source: URL, as type: UTType) {
    let copy = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
      .appendingPathExtension(type.preferredFilenameExtension ?? "")
    guard (try? FileManager.default.copyItem(at: source, to: copy)) != nil else { return nil }
    self.init(
      url: copy, name: source.lastPathComponent,
      mimeType: type.preferredMIMEType ?? "application/octet-stream")
  }

  /// For HEIC and other formats the server doesn't take. Decodes at a capped
  /// size, since a full 48 MP photo is over the memory limit for extensions.
  fileprivate func convertedToJPEG() -> SharedFile? {
    let target = url.deletingPathExtension().appendingPathExtension("jpg")
    guard let image = downsampledImage(at: url, maxPixelSize: 4096),
      let output = CGImageDestinationCreateWithURL(
        target as CFURL, UTType.jpeg.identifier as CFString, 1, nil)
    else { return nil }
    CGImageDestinationAddImage(
      output, image, [kCGImageDestinationLossyCompressionQuality: 0.9] as CFDictionary)
    guard CGImageDestinationFinalize(output) else { return nil }
    let baseName = (name as NSString).deletingPathExtension
    return SharedFile(url: target, name: "\(baseName).jpg", mimeType: "image/jpeg")
  }
}

private func downsampledImage(at url: URL, maxPixelSize: Int) -> CGImage? {
  let options: [CFString: Any] = [
    kCGImageSourceCreateThumbnailFromImageAlways: true,
    kCGImageSourceCreateThumbnailWithTransform: true,
    kCGImageSourceThumbnailMaxPixelSize: maxPixelSize,
  ]
  return CGImageSourceCreateWithURL(url as CFURL, nil).flatMap {
    CGImageSourceCreateThumbnailAtIndex($0, 0, options as CFDictionary)
  }
}

// MARK: - Previews

/// Purely decorative, so every failure here is silent.
enum PreviewLoader {
  static func thumbnail(of file: SharedFile) async -> UIImage? {
    let request = QLThumbnailGenerator.Request(
      fileAt: file.url, size: CGSize(width: 120, height: 120), scale: 3,
      representationTypes: .thumbnail)
    return try? await QLThumbnailGenerator.shared.generateBestRepresentation(for: request).uiImage
  }

  static func image(at url: URL) async -> UIImage? {
    guard let (file, _) = try? await URLSession.shared.download(from: url) else { return nil }
    defer { try? FileManager.default.removeItem(at: file) }
    return downsampledImage(at: file, maxPixelSize: 360).map { UIImage(cgImage: $0) }
  }

  /// For links from outside Safari, which come without a title or an image.
  static func metadata(for url: URL) async -> (title: String?, image: UIImage?) {
    let provider = LPMetadataProvider()
    provider.timeout = 10
    guard let metadata = try? await provider.startFetchingMetadata(for: url) else {
      return (nil, nil)
    }
    let image: UIImage? = await withCheckedContinuation { continuation in
      guard let source = metadata.imageProvider ?? metadata.iconProvider else {
        return continuation.resume(returning: nil)
      }
      _ = source.loadFileRepresentation(forTypeIdentifier: UTType.image.identifier) { file, _ in
        continuation.resume(
          returning: file.flatMap { downsampledImage(at: $0, maxPixelSize: 360) }
            .map { UIImage(cgImage: $0) })
      }
    }
    return (metadata.title, image)
  }
}
