//
//  NoteSearchEngine.swift
//  NitroNoteIndex
//
//  The search rule in Swift. It follows src/reference.ts line for line, and
//  fixtures/search-vectors.json checks that the two agree. This file uses
//  only Foundation, so its tests run without Nitro.
//

import Foundation

/// A note as the engine sees it, before indexing.
struct NoteInput: Sendable {
  let id: String
  let title: String
  let body: String
  let updatedAt: Double
}

/// Words are kept as UTF-16 code units, so sorting and prefix checks compare
/// the same units that JavaScript and Kotlin compare.
typealias Word = [UInt16]

struct IndexedNote: Sendable {
  let id: String
  let idUnits: Word
  let updatedAt: Double
  let titleWords: [Word]
  let bodyWords: [Word]
}

/// An index ready to search. `generation` says which `setNotes` call built it.
struct SearchIndex: Sendable {
  let notes: [IndexedNote]
  let generation: Int

  static let empty = SearchIndex(notes: [], generation: 0)
}

struct SearchOutcome: Equatable, Sendable {
  let ids: [String]
  let total: Int
}

enum NoteSearchEngine {
  /// The search asks whether to stop once every this many notes.
  static let checkEvery = 256

  /// Lowercase, fold the final sigma, and split into runs of letters, marks and digits.
  static func words(_ text: String) -> [Word] {
    var result: [Word] = []
    var current: Word = []
    for scalar in text.lowercased().unicodeScalars {
      // ς (final sigma) becomes σ, so "ΟΔΟΣ" and "οδος" give the same word.
      let folded = scalar.value == 0x03C2 ? Unicode.Scalar(UInt32(0x03C3))! : scalar
      if isWordScalar(folded) {
        current.append(contentsOf: folded.utf16)
      } else if !current.isEmpty {
        result.append(current)
        current = []
      }
    }
    if !current.isEmpty { result.append(current) }
    return result
  }

  /// Unicode general categories L, M and N, the same as /[\p{L}\p{M}\p{N}]/u in JavaScript.
  static func isWordScalar(_ scalar: Unicode.Scalar) -> Bool {
    switch scalar.properties.generalCategory {
    case .uppercaseLetter, .lowercaseLetter, .titlecaseLetter, .modifierLetter, .otherLetter,
      .nonspacingMark, .spacingMark, .enclosingMark,
      .decimalNumber, .letterNumber, .otherNumber:
      return true
    default:
      return false
    }
  }

  static func precedes(_ a: Word, _ b: Word) -> Bool {
    return a.lexicographicallyPrecedes(b)
  }

  static func sortedWords(_ text: String) -> [Word] {
    return Array(Set(words(text))).sorted(by: precedes)
  }

  /// Builds the index. Returns nil when `shouldStop` says yes, which it is asked every 256 notes.
  static func buildIndex(
    _ notes: [NoteInput], generation: Int, shouldStop: () -> Bool = { false }
  ) -> SearchIndex? {
    var indexed: [IndexedNote] = []
    indexed.reserveCapacity(notes.count)
    for (position, note) in notes.enumerated() {
      if position % checkEvery == 0 && shouldStop() { return nil }
      indexed.append(
        IndexedNote(
          id: note.id,
          idUnits: Array(note.id.utf16),
          updatedAt: note.updatedAt,
          titleWords: sortedWords(note.title),
          bodyWords: sortedWords(note.body)))
    }
    return SearchIndex(notes: indexed, generation: generation)
  }

  /// True when some word in `sorted` starts with `prefix`. Binary search for the first word not below it.
  static func hasWord(in sorted: [Word], startingWith prefix: Word) -> Bool {
    var low = 0
    var high = sorted.count
    while low < high {
      let middle = (low + high) / 2
      if precedes(sorted[middle], prefix) {
        low = middle + 1
      } else {
        high = middle
      }
    }
    return low < sorted.count && sorted[low].starts(with: prefix)
  }

  /// Runs the rule. Returns nil when `shouldStop` says yes. It is asked before note 0, 256, 512 and so on.
  static func search(
    _ index: SearchIndex, query: String, limit: Int, shouldStop: () -> Bool = { false }
  ) -> SearchOutcome? {
    let queryWords = words(query)
    if queryWords.isEmpty { return SearchOutcome(ids: [], total: 0) }
    let notes = index.notes
    var matches: [(position: Int, titleMatch: Bool)] = []
    for position in notes.indices {
      if position % checkEvery == 0 && shouldStop() { return nil }
      let note = notes[position]
      var titleMatch = false
      var all = true
      for queryWord in queryWords {
        if hasWord(in: note.titleWords, startingWith: queryWord) {
          titleMatch = true
        } else if !hasWord(in: note.bodyWords, startingWith: queryWord) {
          all = false
          break
        }
      }
      if all { matches.append((position, titleMatch)) }
    }
    matches.sort { a, b in
      if a.titleMatch != b.titleMatch { return a.titleMatch }
      let left = notes[a.position]
      let right = notes[b.position]
      if left.updatedAt != right.updatedAt { return left.updatedAt > right.updatedAt }
      if left.idUnits != right.idUnits { return precedes(left.idUnits, right.idUnits) }
      return a.position < b.position
    }
    let count = min(max(0, limit), matches.count)
    return SearchOutcome(ids: matches.prefix(count).map { notes[$0.position].id }, total: matches.count)
  }
}
