import SwiftUI

extension Color {
  /// Matches `primary` in the app's theme/colors.ts.
  static let karakeep = Color(
    uiColor: UIColor { traits in
      traits.userInterfaceStyle == .dark
        ? UIColor(red: 3 / 255, green: 133 / 255, blue: 1, alpha: 1)
        : UIColor(red: 0, green: 123 / 255, blue: 1, alpha: 1)
    })
}

struct ShareSheet: View {
  enum Editor { case tags, lists, note }

  @StateObject var model: ShareModel
  /// Gets the path to open in the app, if any.
  let onFinish: (String?) -> Void

  @State private var editor: Editor?
  @State private var cardHeight: CGFloat = 200
  @State private var detent = PresentationDetent.height(200)
  @State private var bottomInset: CGFloat = 0
  @Environment(\.horizontalSizeClass) private var sizeClass

  /// Detents leave room for the home indicator, which the card's own padding
  /// already does. iPads center the sheet, away from it.
  private var cardDetent: PresentationDetent {
    .height(cardHeight - (sizeClass == .regular ? 0 : bottomInset))
  }

  var body: some View {
    GeometryReader { proxy in
      Color.clear
        .onAppear { bottomInset = proxy.safeAreaInsets.bottom }
        .onChange(of: proxy.safeAreaInsets.bottom) { bottomInset = $0 }
    }
      .onAppear(perform: model.start)
      .sheet(isPresented: $model.isPresented, onDismiss: { onFinish(model.appPath) }) {
        content
          .presentationDetents(
            editor == nil ? [cardDetent] : [.medium, .large], selection: $detent)
          .onChange(of: cardDetent) { if editor == nil { detent = $0 } }
          .presentationDragIndicator(.hidden)
          // The share sheet stays visible underneath, which is a lot for the
          // system's glass to blur on its own.
          .background(Color(uiColor: .systemBackground).opacity(0.8).ignoresSafeArea())
      }
  }

  @ViewBuilder private var content: some View {
    switch editor {
    case nil:
      ShareCard(model: model, edit: open)
        .fixedSize(horizontal: false, vertical: true)
        .background {
          GeometryReader { proxy in
            Color.clear
              .onAppear { cardHeight = proxy.size.height }
              .onChange(of: proxy.size.height) { cardHeight = $0 }
          }
        }
        .frame(minHeight: 0, maxHeight: .infinity, alignment: .top)
        .ignoresSafeArea(edges: .bottom)
    case .tags: TagsEditor(model: model, done: close)
    case .lists: ListsEditor(model: model, done: close)
    case .note: NoteEditor(model: model, done: close)
    }
  }

  private func open(_ newEditor: Editor) {
    model.cancelClose()
    withAnimation(.snappy) {
      editor = newEditor
      detent = .medium
    }
  }

  private func close() {
    withAnimation(.snappy) {
      editor = nil
      detent = cardDetent
    }
    model.scheduleClose()
  }
}

// MARK: - Card

struct ShareCard: View {
  @ObservedObject var model: ShareModel
  let edit: (ShareSheet.Editor) -> Void

  var body: some View {
    VStack(spacing: 20) {
      HStack(alignment: .top, spacing: 14) {
        Button(action: model.openApp) { summary }
          .buttonStyle(PressableStyle())
          .disabled(!model.phase.isSaved)
          .accessibilityHint(model.phase.isSaved ? L("sharing.open_app") : "")
        CloseButton(model: model)
      }
      footer
    }
    .padding(20)
    .contentShape(Rectangle())
    .onTapGesture { model.cancelClose() }
    .dynamicTypeSize(...DynamicTypeSize.accessibility2)
  }

  private var summary: some View {
    HStack(alignment: .top, spacing: 14) {
      Thumbnail(model: model)
      VStack(alignment: .leading, spacing: 3) {
        HStack(spacing: 5) {
          Text(status)
            .font(.headline)
            .contentTransition(.opacity)
          if model.phase.isSaved {
            Image(systemName: "chevron.forward")
              .font(.footnote.bold())
              .foregroundStyle(.tertiary)
              .accessibilityHidden(true)
          }
        }
        if let detail {
          Text(detail)
            .font(.subheadline)
            .foregroundStyle(.secondary)
            .lineLimit(isProblem ? 4 : 2)
        }
        if !isProblem, let subtitle = model.subtitle {
          Text(subtitle)
            .font(.footnote)
            .foregroundStyle(.secondary)
            .lineLimit(1)
        }
      }
      .multilineTextAlignment(.leading)
      .frame(maxWidth: .infinity, alignment: .leading)
    }
    .contentShape(Rectangle())
  }

