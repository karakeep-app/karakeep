import Foundation

// Compiled together with the iOS share extension's KarakeepAPI.swift, so the
// tests can call it from the command line:
//
//   client <address> <api key> <command> [arguments]
//
// Prints the result as JSON.

// The extension declares these next to code that only builds on iOS.
enum AppGroup {
  struct Credentials {
    let address: String
    let apiKey: String?
    let customHeaders: [String: String]
  }
}

struct SharedFile {
  let url: URL
  let name: String
  let mimeType: String
}

func describe(_ saved: SavedBookmark) -> [String: Any] {
  [
    "id": saved.bookmark.id,
    "alreadyExisted": saved.alreadyExisted,
    "favourited": saved.bookmark.favourited,
    "note": saved.bookmark.note ?? "",
    "tags": saved.bookmark.tags.map(\.name),
  ]
}

func describe(_ lists: [BookmarkList]) -> [[String: Any]] {
  lists.map {
    [
      "id": $0.id, "name": $0.name, "icon": $0.icon, "parentId": $0.parentId ?? "",
      "canAddBookmarks": $0.canAddBookmarks,
    ]
  }
}

func run(_ api: KarakeepAPI, _ command: String, _ args: [String]) async throws -> Any {
  switch command {
  case "save-link": return describe(try await api.createBookmark(.link(url: args[0])))
  case "save-text": return describe(try await api.createBookmark(.text(args[0])))
  case "save-file":
    let file = SharedFile(url: URL(fileURLWithPath: args[0]), name: args[1], mimeType: args[2])
    return describe(try await api.createBookmark(api.upload(file)))
  case "favourite": try await api.update(args[0], ["favourited": true])
  case "note": try await api.update(args[0], ["note": args[1]])
  case "attach-tag": try await api.setTag(args[1], attached: true, on: args[0])
  case "detach-tag": try await api.setTag(args[1], attached: false, on: args[0])
  case "tags": return try await api.tags(matching: args[0]).map(\.name)
  case "add-to-list": try await api.setList(args[1], added: true, for: args[0])
  case "remove-from-list": try await api.setList(args[1], added: false, for: args[0])
  case "lists": return describe(try await api.lists())
  case "lists-of": return describe(try await api.lists(of: args[0]))
  default: fatalError("Unknown command: \(command)")
  }
  return [String: Any]()
}

let arguments = CommandLine.arguments
let api = KarakeepAPI(
  AppGroup.Credentials(address: arguments[1], apiKey: arguments[2], customHeaders: [:]))!

var output: Any
do {
  output = try await run(api, arguments[3], Array(arguments.dropFirst(4)))
} catch {
  output = ["error": "\(error)"]
}
print(String(decoding: try JSONSerialization.data(withJSONObject: output), as: UTF8.self))
