import SwiftUI
import UIKit

@MainActor
final class ShareModel: ObservableObject {
  enum Phase: Equatable {
    case saving
    case saved(alreadyExisted: Bool)
    /// Kept on the device until the app can send it.
    case queued
    /// Also kept, but because the app hasn't shared its sign-in with us yet.
    case queuedUntilAppOpens
    case signedOut
    /// App Review doesn't allow extensions to sell anything, so this must not
    /// mention upgrading.
    case limitReached(quota: Int, notSaved: String)
    case failed(message: String, canRetry: Bool)

    var isSaved: Bool {
      if case .saved = self { return true }
      return false
    }
  }

  static let closeDelay: TimeInterval = 4

  @Published private(set) var phase = Phase.saving
  @Published var isPresented = false
  /// Where to go in the app once the card has closed.
  private(set) var appPath: String?
  /// Set while the card is counting down to closing by itself.
  @Published private(set) var closesAt: Date?

  @Published private(set) var title: String?
  @Published private(set) var subtitle: String?
  @Published private(set) var image: UIImage?
  @Published private(set) var fileCount = 0
  @Published private(set) var isLink = false

  @Published private(set) var tags: [Tag] = []
  @Published private(set) var listIds: Set<String> = []
  @Published private(set) var note = ""
  @Published private(set) var isFavourited = false
  @Published private(set) var editFailed = false

  private let items: [NSExtensionItem]
  private var content: SharedContent?
  private(set) var api: KarakeepAPI?
  private var bookmarkIds: [String] = []
  /// The files that were saved before retrying the ones that failed.
  private var savedFiles: [SavedBookmark] = []
  /// Edits run one after the other, so quick taps can't overtake each other.
  private var lastEdit: Task<Void, Never>?
  private var closeTask: Task<Void, Never>?
  /// Finds the lists of a bookmark that was saved before.
  private var existingLists: Task<Void, Error>?

  init(items: [NSExtensionItem]) {
    self.items = items
  }

  // MARK: - Saving

  func start() {
    // Not tied to the view, so closing the card doesn't cancel it.
    Task {
      isPresented = true
      content = await SharedContent.load(from: items)
      Task { await loadPreview() }
      await save()
    }
  }

  func retry() {
    setPhase(.saving)
    Task { await save() }
  }

  private func save() async {
    var input: BookmarkInput?
    var files: [SharedFile] = []
    var unreadable = 0
    switch content {
    case .link(let url, _, _): input = .link(url: url)
    case .text(let text): input = .text(text)
    case .files(let shared, let failed): files = shared; unreadable = failed
    case nil:
      return setPhase(.failed(message: L("sharing.unsupported"), canRetry: false))
    }

    let credentials = AppGroup.credentials()
    func queue(sendingUntil: Date? = nil) -> URL? {
      input.flatMap {
        try? AppGroup.queue($0, sessionId: credentials?.sessionId, sendingUntil: sendingUntil)
      }
    }

    guard let credentials else {
      return setPhase(queue() == nil ? .signedOut : .queuedUntilAppOpens)
    }
    guard let api = KarakeepAPI(credentials) else { return setPhase(.signedOut) }
    self.api = api

    // In case iOS stops the extension before the server answers.
    let backup = queue(sendingUntil: Date(timeIntervalSinceNow: KarakeepAPI.deadline + 5))

    await withBackgroundTime {
      defer { if let backup { try? FileManager.default.removeItem(at: backup) } }
      do {
        if let input {
          self.didSave([try await api.createBookmark(input)])
        } else {
          try await self.saveFiles(files, unreadable: unreadable, with: api)
        }
      } catch APIError.unauthorized {
        self.setPhase(.signedOut)
      } catch APIError.limitReached(let quota) {
        self.setPhase(.limitReached(quota: quota, notSaved: L("sharing.limit_not_saved")))
      } catch APIError.rejected(let message) {
        self.setPhase(.failed(message: message, canRetry: true))
      } catch {
        self.setPhase(
          queue() == nil
            ? .failed(message: L("sharing.unreachable"), canRetry: true) : .queued)
      }
    }
  }

  /// Saves every file it can, then reports on all of them at once.
  private func saveFiles(
    _ files: [SharedFile], unreadable: Int, with api: KarakeepAPI
  ) async throws {
    var saved: [SavedBookmark] = []
    var failed: [SharedFile] = []
    var firstError: Error?
    var exceededQuota: Int?
    for file in files {
      do {
        saved.append(try await api.createBookmark(api.upload(file)))
      } catch {
        failed.append(file)
        firstError = firstError ?? error
        if case APIError.limitReached(let quota) = error { exceededQuota = quota }
      }
    }
    let someFilesFailed = L("sharing.some_files_failed")
      .replacingOccurrences(of: "{{failed}}", with: "\(failed.count + unreadable)")
      .replacingOccurrences(of: "{{total}}", with: "\(files.count + unreadable)")
    if let exceededQuota, files.count + unreadable > 1 {
      if !saved.isEmpty { AppGroup.markUsed() }
      return setPhase(.limitReached(quota: exceededQuota, notSaved: someFilesFailed))
    }
    if saved.isEmpty, let firstError { throw firstError }
    savedFiles += saved
    if failed.isEmpty, unreadable == 0 { return didSave(savedFiles) }
    AppGroup.markUsed()
    // So retrying doesn't save the others twice.
    content = .files(failed, unreadable: unreadable)
    setPhase(.failed(message: someFilesFailed, canRetry: !failed.isEmpty))
  }

