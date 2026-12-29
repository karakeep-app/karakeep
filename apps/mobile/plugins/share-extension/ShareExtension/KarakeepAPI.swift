import Foundation

// The e2e tests also run this client on Linux.
#if canImport(FoundationNetworking)
  import FoundationNetworking
#endif

enum BookmarkInput {
  case link(url: String)
  case text(String)
  case asset(id: String, type: String, fileName: String?)
}

/// The API accepts names as well as ids, and a tag that's about to be created
/// has no id yet.
struct Tag: Decodable, Identifiable, Hashable {
  let name: String
  var id: String { name }
}

struct BookmarkList: Decodable, Identifiable {
  let id: String
  let name: String
  let icon: String
  let parentId: String?
  let type: String?
  let userRole: String

  var canAddBookmarks: Bool {
    type != "smart" && (userRole == "owner" || userRole == "editor")
  }
}

struct Bookmark: Decodable {
  let id: String
  let favourited: Bool
  let note: String?
  let tags: [Tag]
}

struct SavedBookmark {
  let bookmark: Bookmark
  let alreadyExisted: Bool
}

enum APIError: Error {
  /// The server never answered, so trying again later can work.
  case unreachable
  case unauthorized
  case limitReached(quota: Int)
  case rejected(String)
}

struct KarakeepAPI {
  let address: String
  let headers: [String: String]

  init?(_ credentials: AppGroup.Credentials) {
    guard let apiKey = credentials.apiKey else { return nil }
    address = credentials.address
    headers = ["Authorization": "Bearer \(apiKey)", "X-Karakeep-Client": "mobile"]
      .merging(credentials.customHeaders) { _, custom in custom }
  }

  func createBookmark(_ input: BookmarkInput) async throws -> SavedBookmark {
    var body: [String: Any] = ["source": "mobile"]
    switch input {
    case .link(let url): body["type"] = "link"; body["url"] = url
    case .text(let text): body["type"] = "text"; body["text"] = text
    case .asset(let id, let type, let fileName):
      body["type"] = "asset"; body["assetId"] = id; body["assetType"] = type
      body["fileName"] = fileName
    }
    let (data, status) = try await request("POST", "/bookmarks", body: body)
    return SavedBookmark(bookmark: try decode(data), alreadyExisted: status == 200)
  }

  func update(_ bookmarkId: String, _ changes: [String: Any]) async throws {
    try await request("PATCH", "/bookmarks/\(bookmarkId)", body: changes)
  }

  func setTag(_ name: String, attached: Bool, on bookmarkId: String) async throws {
    try await request(
      attached ? "POST" : "DELETE", "/bookmarks/\(bookmarkId)/tags",
      body: ["tags": [["tagName": name]]])
  }

  func tags(matching query: String) async throws -> [Tag] {
    struct Response: Decodable { let tags: [Tag] }
    var items = [
      URLQueryItem(name: "limit", value: "50"),
      URLQueryItem(name: "sort", value: "usage"),
    ]
    if !query.isEmpty {
      items.append(URLQueryItem(name: "nameContains", value: query))
    }
    let response: Response = try await get("/tags", query: items)
    return response.tags
  }

  private struct ListsResponse: Decodable { let lists: [BookmarkList] }

  func lists() async throws -> [BookmarkList] {
    let response: ListsResponse = try await get("/lists")
    return response.lists
  }

  func lists(of bookmarkId: String) async throws -> [BookmarkList] {
    let response: ListsResponse = try await get("/bookmarks/\(bookmarkId)/lists")
    return response.lists
  }

  func setList(_ listId: String, added: Bool, for bookmarkId: String) async throws {
    try await request(added ? "PUT" : "DELETE", "/lists/\(listId)/bookmarks/\(bookmarkId)")
  }

