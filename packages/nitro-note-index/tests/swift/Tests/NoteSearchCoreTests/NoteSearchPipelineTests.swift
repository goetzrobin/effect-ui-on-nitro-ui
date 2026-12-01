import Foundation
import XCTest

@testable import NoteSearchCore

/// These use real time with short waits. The delivery queue is a private
/// serial queue that stands in for the main thread.
final class NoteSearchPipelineTests: XCTestCase {
  private let delivery = DispatchQueue(label: "test.delivery")
  private var received: [PipelineResult] = []
  private let lock = NSLock()

  private func makePipeline(debounceMs: Int = 30) -> NoteSearchPipeline {
    return NoteSearchPipeline(debounceMs: debounceMs, limit: 50, deliveryQueue: delivery) {
      [weak self] result in
      self?.lock.withLock { self?.received.append(result) }
    }
  }

  private func results() -> [PipelineResult] {
    delivery.sync {}
    return lock.withLock { received }
  }

  private func wait(_ ms: Int) {
    Thread.sleep(forTimeInterval: Double(ms) / 1000)
  }

  private func load(_ pipeline: NoteSearchPipeline, _ notes: [NoteInput]) throws {
    let generation = try pipeline.beginLoad()
    try pipeline.finishLoad(notes, generation: generation)
  }

  private let notes = [
    NoteInput(id: "a", title: "Apple pie", body: "", updatedAt: 2),
    NoteInput(id: "b", title: "Banana bread", body: "apple", updatedAt: 1),
  ]

  func testRapidQueriesDeliverOnlyTheLatest() throws {
    let pipeline = makePipeline()
    try load(pipeline, notes)
    for query in ["a", "ap", "app", "appl", "apple"] {
      try pipeline.setQuery(query)
      wait(5)
    }
    wait(300)
    XCTAssertEqual(results().map(\.query), ["apple"])
    XCTAssertEqual(results().first?.ids, ["a", "b"])
    XCTAssertEqual(results().first?.generation, 1)
  }

  func testNothingIsDeliveredBeforeTypingStops() throws {
    let pipeline = makePipeline(debounceMs: 200)
    try load(pipeline, notes)
    try pipeline.setQuery("apple")
    wait(50)
    XCTAssertTrue(results().isEmpty)
    wait(400)
    XCTAssertEqual(results().count, 1)
  }

  func testALoadSearchesTheLatestQueryAgainOnTheNewIndex() throws {
    let pipeline = makePipeline()
    try load(pipeline, notes)
    try pipeline.setQuery("kiwi")
    wait(300)
    try load(pipeline, [NoteInput(id: "k", title: "Kiwi", body: "", updatedAt: 0)])
    wait(300)
    XCTAssertEqual(results().map(\.ids), [[], ["k"]])
    XCTAssertEqual(results().map(\.generation), [1, 2])
  }

  func testAnOlderLoadFinishingLateIsNotUsed() throws {
    let pipeline = makePipeline()
    let first = try pipeline.beginLoad()
    let second = try pipeline.beginLoad()
    try pipeline.finishLoad([NoteInput(id: "new", title: "Kiwi", body: "", updatedAt: 0)], generation: second)
    try pipeline.finishLoad([NoteInput(id: "old", title: "Kiwi", body: "", updatedAt: 0)], generation: first)
    try pipeline.setQuery("kiwi")
    wait(300)
    XCTAssertEqual(results().map(\.ids), [["new"]])
  }

  func testNothingIsDeliveredAfterDisposeAndCallsThrow() throws {
    let pipeline = makePipeline()
    try load(pipeline, notes)
    try pipeline.setQuery("apple")
    delivery.sync { pipeline.dispose() }
    wait(300)
    XCTAssertTrue(results().isEmpty)
    XCTAssertThrowsError(try pipeline.setQuery("x"))
    XCTAssertThrowsError(try pipeline.beginLoad())
  }
}
