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
  /// Whether the card is counting down to closing by itself.
  @Published private(set) var isClosing = false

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
  private(set) var existingLists: Task<Void, Never>?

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
    switch content {
    case .link(let url, _, _): input = .link(url: url)
    case .text(let text): input = .text(text)
    case .files(let shared): files = shared
    case nil:
      return setPhase(.failed(message: L("sharing.unsupported"), canRetry: false))
    }

    func queue() -> Bool { input.flatMap { try? AppGroup.queue($0) } != nil }

    guard let credentials = AppGroup.credentials() else {
      return setPhase(queue() ? .queuedUntilAppOpens : .signedOut)
    }
    guard let api = KarakeepAPI(credentials) else { return setPhase(.signedOut) }
    self.api = api

    // In case iOS stops the extension before the server answers. Requests time
    // out sooner than this.
    let backup = input.flatMap {
      try? AppGroup.queue($0, sendingUntil: Date(timeIntervalSinceNow: 30))
    }

    await withBackgroundTime {
      defer { if let backup { try? FileManager.default.removeItem(at: backup) } }
      do {
        if let input {
          self.didSave([try await api.createBookmark(input)])
        } else {
          try await self.saveFiles(files, with: api)
        }
      } catch APIError.unauthorized {
        self.setPhase(.signedOut)
      } catch APIError.rejected(let message) {
        self.setPhase(.failed(message: message, canRetry: true))
      } catch {
        // If the backup is gone, the app has signed out or taken over, so it
        // can't go back in the queue.
        let isOurs = backup.map { (try? FileManager.default.removeItem(at: $0)) != nil } ?? false
        self.setPhase(
          isOurs && queue()
            ? .queued : .failed(message: L("sharing.unreachable"), canRetry: true))
      }
    }
  }

  /// Saves every file it can, then reports on all of them at once.
  private func saveFiles(_ files: [SharedFile], with api: KarakeepAPI) async throws {
    var saved: [SavedBookmark] = []
    var failed: [SharedFile] = []
    var firstError: Error?
    for file in files {
      do {
        saved.append(try await api.createBookmark(api.upload(file)))
      } catch {
        failed.append(file)
        firstError = firstError ?? error
      }
    }
    if saved.isEmpty, let firstError { throw firstError }
    savedFiles += saved
    if failed.isEmpty { return didSave(savedFiles) }
    AppGroup.markUsed()
    // So retrying doesn't save the others twice.
    content = .files(failed)
    setPhase(
      .failed(
        message: L("sharing.some_files_failed")
          .replacingOccurrences(of: "{{failed}}", with: "\(failed.count)")
          .replacingOccurrences(of: "{{total}}", with: "\(files.count)"),
        canRetry: true))
  }

  private func didSave(_ saved: [SavedBookmark]) {
    AppGroup.markUsed()
    bookmarkIds = saved.map(\.bookmark.id)
    let existing = saved.count == 1 && saved[0].alreadyExisted
    if existing, let bookmark = saved.first?.bookmark {
      tags = bookmark.tags
      note = bookmark.note ?? ""
      isFavourited = bookmark.favourited
      existingLists = Task {
        if let lists = try? await api?.lists(of: bookmark.id) {
          listIds = Set(lists.map(\.id))
        }
      }
    }
    setPhase(.saved(alreadyExisted: existing))
  }

  private func setPhase(_ newPhase: Phase) {
    withAnimation(.spring(response: 0.45, dampingFraction: 0.75)) { phase = newPhase }
    switch newPhase {
    case .saving: break
    case .saved, .queued:
      UINotificationFeedbackGenerator().notificationOccurred(.success)
      scheduleClose()
    case .queuedUntilAppOpens, .signedOut:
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
    case .files(let files):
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
    isClosing = true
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
    isClosing = false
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
