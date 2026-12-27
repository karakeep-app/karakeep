import SwiftUI

/// The frame the editors share. Changes save as they're made, so there's only
/// a way back.
private struct EditorScreen<Content: View>: View {
  let title: String
  @ObservedObject var model: ShareModel
  let done: () -> Void
  @ViewBuilder let content: Content

  var body: some View {
    VStack(spacing: 14) {
      HStack {
        Text(title).font(.title3.bold()).accessibilityAddTraits(.isHeader)
        Spacer()
        Button(L("actions.done"), action: done)
          .font(.body.weight(.semibold))
          .buttonStyle(.borderedProminent)
          .buttonBorderShape(.capsule)
          .tint(.karakeep)
      }
      if model.editFailed { EditError() }
      content
    }
    .padding([.horizontal, .top], 20)
    .frame(maxHeight: .infinity, alignment: .top)
  }
}

private struct SearchField: View {
  let placeholder: String
  @Binding var text: String
  var onSubmit: () -> Void = {}

  var body: some View {
    HStack(spacing: 8) {
      Image(systemName: "magnifyingglass").foregroundStyle(.secondary)
      TextField(placeholder, text: $text)
        .textInputAutocapitalization(.never)
        .autocorrectionDisabled()
        .submitLabel(.done)
        .onSubmit(onSubmit)
    }
    .padding(.horizontal, 14)
    .frame(minHeight: 44)
    .background(Color(uiColor: .tertiarySystemFill), in: Capsule())
  }
}

// MARK: - Tags

struct TagsEditor: View {
  @ObservedObject var model: ShareModel
  let done: () -> Void

  @State private var query = ""
  @State private var suggestions: [Tag]?

  private var name: String {
    query.trimmingCharacters(in: .whitespaces.union(CharacterSet(charactersIn: "#")))
  }

  /// Suggestions stay where they are when tapped. Only tags that aren't
  /// suggested, like new ones, are added in front.
  private var visibleTags: [Tag] {
    let suggestions = suggestions ?? []
    return (model.tags.filter { !suggestions.contains($0) } + suggestions)
      .filter { name.isEmpty || $0.name.localizedCaseInsensitiveContains(name) }
  }

  private var exactMatch: Tag? {
    visibleTags.first { $0.name.caseInsensitiveCompare(name) == .orderedSame }
  }

  var body: some View {
    EditorScreen(title: L("tabs.tags"), model: model, done: done) {
      SearchField(placeholder: L("tags_tab.search_placeholder"), text: $query, onSubmit: submit)
      ScrollView {
        FlowLayout(spacing: 8) {
          if !name.isEmpty, suggestions != nil, exactMatch == nil {
            Chip(
              label: L("manage_tags.create_tag").replacingOccurrences(of: "{{name}}", with: name),
              icon: "plus", isOn: false, action: submit)
          }
          ForEach(visibleTags) { tag in
            Chip(label: tag.name, icon: nil, isOn: model.tags.contains(tag)) { model.toggle(tag) }
          }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.bottom, 20)
      }
      .scrollDismissesKeyboard(.interactively)
      .overlay {
        if suggestions == nil { ProgressView() }
      }
    }
    .task(id: name) {
      if !name.isEmpty { try? await Task.sleep(nanoseconds: 200_000_000) }
      guard !Task.isCancelled else { return }
      let found = try? await model.api?.tags(matching: name)
      if !Task.isCancelled { suggestions = found ?? suggestions ?? [] }
    }
  }

  private func submit() {
    guard !name.isEmpty else { return }
    let tag = exactMatch ?? Tag(name: name)
    if !model.tags.contains(tag) { model.toggle(tag) }
    query = ""
  }
}

private struct Chip: View {
  let label: String
  let icon: String?
  let isOn: Bool
  let action: () -> Void

  var body: some View {
    Button(action: action) {
      HStack(spacing: 5) {
        if let icon = isOn ? "checkmark" : icon {
          Image(systemName: icon).font(.caption.bold())
        }
        Text(label).lineLimit(1)
      }
      .font(.subheadline.weight(.medium))
      .padding(.horizontal, 14)
      .frame(minHeight: 36)
      .foregroundStyle(isOn ? .white : .primary)
      .background(isOn ? Color.karakeep : Color(uiColor: .tertiarySystemFill), in: Capsule())
      .contentShape(Capsule())
    }
    .buttonStyle(PressableStyle())
    .accessibilityAddTraits(isOn ? .isSelected : [])
  }
}

private struct FlowLayout: Layout {
  let spacing: CGFloat

