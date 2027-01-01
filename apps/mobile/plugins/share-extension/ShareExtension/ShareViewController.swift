import SwiftUI
import UIKit

/// Saves what was shared and shows it in a sheet over the app it came from.
/// Named by the storyboard that expo-share-intent generates.
class ShareViewController: UIViewController {
  override func viewDidLoad() {
    super.viewDidLoad()
    view.backgroundColor = .clear

    let items = extensionContext?.inputItems as? [NSExtensionItem] ?? []
    let host = UIHostingController(
      rootView: ShareSheet(model: ShareModel(items: items)) { [weak self] appPath in
        if let appPath { self?.openApp(at: appPath) }
        self?.extensionContext?.completeRequest(returningItems: nil)
      })
    host.view.backgroundColor = .clear
    addChild(host)
    host.view.frame = view.bounds
    host.view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    view.addSubview(host.view)
    host.didMove(toParent: self)
  }

  /// Extensions have no official way to open their app, so this looks for the
  /// `UIApplication` that hosts them, as expo-share-intent does.
  private func openApp(at path: String) {
    guard let scheme = Bundle.main.object(forInfoDictionaryKey: "AppScheme") as? String,
      let url = URL(string: "\(scheme)://\(path)")
    else { return }
    let responders = sequence(first: self as UIResponder, next: \.next)
    responders.lazy.compactMap { $0 as? UIApplication }.first?.open(url)
  }
}
