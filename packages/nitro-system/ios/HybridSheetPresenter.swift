//
//  HybridSheetPresenter.swift
//  NitroSystem
//
//  Presents a Nitro UI ViewController as a page sheet with detents. The
//  JavaScript host draws into the controller's view; this file only sets up
//  the presentation. Modelled on Nitro UI's own modal screens
//  (nitro-ui-navigation, HybridNavigationStack.present and
//  HybridNavigationScreen.applySheetOptions).
//

internal import NitroModules
internal import NitroUIRenderer
internal import UIKit

/// Tells JavaScript when the person swipes the sheet away. UIKit calls this only for that, not for `dismiss`.
final class SheetDismissDelegate: NSObject, UIAdaptivePresentationControllerDelegate {
  let onDismiss: () -> Void

  init(onDismiss: @escaping () -> Void) {
    self.onDismiss = onDismiss
  }

  func presentationControllerDidDismiss(_ presentationController: UIPresentationController) {
    onDismiss()
  }
}

final class HybridSheetPresenter: HybridSheetPresenterSpec {
  /// One delegate per open sheet. The presentation controller holds its delegate weakly.
  private var delegates: [ObjectIdentifier: SheetDismissDelegate] = [:]

  override init() throws {
    try super.init()
  }

  func present(controller: any HybridViewControllerSpec, options: SheetOptions, onDismiss: any Callback<(), Void>) throws {
    let sheet = controller.viewController
    guard sheet.presentingViewController == nil else {
      try update(controller: controller, options: options)
      return
    }
    guard let presenter = Presenting.topViewController() else {
      throw RuntimeError("There is no window to present a sheet from.")
    }
    sheet.modalPresentationStyle = .pageSheet
    sheet.isModalInPresentation = options.dismissible == false
    let key = ObjectIdentifier(sheet)
    let delegate = SheetDismissDelegate { [weak self] in
      self?.delegates.removeValue(forKey: key)
      callOnMain { try onDismiss.callSync() }
    }
    delegates[key] = delegate
    sheet.presentationController?.delegate = delegate
    if let presentation = sheet.sheetPresentationController {
      apply(options, to: presentation)
      presentation.selectedDetentIdentifier = initialDetent(options)
    }
    presenter.present(sheet, animated: true)
  }

  func update(controller: any HybridViewControllerSpec, options: SheetOptions) throws {
    let sheet = controller.viewController
    sheet.isModalInPresentation = options.dismissible == false
    guard let presentation = sheet.sheetPresentationController else { return }
    presentation.animateChanges { apply(options, to: presentation) }
  }

  func dismiss(controller: any HybridViewControllerSpec, animated: Bool) throws {
    let sheet = controller.viewController
    delegates.removeValue(forKey: ObjectIdentifier(sheet))
    guard sheet.presentingViewController != nil, sheet.isBeingDismissed == false else { return }
    sheet.dismiss(animated: animated)
  }

  private func apply(_ options: SheetOptions, to sheet: UISheetPresentationController) {
    var detents: [UISheetPresentationController.Detent] = []
    for (index, detent) in options.detents.enumerated() {
      switch detent.kind {
      case .medium:
        detents.append(.medium())
      case .large:
        detents.append(.large())
      case .height:
        let height = CGFloat(detent.height ?? 0)
        // A custom detent's resolver gets the largest height the sheet may have; never ask for more.
        detents.append(.custom(identifier: identifier(index)) { context in min(height, context.maximumDetentValue) })
      }
    }
    sheet.detents = detents.isEmpty ? [.large()] : detents
    sheet.prefersGrabberVisible = options.grabberVisible
    sheet.preferredCornerRadius = options.cornerRadius.map { CGFloat($0) }
    sheet.prefersScrollingExpandsWhenScrolledToEdge = true
  }

  private func initialDetent(_ options: SheetOptions) -> UISheetPresentationController.Detent.Identifier? {
    guard options.detents.isEmpty == false else { return nil }
    let index = min(max(Int(options.initialDetentIndex ?? 0), 0), options.detents.count - 1)
    switch options.detents[index].kind {
    case .medium:
      return .medium
    case .large:
      return .large
    case .height:
      return identifier(index)
    }
  }

  private func identifier(_ index: Int) -> UISheetPresentationController.Detent.Identifier {
    return UISheetPresentationController.Detent.Identifier("nitro-system.height.\(index)")
  }
}