  func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
    let width = proposal.width ?? .infinity
    let frames = arrange(subviews, in: width)
    return CGSize(
      width: proposal.width ?? frames.map(\.maxX).max() ?? 0, height: frames.map(\.maxY).max() ?? 0)
  }

  func placeSubviews(
    in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()
  ) {
    for (subview, frame) in zip(subviews, arrange(subviews, in: bounds.width)) {
      subview.place(
        at: CGPoint(x: bounds.minX + frame.minX, y: bounds.minY + frame.minY),
        proposal: ProposedViewSize(frame.size))
    }
  }

  private func arrange(_ subviews: Subviews, in width: CGFloat) -> [CGRect] {
    var origin = CGPoint.zero
    var rowHeight: CGFloat = 0
    return subviews.map { subview in
      var size = subview.sizeThatFits(.unspecified)
      size.width = min(size.width, width)
      if origin.x > 0, origin.x + size.width > width {
        origin = CGPoint(x: 0, y: origin.y + rowHeight + spacing)
        rowHeight = 0
      }
      defer {
        origin.x += size.width + spacing
        rowHeight = max(rowHeight, size.height)
      }
      return CGRect(origin: origin, size: size)
    }
  }
}

// MARK: - Lists

struct ListsEditor: View {
  @ObservedObject var model: ShareModel
  let done: () -> Void

  private struct Row: Identifiable {
    let list: BookmarkList
    /// The names of the lists it's nested in, outermost first.
    let parents: [String]
    var id: String { list.id }
    var path: String { (parents + [list.name]).joined(separator: "/") }
  }

  @State private var query = ""
  @State private var rows: [Row]?
  @State private var loadFailed = false

  private var visibleRows: [Row] {
    (rows ?? []).filter { query.isEmpty || $0.list.name.localizedCaseInsensitiveContains(query) }
  }

  var body: some View {
    EditorScreen(title: L("tabs.lists"), model: model, done: done) {
      SearchField(placeholder: L("lists.search_lists_placeholder"), text: $query)
      ScrollView {
        LazyVStack(spacing: 0) {
          ForEach(visibleRows) { row in
            rowButton(row)
            if row.id != visibleRows.last?.id { Divider().padding(.leading, 44) }
          }
        }
        .padding(.bottom, 20)
      }
      .scrollDismissesKeyboard(.interactively)
      .overlay {
        if loadFailed {
          Text(L("sharing.unreachable")).foregroundStyle(.secondary)
        } else if rows == nil {
          ProgressView()
        } else if visibleRows.isEmpty {
          Text(query.isEmpty ? L("manage_lists.no_lists") : L("manage_lists.no_matching"))
            .foregroundStyle(.secondary)
        }
      }
    }
    .task {
      guard let lists = try? await model.api?.lists() else {
        loadFailed = !Task.isCancelled
        return
      }
      // Otherwise its current lists could show up unchecked.
      await model.existingLists?.value
      rows = Self.rows(from: lists)
    }
  }

  private func rowButton(_ row: Row) -> some View {
    let isOn = model.listIds.contains(row.id)
    return Button {
      model.toggle(row.list)
    } label: {
      HStack(spacing: 12) {
        Text(row.list.icon).font(.title2).frame(width: 32)
        VStack(alignment: .leading, spacing: 1) {
          Text(row.list.name).foregroundStyle(.primary)
          if !row.parents.isEmpty {
            Text(row.parents.joined(separator: " › ")).font(.caption).foregroundStyle(.secondary)
          }
        }
        .lineLimit(1)
        Spacer()
        Image(systemName: isOn ? "checkmark.circle.fill" : "circle")
          .font(.title2)
          .foregroundStyle(isOn ? AnyShapeStyle(Color.karakeep) : AnyShapeStyle(.quaternary))
      }
      .frame(minHeight: 52)
      .contentShape(Rectangle())
    }
    .buttonStyle(.plain)
    .accessibilityAddTraits(isOn ? .isSelected : [])
  }

  private static func rows(from lists: [BookmarkList]) -> [Row] {
    let byId = Dictionary(lists.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
    return lists.filter(\.canAddBookmarks)
      .map { list in
        var parents: [String] = []
        var parent = list.parentId.flatMap { byId[$0] }
        while let current = parent, parents.count < lists.count {
          parents.insert(current.name, at: 0)
          parent = current.parentId.flatMap { byId[$0] }
        }
        return Row(list: list, parents: parents)
      }
      .sorted { $0.path.localizedStandardCompare($1.path) == .orderedAscending }
  }
}

// MARK: - Note

struct NoteEditor: View {
  @ObservedObject var model: ShareModel
  let done: () -> Void

  @State private var text = ""
  @FocusState private var isFocused: Bool

  var body: some View {
    EditorScreen(title: L("bookmarks.note_title"), model: model, done: done) {
      TextEditor(text: $text)
        .focused($isFocused)
        .scrollContentBackground(.hidden)
        .padding(.horizontal, 10)
        .padding(.vertical, 6)
        .background(alignment: .topLeading) {
          if text.isEmpty {
            Text(L("highlights.dock_add_note"))
              .foregroundStyle(.tertiary)
              .padding(.horizontal, 15)
              .padding(.vertical, 14)
              .accessibilityHidden(true)
          }
        }
        .background(
          Color(uiColor: .tertiarySystemFill),
          in: RoundedRectangle(cornerRadius: 18, style: .continuous))
        .padding(.bottom, 20)
    }
    .onAppear {
      text = model.note
      isFocused = true
    }
    // Also when the sheet is swiped away.
    .onDisappear { model.setNote(text) }
  }
}
