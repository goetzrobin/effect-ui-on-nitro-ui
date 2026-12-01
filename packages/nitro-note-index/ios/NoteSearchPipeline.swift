//
//  NoteSearchPipeline.swift
//  NitroNoteIndex
//
//  The reactive part, with Combine and without Nitro, so it can be tested alone.
//
//    setQuery (main thread)
//      -> requests subject (sent on workQueue)
//      -> debounce on workQueue
//      -> map each request to a search on a global queue that can be cancelled
//      -> switchToLatest: a newer request cancels the older search
//      -> receive on the delivery queue (the main thread in the app)
//      -> deliver only if the request is still the latest and nothing was disposed
//
//  Every setQuery and setNotes takes a new token. A search stops at its next
//  check once its token is old, and an old token is never delivered.
//

import Combine
import Foundation

struct QueryRequest: Sendable {
  let token: Int
  let text: String
}

/// One result, before it becomes Nitro's SearchResults.
struct PipelineResult: Sendable {
  let token: Int
  let query: String
  let ids: [String]
  let total: Int
  let tookMs: Double
  let generation: Int
}

struct NoteIndexDisposedError: Error, CustomStringConvertible {
  var description: String { "NoteIndex is disposed." }
}

/// Set once, read from any thread.
private final class StopFlag: @unchecked Sendable {
  private let lock = NSLock()
  private var stopped = false
  func stop() { lock.withLock { stopped = true } }
  var isStopped: Bool { lock.withLock { stopped } }
}

final class NoteSearchPipeline: @unchecked Sendable {
  private let limit: Int
  private let deliveryQueue: DispatchQueue
  private let deliver: (PipelineResult) -> Void
  private let workQueue = DispatchQueue(label: "nitro-note-index.requests", qos: .userInitiated)
  private let searchQueue = DispatchQueue.global(qos: .userInitiated)
  private let requests = PassthroughSubject<QueryRequest, Never>()
  private var subscription: AnyCancellable?

  // Shared between threads. Read and written only under `lock`.
  private let lock = NSLock()
  private var token = 0
  private var latestQuery: String?
  private var index = SearchIndex.empty
  private var lastGeneration = 0
  private var disposed = false

  /// `deliver` runs on `deliveryQueue`, which is the main queue in the app.
  init(
    debounceMs: Int, limit: Int, deliveryQueue: DispatchQueue = .main,
    deliver: @escaping (PipelineResult) -> Void
  ) {
    self.limit = max(0, limit)
    self.deliveryQueue = deliveryQueue
    self.deliver = deliver
    subscription = requests
      .debounce(for: .milliseconds(max(0, debounceMs)), scheduler: workQueue)
      .map { [weak self] request -> AnyPublisher<PipelineResult?, Never> in
        guard let self else { return Just(nil).eraseToAnyPublisher() }
        return self.searchPublisher(request)
      }
      .switchToLatest()
      .compactMap { $0 }
      .receive(on: deliveryQueue)
      .sink { [weak self] result in self?.deliverIfLatest(result) }
  }

  deinit {
    dispose()
  }

  var isDisposed: Bool { lock.withLock { disposed } }

  /// Any thread. Throws after dispose.
  func setQuery(_ text: String) throws {
    let request: QueryRequest = try lock.withLock {
      if disposed { throw NoteIndexDisposedError() }
      token += 1
      latestQuery = text
      return QueryRequest(token: token, text: text)
    }
    send(request)
  }

  /// Starts a load: takes a generation and drops any search in flight. Throws after dispose.
  func beginLoad() throws -> Int {
    return try lock.withLock {
      if disposed { throw NoteIndexDisposedError() }
      token += 1
      lastGeneration += 1
      return lastGeneration
    }
  }

  /// Builds the index on the calling thread, which should be a background thread.
  /// Uses it only if no later load began. Throws after dispose, also while building.
  func finishLoad(_ notes: [NoteInput], generation: Int) throws {
    guard
      let built = NoteSearchEngine.buildIndex(
        notes, generation: generation, shouldStop: { [weak self] in self?.isDisposed ?? true })
    else { throw NoteIndexDisposedError() }
    let request: QueryRequest? = try lock.withLock {
      if disposed { throw NoteIndexDisposedError() }
      guard generation == lastGeneration else { return nil }
      index = built
      guard let latestQuery else { return nil }
      token += 1
      return QueryRequest(token: token, text: latestQuery)
    }
    if let request { send(request) }
  }

  /// Stops all work. Nothing is delivered after it returns, when called on the delivery queue.
  func dispose() {
    lock.withLock {
      disposed = true
      token += 1
    }
    subscription?.cancel()
    subscription = nil
  }

  private func send(_ request: QueryRequest) {
    // One serial queue for sending and debouncing, so the subject never sees two threads at once.
    workQueue.async { [requests] in requests.send(request) }
  }

  private func isLatest(_ token: Int) -> Bool {
    return lock.withLock { !disposed && token == self.token }
  }

  private func searchPublisher(_ request: QueryRequest) -> AnyPublisher<PipelineResult?, Never> {
    let flag = StopFlag()
    return Deferred {
      Future<PipelineResult?, Never> { [weak self] promise in
        guard let self else { return promise(.success(nil)) }
        self.searchQueue.async {
          promise(.success(self.run(request, flag: flag)))
        }
      }
    }
    // switchToLatest cancels the older inner publisher. The search sees the flag at its next check.
    .handleEvents(receiveCancel: { flag.stop() })
    .eraseToAnyPublisher()
  }

  private func run(_ request: QueryRequest, flag: StopFlag) -> PipelineResult? {
    let index = lock.withLock { self.index }
    let start = DispatchTime.now().uptimeNanoseconds
    guard
      let outcome = NoteSearchEngine.search(
        index, query: request.text, limit: limit,
        shouldStop: { [weak self] in flag.isStopped || !(self?.isLatest(request.token) ?? false) })
    else { return nil }
    let tookMs = Double(DispatchTime.now().uptimeNanoseconds - start) / 1_000_000
    return PipelineResult(
      token: request.token, query: request.text, ids: outcome.ids, total: outcome.total,
      tookMs: tookMs, generation: index.generation)
  }

  private func deliverIfLatest(_ result: PipelineResult) {
    // On the delivery queue. setQuery runs there too, so no newer query can slip in before `deliver`.
    guard isLatest(result.token) else { return }
    deliver(result)
  }
}
