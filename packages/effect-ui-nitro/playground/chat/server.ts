/**
 * A chat server that runs in the app: the handlers for `ChatRpcs`, with
 * scripted markdown answers sent a word at a time.
 *
 * The timing is made to look like a model's: a pause before the first word
 * (the screen shows its thinking dots), then a word every 20 to 90 ms. The
 * delays are drawn from a fixed sequence, so two runs stream alike. The
 * delays use Effect's Clock, so a test can run them with TestClock or set
 * them to 0.
 *
 * A message with attachments, or with attachment lines (see
 * `attachmentLine` in `rpc.ts`), gets a reply that starts by naming the
 * files. Retry takes the last reply out and answers the same message
 * again with the next answer.
 *
 * A reply that is interrupted stops at once: no more words are made, and
 * what was sent so far is saved as the reply.
 */
import { Effect, Exit, Ref, Stream } from 'effect'

import { attachedNames, ChatError, type ChatAttachment, type ChatMessage, ChatRpcs } from './rpc.ts'

/** What the fake answers, in turn. Markdown, to show the renderer. */
export const ANSWERS: ReadonlyArray<string> = [
  [
    '## A recovery day',
    '',
    'After a **hard session**, the next day is for recovery. Keep it *easy*:',
    '',
    '1. Sleep eight hours or more',
    '2. Walk or cycle for 20 minutes',
    '   - keep your heart rate low',
    '   - no sprints',
    '3. Eat protein with each meal',
    '',
    '> Rest is part of training, not a break from it.',
    '',
    'If you track load, log it as `recovery` so the week adds up. More in [the guide](https://example.org/recovery).',
  ].join('\n'),
  [
    'Here is a simple way to plan the week before an away game:',
    '',
    '- **Monday**: review the last game',
    '- **Tuesday**: hard practice',
    '- **Wednesday**: travel, light session',
    '',
    'A packing list you can copy:',
    '',
    '```text',
    'kit, boots, shin pads',
    'water bottle',
    'charger',
    '```',
    '',
    'Pack the night before, so travel day is calm.',
  ].join('\n'),
  [
    'Good question. Nerves before a game are normal: they mean the game *matters* to you.',
    '',
    'Try this before warm up:',
    '',
    '1. Breathe in for four counts',
    '2. Hold for four',
    '3. Breathe out for six',
    '',
    'Repeat it three times. The longer breath out slows your heart rate.',
  ].join('\n'),
]

export interface FakeOptions {
  /** Wait before the first word, in ms. */
  readonly firstWordMs?: number | undefined
  /** Shortest and longest wait between words, in ms. */
  readonly wordMs?: readonly [number, number] | undefined
  /** Messages the history starts with. */
  readonly history?: ReadonlyArray<ChatMessage> | undefined
  /** Answers to use in turn, in place of `ANSWERS`. */
  readonly answers?: ReadonlyArray<string> | undefined
}

/** Counters a test can read: how far replies got. */
export interface FakeStats {
  /** Words sent, over all replies. */
  words: number
  /** Replies that ended because they were interrupted. */
  interrupted: number
  /** Replies that sent their last word. */
  finished: number
}

/** The text as words, each with the spaces and line breaks after it. Leading space stays with the first. */
export const wordsOf = (text: string): Array<string> => text.match(/^\s*\S+\s*|\S+\s*/g) ?? []

/** Waits between words: from a fixed sequence, so every run is alike. */
const waits = (range: readonly [number, number]) => {
  let seed = 11
  return () => {
    seed = (seed * 48271) % 2147483647
    return range[0] + (seed % (range[1] - range[0] + 1))
  }
}

/**
 * The handlers, and the stats object they count into. Each Layer build
 * starts its own history.
 */
export const fakeServer = (options: FakeOptions = {}) => {
  const stats: FakeStats = { words: 0, interrupted: 0, finished: 0 }
  const answers = options.answers ?? ANSWERS
  const firstWordMs = options.firstWordMs ?? 700
  const wait = waits(options.wordMs ?? [20, 90])
  const layer = ChatRpcs.toLayer(
    Effect.gen(function* () {
      const history = yield* Ref.make<ReadonlyArray<ChatMessage>>(options.history ?? [])
      /** Replies started and not yet streamed: their id and answer. */
      const pending = new Map<string, string>()
      let replies = 0
      /** Starts the next reply to a message: its id, and the answer waiting for `ChatReply`. */
      const startReply = (text: string, attachments: ReadonlyArray<ChatAttachment>) => {
        const replyId = `reply-${++replies}`
        // A message with files gets a first line that names them.
        const files = [...attachedNames(text), ...attachments.map(attachment => attachment.name)]
        const ack = files.length === 0 ? '' : `I have your file ${files.map(name => `**${name}**`).join(' and ')}.\n\n`
        pending.set(replyId, ack + answers[(replies - 1) % answers.length]!)
        return { replyId }
      }
      return {
        ChatHistory: () => Ref.get(history),
        ChatSend: ({ id, text, attachments }) =>
          Effect.gen(function* () {
            const files = attachments ?? []
            if (text.trim() === '' && files.length === 0) return yield* new ChatError({ reason: 'The message is empty.' })
            const message: ChatMessage = files.length === 0 ? { id, role: 'user', text } : { id, role: 'user', text, attachments: files }
            yield* Ref.update(history, messages => [...messages, message])
            return startReply(text, files)
          }),
        ChatRetry: ({ replyId }) =>
          Effect.gen(function* () {
            const messages = yield* Ref.get(history)
            const last = messages.at(-1)
            const asked = messages.at(-2)
            if (last?.id !== replyId || last.role !== 'assistant' || asked?.role !== 'user') {
              return yield* new ChatError({ reason: 'Only the latest reply can be tried again.' })
            }
            yield* Ref.set(history, messages.slice(0, -1))
            return startReply(asked.text, asked.attachments ?? [])
          }),
        ChatReply: ({ replyId }) => {
          const answer = pending.get(replyId)
          if (answer === undefined) return Stream.fail(new ChatError({ reason: `No reply ${replyId}.` }))
          pending.delete(replyId)
          let sent = ''
          const save = Ref.update(history, messages => [...messages, { id: replyId, role: 'assistant' as const, text: sent }])
          return Stream.fromIterable(wordsOf(answer)).pipe(
            Stream.mapEffect((word, index) =>
              Effect.as(Effect.sleep(index === 0 ? firstWordMs : wait()), word).pipe(
                Effect.tap(() =>
                  Effect.sync(() => {
                    sent += word
                    stats.words++
                  }),
                ),
              ),
            ),
            Stream.onExit(exit =>
              Effect.andThen(
                Effect.sync(() => {
                  if (Exit.isSuccess(exit)) stats.finished++
                  else if (Exit.hasInterrupts(exit)) stats.interrupted++
                }),
                save,
              ),
            ),
          )
        },
      }
    }),
  )
  return { layer, stats }
}