  @ViewBuilder private var footer: some View {
    switch model.phase {
    case .saving, .saved:
      VStack(spacing: 10) {
        HStack(spacing: 8) {
          ActionButton(
            icon: "number", label: L("tabs.tags"), count: model.tags.count
          ) { edit(.tags) }
          ActionButton(
            icon: "list.bullet", label: L("tabs.lists"), count: model.listIds.count
          ) { edit(.lists) }
          ActionButton(
            icon: "square.and.pencil", label: L("bookmarks.note_title"),
            isOn: !model.note.isEmpty
          ) { edit(.note) }
          ActionButton(
            icon: model.isFavourited ? "star.fill" : "star",
            label: L("bookmark_actions.favourite"), isOn: model.isFavourited
          ) {
            model.toggleFavourite()
            model.scheduleClose()
          }
        }
        .disabled(!model.phase.isSaved)
        if model.editFailed { EditError() }
      }
    case .failed(_, canRetry: true):
      WideButton(label: L("actions.retry"), isPrimary: true, action: model.retry)
    case .queuedUntilAppOpens, .signedOut:
      WideButton(label: L("sharing.open_app"), isPrimary: true, action: model.openApp)
    case .queued, .limitReached, .failed:
      // Also keeps the card from getting so short that iOS insets the sheet.
      WideButton(label: L("sharing.dismiss"), isPrimary: false) { model.isPresented = false }
    }
  }

  private var status: String {
    switch model.phase {
    case .saving: L("bookmarks.saving_ellipsis")
    case .saved(alreadyExisted: false): L("sharing.saved_new")
    case .saved(alreadyExisted: true): L("sharing.saved_existing")
    case .queued: L("sharing.queued_title")
    case .queuedUntilAppOpens: L("sharing.open_app_title")
    case .signedOut: L("sharing.signed_out_title")
    case .limitReached(let quota, _):
      L("sharing.limit_reached").replacingOccurrences(of: "{{quota}}", with: quota.formatted())
    case .failed: L("sharing.error_title")
    }
  }

  private var detail: String? {
    switch model.phase {
    case .saving, .saved: model.title?.split(whereSeparator: \.isWhitespace).joined(separator: " ")
    case .queued: L("sharing.queued_subtitle")
    case .queuedUntilAppOpens: L("sharing.open_app_subtitle")
    case .signedOut: L("sharing.signed_out_subtitle")
    case .limitReached(_, let notSaved): notSaved
    case .failed(let message, _): message
    }
  }

  /// These need the room to explain themselves.
  private var isProblem: Bool {
    switch model.phase {
    case .saving, .saved: false
    default: true
    }
  }
}

/// What was shared. A bookmark ribbon, like the one in the logo, drops over it
/// once it's saved.
private struct Thumbnail: View {
  @ObservedObject var model: ShareModel
  @Environment(\.accessibilityReduceMotion) private var reduceMotion

  private let shape = RoundedRectangle(cornerRadius: 16, style: .continuous)

  var body: some View {
    ZStack {
      if model.fileCount > 1 {
        shape.fill(.tertiary).rotationEffect(.degrees(9))
      }
      ZStack {
        Rectangle().fill(Color(uiColor: .tertiarySystemFill))
        if let image = model.image {
          Image(uiImage: image).resizable().scaledToFill().transition(.opacity)
        } else {
          placeholder.foregroundStyle(.secondary)
        }
      }
      .frame(width: 76, height: 76)
      .clipShape(shape)
      .overlay { shape.strokeBorder(.primary.opacity(0.08)) }
      .overlay(alignment: .topTrailing) { badge }
    }
    .frame(width: 76, height: 76)
    .animation(.easeOut(duration: 0.25), value: model.image)
    .accessibilityHidden(true)
  }

  @ViewBuilder private var placeholder: some View {
    if model.isLink, let initial = model.subtitle?.first {
      Text(String(initial).uppercased())
        .font(.system(size: 32, weight: .semibold, design: .rounded))
    } else {
      Image(systemName: model.fileCount > 0 ? "photo" : "text.alignleft").font(.title2)
    }
  }

  @ViewBuilder private var badge: some View {
    switch model.phase {
    case .saving:
      ProgressView()
        .controlSize(.small)
        .padding(5)
        .background(.regularMaterial, in: Circle())
        .padding(5)
        .transition(.opacity)
    case .saved:
      Ribbon()
        .fill(Color.karakeep)
        .shadow(color: .black.opacity(0.25), radius: 2, y: 1)
        .frame(width: 18, height: 30)
        .padding(.trailing, 10)
        .transition(
          reduceMotion ? .opacity : .scale(scale: 0.01, anchor: .top).combined(with: .opacity))
    case .queued, .queuedUntilAppOpens:
      symbol("clock", .systemOrange)
    case .signedOut, .limitReached, .failed:
      symbol("exclamationmark", .systemRed)
    }
  }

