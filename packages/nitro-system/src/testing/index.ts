/**
 * Fakes of the native objects, for tests in Node. Each keeps the native
 * rules that matter to a caller: callbacks never run inside the call that
 * set them up, one speech session at a time, and nothing comes after
 * `cancel()`.
 */
import type {
  CameraApi,
  DocumentKind,
  DocumentPickerApi,
  Permission,
  PickedDocument,
  SpeechOptions,
  SpeechRecognizerApi,
  SpeechResult,
} from '../types'

interface Session {
  readonly options: SpeechOptions
  readonly onResult: (result: SpeechResult) => void
  readonly onError: (message: string) => void
}

/** Speech to text. The test says what was heard: `hear` (partial), `finish` (final) or `fail`. */
export class FakeSpeechRecognizer implements SpeechRecognizerApi {
  isAvailable = true
  /** What `requestPermission()` answers. */
  permission: Permission = 'granted'
  starts = 0
  stops = 0
  cancels = 0
  private session: Session | undefined

  get isListening(): boolean {
    return this.session !== undefined
  }

  get options(): SpeechOptions | undefined {
    return this.session?.options
  }

  requestPermission(): Promise<Permission> {
    return Promise.resolve(this.permission)
  }

  start(options: SpeechOptions, onResult: (result: SpeechResult) => void, onError: (message: string) => void): void {
    if (!this.isAvailable) throw new Error('Speech recognition is not available.')
    if (this.permission !== 'granted') throw new Error('The app may not use the microphone.')
    // A new session replaces the old one, which hears nothing more.
    this.starts++
    this.session = { options, onResult, onError }
  }

  stop(): void {
    if (this.session !== undefined) this.stops++
  }

  /** Counts every call, so a test sees a cancel that would have hit a later session. */
  cancel(): void {
    this.cancels++
    this.session = undefined
  }

  /** A partial transcript. */
  hear(text: string): void {
    this.current().onResult({ text, isFinal: false })
  }

  /** The final transcript. It ends the session. */
  finish(text: string): void {
    const session = this.current()
    this.session = undefined
    session.onResult({ text, isFinal: true })
  }

  /** An error. It ends the session. */
  fail(message: string): void {
    const session = this.current()
    this.session = undefined
    session.onError(message)
  }

  private current(): Session {
    if (this.session === undefined) throw new Error('The fake recogniser is not listening.')
    return this.session
  }
}

/**
 * The document picker. `pick` waits until the test calls `choose(...)` or
 * `cancel()`. Files are bytes kept by URI.
 */
export class FakeDocumentPicker implements DocumentPickerApi {
  readonly files = new Map<string, Uint8Array>()
  /** The kinds each `pick` asked for. */
  readonly asked: Array<ReadonlyArray<DocumentKind>> = []
  private waiting: ((picked: PickedDocument[]) => void) | undefined

  get isOpen(): boolean {
    return this.waiting !== undefined
  }

  pick(kinds: DocumentKind[]): Promise<PickedDocument[]> {
    if (this.waiting !== undefined) return Promise.reject(new Error('A document picker is already open.'))
    this.asked.push([...kinds])
    return new Promise(resolve => {
      this.waiting = resolve
    })
  }

  /** The person picks a file with these bytes. */
  choose(name: string, type: string, bytes: Uint8Array): PickedDocument {
    const uri = `file:///tmp/picked/${encodeURIComponent(name)}`
    this.files.set(uri, bytes)
    const picked = { name, size: bytes.byteLength, type, uri }
    this.settle([picked])
    return picked
  }

  /** The person closes the picker. */
  cancel(): void {
    this.settle([])
  }

  readBase64(uri: string): Promise<string> {
    const bytes = this.files.get(uri)
    if (bytes === undefined) return Promise.reject(new Error(`No file at ${uri}`))
    return Promise.resolve(base64(bytes))
  }

  readBytes(uri: string): Promise<ArrayBuffer> {
    const bytes = this.files.get(uri)
    if (bytes === undefined) return Promise.reject(new Error(`No file at ${uri}`))
    return Promise.resolve(bytes.slice().buffer)
  }

  private settle(picked: PickedDocument[]): void {
    const waiting = this.waiting
    if (waiting === undefined) throw new Error('The fake picker is not open.')
    this.waiting = undefined
    waiting(picked)
  }
}

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'

/** Standard base64 with padding, written out: neither Hermes nor every tsconfig here has `btoa`. */
const base64 = (bytes: Uint8Array): string => {
  let out = ''
  for (let at = 0; at < bytes.length; at += 3) {
    const a = bytes[at]!
    const b = bytes[at + 1]
    const c = bytes[at + 2]
    out += ALPHABET[a >> 2]
    out += ALPHABET[((a & 3) << 4) | ((b ?? 0) >> 4)]
    out += b === undefined ? '=' : ALPHABET[((b & 15) << 2) | ((c ?? 0) >> 6)]
    out += c === undefined ? '=' : ALPHABET[c & 63]
  }
  return out
}

/** The camera's permission and availability. Photos come from the preview view (the fake phone's). */
export class FakeCamera implements CameraApi {
  isAvailable = false
  permission: Permission = 'undetermined'
  /** What the person answers when asked. */
  answer: Permission = 'granted'
  asks = 0

  requestPermission(): Promise<Permission> {
    if (this.permission === 'undetermined') {
      this.asks++
      this.permission = this.answer
    }
    return Promise.resolve(this.permission)
  }
}
