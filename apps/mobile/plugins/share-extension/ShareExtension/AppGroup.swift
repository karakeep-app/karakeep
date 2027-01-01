import Foundation
import Security

/// What the app hands to the extension, and the other way around. The app's
/// side is `lib/shareExtension.ts`.
enum AppGroup {
  private static let identifier =
    Bundle.main.object(forInfoDictionaryKey: "AppGroupIdentifier") as? String ?? ""

  struct Credentials: Decodable {
    let address: String
    /// Missing when nobody is signed in.
    let apiKey: String?
    let customHeaders: [String: String]
    let sessionId: String?
  }

  /// `nil` until the app has been opened once since it started sharing these.
  static func credentials() -> Credentials? {
    let query: [String: Any] = [
      kSecClass as String: kSecClassGenericPassword,
      // expo-secure-store adds the suffix to the service name.
      kSecAttrService as String: "share-extension:no-auth",
      kSecAttrAccount as String: Data("credentials".utf8),
      kSecAttrAccessGroup as String: identifier,
      kSecReturnData as String: true,
    ]
    var result: CFTypeRef?
    guard SecItemCopyMatching(query as CFDictionary, &result) == errSecSuccess,
      let data = result as? Data
    else { return nil }
    return try? JSONDecoder().decode(Credentials.self, from: data)
  }

  private static var directory: URL? {
    FileManager.default
      .containerURL(forSecurityApplicationGroupIdentifier: identifier)?
      .appendingPathComponent("share-extension", isDirectory: true)
  }

  /// Leaves a link or text for the app to save the next time it's opened. The
  /// app skips it until `sendingUntil`, so that they don't both send it.
  /// Deleting the returned file takes it back.
  static func queue(
    _ input: BookmarkInput, sessionId: String?, sendingUntil: Date? = nil
  ) throws -> URL {
    let share: [String: String]
    switch input {
    case .link(let url): share = ["type": "link", "url": url]
    case .text(let text): share = ["type": "text", "text": text]
    case .asset: throw CocoaError(.featureUnsupported)
    }
    var item: [String: Any] = ["share": share, "savedAt": milliseconds(Date())]
    // So that the app doesn't save it to another account.
    item["sessionId"] = sessionId
    if let sendingUntil { item["sendingUntil"] = milliseconds(sendingUntil) }
    guard let folder = directory?.appendingPathComponent("queue", isDirectory: true) else {
      throw CocoaError(.fileNoSuchFile)
    }
    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    let file = folder.appendingPathComponent("\(UUID().uuidString).json")
    try JSONSerialization.data(withJSONObject: item).write(to: file, options: .atomic)
    return file
  }

  private static func milliseconds(_ date: Date) -> Int {
    Int(date.timeIntervalSince1970 * 1000)
  }

  /// Tells the app to refresh its bookmarks, and that people have found the
  /// share sheet, so it can stop pointing it out.
  static func markUsed() {
    guard let directory else { return }
    try? FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
    try? Data().write(to: directory.appendingPathComponent("used"))
  }
}

/// Strings come from the app's translations: the config plugin collects every
/// key passed to this function, so they have to be literals.
func L(_ key: String) -> String {
  NSLocalizedString(key, comment: "")
}