  /// Uploads from disk, since extensions only get around 120 MB of memory.
  func upload(_ file: SharedFile) async throws -> BookmarkInput {
    struct Response: Decodable { let assetId: String; let contentType: String }
    let boundary = "karakeep-\(UUID().uuidString)"
    let form = FileManager.default.temporaryDirectory.appendingPathComponent(boundary)
    defer { try? FileManager.default.removeItem(at: form) }

    let name = file.name.replacingOccurrences(
      of: "[\"\\r\\n]", with: "_", options: .regularExpression)
    try Data().write(to: form)
    let output = try FileHandle(forWritingTo: form)
    try output.write(
      contentsOf: Data(
        ("--\(boundary)\r\nContent-Disposition: form-data; name=\"file\"; filename=\"\(name)\"\r\n"
          + "Content-Type: \(file.mimeType)\r\n\r\n").utf8))
    let input = try FileHandle(forReadingFrom: file.url)
    while let chunk = try input.read(upToCount: 1 << 20), !chunk.isEmpty {
      try output.write(contentsOf: chunk)
    }
    try output.write(contentsOf: Data("\r\n--\(boundary)--\r\n".utf8))
    try input.close()
    try output.close()

    var request = try makeRequest("POST", "/assets", timeout: 120)
    request.setValue(
      "multipart/form-data; boundary=\(boundary)", forHTTPHeaderField: "Content-Type")
    let (data, _) = try await perform { try await URLSession.shared.upload(for: request, fromFile: form) }
    let response: Response = try decode(data)
    let isPDF = response.contentType == "application/pdf"
    // Without a name, it's titled "Photo".
    return .asset(
      id: response.assetId, type: isPDF ? "pdf" : "image", fileName: isPDF ? file.name : nil)
  }

  // MARK: - Requests

  /// A request's own timeout starts over whenever data arrives, but the app
  /// has to know when it can take over a share.
  static let deadline: TimeInterval = 25
  private static let session: URLSession = {
    let configuration = URLSessionConfiguration.default
    configuration.timeoutIntervalForResource = deadline
    return URLSession(configuration: configuration)
  }()

  private func get<T: Decodable>(_ path: String, query: [URLQueryItem] = []) async throws -> T {
    try decode(await request("GET", path, query: query).data)
  }

  @discardableResult
  private func request(
    _ method: String, _ path: String, query: [URLQueryItem] = [], body: [String: Any]? = nil
  ) async throws -> (data: Data, status: Int) {
    var request = try makeRequest(method, path, query: query, timeout: 20)
    if let body {
      request.httpBody = try JSONSerialization.data(withJSONObject: body)
      request.setValue("application/json", forHTTPHeaderField: "Content-Type")
    }
    return try await perform { [request] in try await Self.session.data(for: request) }
  }

  private func makeRequest(
    _ method: String, _ path: String, query: [URLQueryItem] = [], timeout: TimeInterval
  ) throws -> URLRequest {
    guard var components = URLComponents(string: "\(address)/api/v1\(path)") else {
      throw APIError.unreachable
    }
    if !query.isEmpty {
      components.queryItems = query
      // Left as it is, but servers read it as a space.
      components.percentEncodedQuery = components.percentEncodedQuery?
        .replacingOccurrences(of: "+", with: "%2B")
    }
    guard let url = components.url else { throw APIError.unreachable }
    var request = URLRequest(url: url, timeoutInterval: timeout)
    request.httpMethod = method
    for (name, value) in headers { request.setValue(value, forHTTPHeaderField: name) }
    return request
  }

  private func perform(
    _ send: () async throws -> (Data, URLResponse)
  ) async throws -> (data: Data, status: Int) {
    let data: Data
    let status: Int
    do {
      let (body, response) = try await send()
      data = body
      status = (response as? HTTPURLResponse)?.statusCode ?? 0
    } catch is CancellationError {
      throw CancellationError()
    } catch {
      throw APIError.unreachable
    }
    switch status {
    case 200..<300: return (data, status)
    case 401: throw APIError.unauthorized
    // A proxy in front of a server that's down.
    case 502...504: throw APIError.unreachable
    default:
      let message = message(in: data) ?? "HTTP \(status)"
      // "Bookmark quota exceeded. You can only have 10 bookmarks." The REST API
      // has nothing else to tell it apart by.
      if message.hasPrefix("Bookmark quota exceeded"), let quota = Int(message.filter(\.isNumber)) {
        throw APIError.limitReached(quota: quota)
      }
      throw APIError.rejected(message)
    }
  }

  private func decode<T: Decodable>(_ data: Data) throws -> T {
    do {
      return try JSONDecoder().decode(T.self, from: data)
    } catch {
      // Something else answered, like a captive portal's sign-in page.
      throw APIError.unreachable
    }
  }

  /// The server sends either `{ "error": "..." }` or plain text.
  private func message(in data: Data) -> String? {
    if let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
      return json["error"] as? String ?? json["message"] as? String
    }
    guard let text = String(data: data, encoding: .utf8), !text.isEmpty, text.count < 300,
      !text.contains("<")
    else { return nil }
    return text
  }
}
