// swift-tools-version: 5.9

// Tests for the search engine and the Combine pipeline, without Nitro.
// The sources are links to ../../ios, so these test the code the app builds.
// Run on a Mac: cd tests/swift && swift test

import PackageDescription

let package = Package(
  name: "NoteSearchCore",
  platforms: [.macOS(.v13), .iOS(.v16)],
  targets: [
    .target(name: "NoteSearchCore", path: "Sources/NoteSearchCore"),
    .testTarget(
      name: "NoteSearchCoreTests",
      dependencies: ["NoteSearchCore"],
      path: "Tests/NoteSearchCoreTests"
    ),
  ]
)
