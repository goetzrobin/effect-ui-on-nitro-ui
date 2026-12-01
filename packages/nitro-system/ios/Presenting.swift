//
//  Presenting.swift
//  NitroSystem
//
//  Helpers shared by the sheet, the document picker and the callbacks.
//  Everything here runs on the main thread.
//

internal import NitroModules
internal import NitroUIRenderer
internal import UIKit

enum Presenting {
  /// The view controller on top of the key window: the one a new sheet or picker is presented from.
  static func topViewController() -> UIViewController? {
    let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
    let windows = scenes.flatMap { $0.windows }
    guard let window = windows.first(where: { $0.isKeyWindow }) ?? windows.first else { return nil }
    var top = window.rootViewController
    while let presented = top?.presentedViewController, presented.isBeingDismissed == false {
      top = presented
    }
    return top
  }
}

/// Calls a JavaScript callback on the main thread, reporting an error instead of throwing.
func callOnMain(_ call: @escaping () throws -> Void) {
  let run = {
    do {
      try call()
    } catch {
      UIErrorHandler.report(error)
    }
  }
  if Thread.isMainThread {
    run()
  } else {
    DispatchQueue.main.async(execute: run)
  }
}
