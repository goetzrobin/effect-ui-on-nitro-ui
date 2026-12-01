import Foundation
import XCTest

@testable import NoteSearchCore

/// Reads fixtures/search-vectors.json, which the TypeScript reference wrote.
private struct Fixture: Decodable {
  struct FixtureNote: Decodable {
    let id: String
    let title: String
    let body: String
    let updatedAt: Double
  }
  struct Expected: Decodable {
    let ids: [String]
    let total: Int
  }
  struct Case: Decodable {
    let query: String
    let limit: Int
    let expected: Expected
  }
  let notes: [FixtureNote]
  let cases: [Case]

  static func load() throws -> Fixture {
    let url = URL(fileURLWithPath: #filePath)
      .deletingLastPathComponent()  // NoteSearchCoreTests
      .deletingLastPathComponent()  // Tests
      .deletingLastPathComponent()  // swift
      .deletingLastPathComponent()  // tests
      .deletingLastPathComponent()  // nitro-note-index
      .appendingPathComponent("fixtures/search-vectors.json")
    return try JSONDecoder().decode(Fixture.self, from: Data(contentsOf: url))
  }
}

final class NoteSearchEngineTests: XCTestCase {
  func testEveryFixtureCaseMatchesTheTypeScriptReference() throws {
    let fixture = try Fixture.load()
    XCTAssertGreaterThan(fixture.cases.count, 20)
    let inputs = fixture.notes.map {
      NoteInput(id: $0.id, title: $0.title, body: $0.body, updatedAt: $0.updatedAt)
    }
    let index = try XCTUnwrap(NoteSearchEngine.buildIndex(inputs, generation: 1))
    for testCase in fixture.cases {
      let outcome = try XCTUnwrap(
        NoteSearchEngine.search(index, query: testCase.query, limit: testCase.limit))
      XCTAssertEqual(outcome.ids, testCase.expected.ids, "query: \(testCase.query)")
      XCTAssertEqual(outcome.total, testCase.expected.total, "query: \(testCase.query)")
    }
  }

  func testWordsLowercaseFoldTheFinalSigmaAndKeepAccents() {
    let words = NoteSearchEngine.words("Don't ΟΔΟΣ cafe\u{301}").map { String(decoding: $0, as: UTF16.self) }
    XCTAssertEqual(words, ["don", "t", "οδοσ", "cafe\u{301}"])
  }

  func testTheSearchStopsWhenAsked() throws {
    let inputs = (0..<2000).map { NoteInput(id: "n\($0)", title: "Same", body: "", updatedAt: 0) }
    let index = try XCTUnwrap(NoteSearchEngine.buildIndex(inputs, generation: 1))
    var checks = 0
    let outcome = NoteSearchEngine.search(index, query: "same", limit: 50) {
      checks += 1
      return checks > 2
    }
    XCTAssertNil(outcome)
    XCTAssertEqual(checks, 3)
  }
}