  private func symbol(_ name: String, _ color: UIColor) -> some View {
    Image(systemName: name)
      .font(.system(size: 12, weight: .bold))
      .foregroundStyle(.white)
      .frame(width: 22, height: 22)
      // A SwiftUI color would blend into the image behind it in dark mode.
      .background(Color(uiColor: color), in: Circle())
      .padding(5)
      .transition(.opacity)
  }
}

private struct Ribbon: Shape {
  func path(in rect: CGRect) -> Path {
    var path = Path()
    path.move(to: CGPoint(x: rect.minX, y: rect.minY))
    path.addLine(to: CGPoint(x: rect.maxX, y: rect.minY))
    path.addLine(to: CGPoint(x: rect.maxX, y: rect.maxY))
    path.addLine(to: CGPoint(x: rect.midX, y: rect.maxY - rect.width * 0.4))
    path.addLine(to: CGPoint(x: rect.minX, y: rect.maxY))
    path.closeSubpath()
    return path
  }
}

/// Its ring runs out as the card is about to close by itself.
private struct CloseButton: View {
  @ObservedObject var model: ShareModel
  @State private var remaining: CGFloat = 0

  var body: some View {
    Button {
      model.isPresented = false
    } label: {
      Image(systemName: "xmark")
        .font(.system(size: 12, weight: .bold))
        .foregroundStyle(.secondary)
        .frame(width: 30, height: 30)
        .background(Color(uiColor: .tertiarySystemFill), in: Circle())
        .overlay {
          Circle()
            .trim(from: 0, to: remaining)
            .stroke(Color.karakeep, style: StrokeStyle(lineWidth: 2, lineCap: .round))
            .rotationEffect(.degrees(-90))
        }
        .padding(7)
        .contentShape(Rectangle())
    }
    .buttonStyle(.plain)
    .padding(-7)
    .accessibilityLabel(L("sharing.dismiss"))
    .onAppear { update(model.closesAt) }
    .onChange(of: model.closesAt, perform: update)
  }

  private func update(_ closesAt: Date?) {
    if closesAt != nil {
      remaining = 1
      withAnimation(.linear(duration: ShareModel.closeDelay)) { remaining = 0 }
    } else {
      withAnimation(.easeOut(duration: 0.2)) { remaining = 0 }
    }
  }
}

private struct WideButton: View {
  let label: String
  let isPrimary: Bool
  let action: () -> Void

  var body: some View {
    Button(action: action) {
      Text(label)
        .font(.headline)
        .frame(maxWidth: .infinity, minHeight: 48)
        .foregroundStyle(isPrimary ? .white : .primary)
        .background(isPrimary ? Color.karakeep : Color(uiColor: .tertiarySystemFill), in: Capsule())
    }
    .buttonStyle(PressableStyle())
  }
}

private struct ActionButton: View {
  let icon: String
  let label: String
  var count = 0
  var isOn = false
  let action: () -> Void

  @Environment(\.isEnabled) private var isEnabled

  private var isActive: Bool { isOn || count > 0 }

  var body: some View {
    Button(action: action) {
      VStack(spacing: 5) {
        HStack(spacing: 4) {
          Image(systemName: icon).font(.system(size: 18, weight: .medium))
          if count > 0 {
            Text("\(count)").font(.system(size: 15, weight: .semibold, design: .rounded))
          }
        }
        .frame(height: 22)
        Text(label)
          .font(.caption.weight(.medium))
          .lineLimit(1)
          .minimumScaleFactor(0.75)
      }
      .padding(.horizontal, 4)
      .frame(maxWidth: .infinity, minHeight: 62)
      .foregroundStyle(isActive ? Color.karakeep : .primary)
      .background(
        isActive ? Color.karakeep.opacity(0.14) : Color(uiColor: .tertiarySystemFill),
        in: RoundedRectangle(cornerRadius: 18, style: .continuous))
      .opacity(isEnabled ? 1 : 0.45)
    }
    .buttonStyle(PressableStyle())
    .accessibilityLabel(label)
    .accessibilityValue(count > 0 ? "\(count)" : "")
    .accessibilityAddTraits(isActive ? .isSelected : [])
  }
}

struct PressableStyle: ButtonStyle {
  func makeBody(configuration: Configuration) -> some View {
    configuration.label
      .scaleEffect(configuration.isPressed ? 0.95 : 1)
      .animation(.snappy(duration: 0.2), value: configuration.isPressed)
  }
}

struct EditError: View {
  var body: some View {
    Text(L("tags.something_went_wrong_try_again"))
      .font(.footnote)
      .foregroundStyle(.red)
      .frame(maxWidth: .infinity, alignment: .leading)
  }
}
