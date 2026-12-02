//
//  HybridContextMenu.swift
//  NitroSystem
//
//  A UIContextMenuInteraction on a Nitro UI view. A long press shows the
//  menu; the chosen action's id goes back to JavaScript on the main thread.
//

internal import NitroModules
internal import NitroUIRenderer
internal import UIKit

final class ContextMenuDelegate: NSObject, UIContextMenuInteractionDelegate {
  private let actions: [ContextMenuAction]
  private let onSelect: (String) -> Void

  init(actions: [ContextMenuAction], onSelect: @escaping (String) -> Void) {
    self.actions = actions
    self.onSelect = onSelect
  }

  func contextMenuInteraction(
    _ interaction: UIContextMenuInteraction,
    configurationForMenuAtLocation location: CGPoint
  ) -> UIContextMenuConfiguration? {
    guard actions.isEmpty == false else { return nil }
    return UIContextMenuConfiguration(identifier: nil, previewProvider: nil) { [actions, onSelect] _ in
      let children: [UIMenuElement] = actions.map { action in
        let image = action.systemImage.flatMap { UIImage(systemName: $0) }
        let id = action.id
        return UIAction(
          title: action.title,
          image: image,
          attributes: action.destructive ? .destructive : []
        ) { _ in onSelect(id) }
      }
      return UIMenu(title: "", children: children)
    }
  }
}

final class HybridContextMenu: HybridContextMenuSpec {
  override init() throws {
    try super.init()
  }

  func attach(view: any HybridViewSpec, actions: [ContextMenuAction], onSelect: any Callback<(String), Void>) throws -> ListenerSubscription {
    let target: UIView = view.view
    let delegate = ContextMenuDelegate(actions: actions) { id in
      callOnMain { try onSelect.callSync(id) }
    }
    let interaction = UIContextMenuInteraction(delegate: delegate)
    target.addInteraction(interaction)
    // A UILabel or a plain view may ignore touches; the menu needs them.
    target.isUserInteractionEnabled = true
    // The interaction holds its delegate weakly: the subscription keeps it alive until remove().
    var kept: ContextMenuDelegate? = delegate
    return ListenerSubscription(
      remove: .native { [weak target, weak interaction] in
        if let interaction { target?.removeInteraction(interaction) }
        kept = nil
        _ = kept
      })
  }
}
