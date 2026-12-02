//
//  FluidSpringCurve.swift
//  NitroFluid
//
//  The damped spring, written out. A copy of `springFrequency` and
//  `springProgress` in src/motion.ts, which the TypeScript tests check.
//  Keep the two the same.
//

import Foundation

struct FluidSpringCurve {
  /** Angular frequency, radians per second. */
  let omega: Double
  let zeta: Double

  /** A spring that settles in about `duration` seconds, as Nitro UI's Android animator reads it. */
  init(duration: Double, dampingRatio: Double) {
    omega = 4.6 / (max(dampingRatio, 0.05) * max(duration, 1e-3))
    zeta = max(dampingRatio, 0)
  }

  /** 0 at the start, 1 at the target. `velocity` is in target distances per second. */
  func progress(_ t: Double, velocity: Double) -> Double {
    if t <= 0 { return 0 }
    let e: Double
    if abs(zeta - 1) < 1e-6 {
      e = exp(-omega * t) * (-1 + (velocity - omega) * t)
    } else if zeta < 1 {
      let damped = omega * (1 - zeta * zeta).squareRoot()
      let b = (velocity - zeta * omega) / damped
      e = exp(-zeta * omega * t) * (-cos(damped * t) + b * sin(damped * t))
    } else {
      let root = (zeta * zeta - 1).squareRoot()
      let r1 = -omega * (zeta - root)
      let r2 = -omega * (zeta + root)
      let c1 = (velocity + r2) / (r1 - r2)
      let c2 = -1 - c1
      e = c1 * exp(r1 * t) + c2 * exp(r2 * t)
    }
    return 1 + e
  }
}