  private func didSave(_ saved: [SavedBookmark]) {
    AppGroup.markUsed()
    bookmarkIds = saved.map(\.bookmark.id)
    let existing = saved.count == 1 && saved[0].alreadyExisted
    if existing, let bookmark = saved.first?.bookmark {
      tags = bookmark.tags
      note = bookmark.note ?? ""
      isFavourited = bookmark.favourited
      findExistingLists()
    }
    setPhase(.saved(alreadyExisted: existing))
  }

  private func findExistingLists() {
    guard let api, let id = bookmarkIds.first else { return }
    existingLists = Task { listIds = Set(try await api.lists(of: id).map(\.id)) }
  }

  /// All lists, once it's known which ones the bookmark is already in.
  /// Otherwise those could show up unchecked.
  func lists() async throws -> [BookmarkList] {
    if case .failure = await existingLists?.result { findExistingLists() }
    try await existingLists?.value
    return try await api?.lists() ?? []
  }

  private func setPhase(_ newPhase: Phase) {
    withAnimation(.spring(response: 0.45, dampingFraction: 0.75)) { phase = newPhase }
    switch newPhase {
    case .saving: break
    case .saved, .queued:
      UINotificationFeedbackGenerator().notificationOccurred(.success)
      scheduleClose()
    case .queuedUntilAppOpens, .signedOut, .limitReached:
      UINotificationFeedbackGenerator().notificationOccurred(.warning)
    case .failed:
      UINotificationFeedbackGenerator().notificationOccurred(.error)
    }
  }

  private func loadPreview() async {
    switch content {
    case .link(let url, let pageTitle, let imageURL):
      isLink = true
      let link = URL(string: url)
      title = pageTitle
      subtitle = link?.displayHost ?? url
      if let imageURL {
        image = await PreviewLoader.image(at: imageURL)
      } else if let link {
        let metadata = await PreviewLoader.metadata(for: link)
        withAnimation { title = title ?? metadata.title; image = metadata.image }
      }
    case .text(let text):
      title = text.trimmingCharacters(in: .whitespacesAndNewlines)
    case .files(let files, _):
      fileCount = files.count
      title = files.first?.name
      if files.count > 1 { subtitle = "+\(files.count - 1)" }
      if let first = files.first { image = await PreviewLoader.thumbnail(of: first) }
    case nil: break
    }
  }

  // MARK: - Editing what was saved

  func toggle(_ tag: Tag) {
    let attach = !tags.contains(tag)
    withAnimation(.snappy) {
      if attach { tags.append(tag) } else { tags.removeAll { $0 == tag } }
    }
    edit { api, id in
      try await api.setTag(tag.name, attached: attach, on: id)
    } undo: {
      if attach { self.tags.removeAll { $0 == tag } } else { self.tags.append(tag) }
    }
  }

  func toggle(_ list: BookmarkList) {
    let add = !listIds.contains(list.id)
    if add { listIds.insert(list.id) } else { listIds.remove(list.id) }
    edit { api, id in
      try await api.setList(list.id, added: add, for: id)
    } undo: {
      if add { self.listIds.remove(list.id) } else { self.listIds.insert(list.id) }
    }
  }

  func toggleFavourite() {
    let favourited = !isFavourited
    isFavourited = favourited
    edit { api, id in
      try await api.update(id, ["favourited": favourited])
    } undo: {
      self.isFavourited = !favourited
    }
  }

  func setNote(_ newNote: String) {
    let previous = note
    guard newNote != previous else { return }
    note = newNote
    edit { api, id in
      try await api.update(id, ["note": newNote])
    } undo: {
      self.note = previous
    }
  }

  private func edit(
    _ change: @escaping (KarakeepAPI, String) async throws -> Void, undo: @escaping () -> Void
  ) {
    guard let api else { return }
    UISelectionFeedbackGenerator().selectionChanged()
    editFailed = false
    let previous = lastEdit
    lastEdit = Task {
      await withBackgroundTime {
        await previous?.value
        do {
          for id in self.bookmarkIds { try await change(api, id) }
          // The app may have been opened, and refreshed, before this finished.
          AppGroup.markUsed()
        } catch {
          undo()
          self.editFailed = true
          self.cancelClose()
          UINotificationFeedbackGenerator().notificationOccurred(.error)
        }
      }
    }
  }

  // MARK: - Closing

  func scheduleClose() {
    // Leave enough time for people who move through the card element by element.
    guard phase.isSaved || phase == .queued, !editFailed, !UIAccessibility.isVoiceOverRunning,
      !UIAccessibility.isSwitchControlRunning
    else { return }
    closesAt = Date(timeIntervalSinceNow: Self.closeDelay)
    closeTask?.cancel()
    closeTask = Task {
      try? await Task.sleep(nanoseconds: UInt64(Self.closeDelay * 1_000_000_000))
      if !Task.isCancelled { isPresented = false }
    }
  }

  /// Goes to what was saved: a bookmark, or the home screen if there are more.
  /// Without any, it only brings up the app.
  func openApp() {
    cancelClose()
    switch bookmarkIds.count {
    case 0: appPath = ""
    case 1: appPath = "/dashboard/bookmarks/\(bookmarkIds[0])"
    default: appPath = "/"
    }
    isPresented = false
  }

  func cancelClose() {
    closeTask?.cancel()
    closesAt = nil
  }

  /// Lets a request finish if the card is dismissed while it's running.
  private func withBackgroundTime(_ work: () async -> Void) async {
    let finished = DispatchSemaphore(value: 0)
    ProcessInfo.processInfo.performExpiringActivity(withReason: "Saving") { expired in
      if expired { finished.signal() } else { finished.wait() }
    }
    await work()
    finished.signal()
  }
}
