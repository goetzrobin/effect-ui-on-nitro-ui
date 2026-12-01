/**
 * Native list: a feed of 2,000 posts in Nitro UI's own list
 * (UICollectionView on iOS).
 *
 * Each post has an avatar, a name line, 1 to 6 lines of text, sometimes a
 * grey image tile, and Reply, Repost and Like counts. So rows have
 * different heights. JavaScript knows each height from the post
 * (`postHeight`) and hands it to the list, and every part of the row has a
 * fixed height that adds up to it. The phone does not have to measure
 * text to size a cell.
 *
 * The phone keeps only the rows on screen. Each on-screen cell is a small
 * Effect UI tree. Scrolling reuses cells: the host gives the reused tree new
 * props and draws it before the phone's call returns. Like is a plain tap,
 * which does not hold up a scroll. It toggles the post in the Model, which
 * makes a new item for that post only, so only that row is drawn again.
 *
 * "Cell draws" counts row trees drawn by the phone's request. Scrolling
 * moves it; a Like adds one.
 */
import { Subscription, UiSchema } from '@effect/ui'
import { Effect, Schema, Stream } from 'effect'
import { seededRandom } from 'nitro-note-index/generate'

import * as Nitro from '../src/Nitro.ts'
import * as Look from './look.ts'

export const LIST_SIZE = 2000

const Post = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  handle: Schema.String,
  /** Muted avatar tone, from TONES. */
  tone: Schema.String,
  time: Schema.String,
  lines: Schema.Array(Schema.String),
  /** Height of the grey image tile, or 0 for none. */
  image: Schema.Number,
  replies: Schema.Number,
  reposts: Schema.Number,
  likes: Schema.Number,
  liked: Schema.Boolean,
})
export type Post = typeof Post.Type

// MAKING POSTS

/** Quiet tones for avatars: sand, sage, slate, clay, stone, mist. */
export const TONES = ['#e4dccf', '#d5dfd6', '#d3dbe4', '#e6d6cf', '#dedbd3', '#d8e1e3'] as const

const FIRST = `Ava Ben Cara Dev Eli Fay Gus Hana Ines Jalen Kofi Lena Milo Nia Omar Pia Quinn Remy Sade Theo Uma Vik Wren Yusuf Zoe`.split(' ')
const LAST = `Abara Brook Castell Dunmore Ekwueme Farrow Galvez Holt Ivers Juarez Kade Lindqvist Moreau Nakamura Okafor Pryce Rourke Sato Thorne Vale Whitlock`.split(' ')
const ROLES = ['', '', '', 'Coach ']

/** Short lines, so each fits one line on a phone. Made up; athletes and coaches. */
const SAID = `Easy 5k shakeout before practice.
Film session moved to 7 tonight.
Bring notes on their press break.
Legs heavy after yesterday's lift.
Slept nine hours. Felt it today.
New PR on the 400. Still hungry.
Bus leaves at 6:15. Do not be late.
Ice bath, stretch, early night.
Midterm Thursday, game Saturday.
Ankle feels better than last week.
Great energy in the weight room.
Hydrate today, it is going to be hot.
Two days to the away game.
Rest day. Reading on the bench.
Coach says trust the process.
Footwork drills until it is boring.
Talked to the trainer about my knee.
Team dinner after the walkthrough.
Watching tape of the second half.
Finished the season strong.
Recovery plan is working so far.
Proud of how the freshmen played.
Long travel day. Headphones on.
Practice at 6, class at 9, lab at 2.
Shoutout to the student section.
Three sets of eight, no excuses.
Tough loss. Back to work Monday.
Mobility before every session now.
Captain's meeting after warmups.
First start of my career tonight.`.split('\n')

const IMAGE_HEIGHTS = [120, 160, 200, 240]

const ago = (random: () => number): string => {
  const minutes = Math.floor(random() * 60 * 24 * 3)
  if (minutes < 60) return `${minutes + 1}m`
  if (minutes < 60 * 24) return `${Math.floor(minutes / 60)}h`
  return `${Math.floor(minutes / 60 / 24)}d`
}

const pick = <A>(random: () => number, from: ReadonlyArray<A>): A => from[Math.floor(random() * from.length)]!

/** Post `n`. The same `n` always gives the same post. */
export const makePost = (n: number): Post => {
  const random = seededRandom(n * 7919 + 17)
  const first = pick(random, FIRST)
  const last = pick(random, LAST)
  const count = 1 + Math.floor(random() * 6)
  const lines = Array.from({ length: count }, () => pick(random, SAID))
  const likes = Math.floor(random() ** 3 * 900)
  return {
    id: `p${n}`,
    name: `${pick(random, ROLES)}${first} ${last}`,
    handle: `@${first.toLowerCase()}${last.toLowerCase().slice(0, 4)}${n % 100}`,
    tone: pick(random, TONES),
    time: ago(random),
    lines,
    image: random() < 0.3 ? pick(random, IMAGE_HEIGHTS) : 0,
    replies: Math.floor(likes * random() * 0.2),
    reposts: Math.floor(likes * random() * 0.1),
    likes,
    liked: false,
  }
}

// SIZES

const PAD_Y = 12
const AVATAR = 40
const NAME_LINE = 20
const TEXT_LINE = 20
const ACTIONS = 28
const GAP = 4
const IMAGE_GAP = 8

/** The row's height, from the post alone. The row's parts have these heights. */
export const postHeight = (post: Post): number =>
  PAD_Y +
  NAME_LINE +
  GAP +
  post.lines.length * TEXT_LINE +
  (post.image > 0 ? IMAGE_GAP + post.image : 0) +
  GAP +
  ACTIONS +
  PAD_Y

// THE ROW

const RowMessage = UiSchema.TaggedEnum({ PressedLike: {} })
export const RowEvent = UiSchema.TaggedEnum({ Liked: { id: Schema.String } })

const initials = (name: string): string =>
  name
    .replace(/^Coach /, '')
    .split(' ')
    .map(word => word[0])
    .join('')

const count = (label: string, n: number) => `${label} ${n}`

export const Row = Nitro.component({
  name: 'FeedRow',
  props: Schema.Struct({ item: Post, index: Schema.Number }),
  model: Schema.Struct({}),
  message: RowMessage,
  events: RowEvent,
}).make({
  init: () => ({}),
  update: { PressedLike: $ => $.emit(RowEvent.Liked({ id: $.props.item.id })) },
  view: h => {
    const post = h.props.item
    return h.view
      .testId(`post-${post.id}`)
      .layout({ flexDirection: 'row', paddingHorizontal: 16, paddingTop: PAD_Y, paddingBottom: PAD_Y, gap: 12 })
      .style({ background: Look.PAPER })
      .children(
        h.view
          .layout({ width: AVATAR, height: AVATAR, alignItems: 'center', justifyContent: 'center' })
          .style({ background: post.tone, cornerRadius: AVATAR / 2 })
          .children(h.text.style({ fontSize: 14, fontWeight: 'semibold', color: Look.INK }).children(initials(post.name))),
        h.view.layout({ flex: 1, gap: GAP }).children(
          h.view.layout({ height: NAME_LINE, flexDirection: 'row', gap: 6 }).children(
            h.text
              .set({ numberOfLines: 1 })
              .style({ fontSize: 15, fontWeight: 'semibold', color: Look.INK, lineHeight: NAME_LINE })
              .children(post.name),
            h.text
              .layout({ flex: 1 })
              .set({ numberOfLines: 1 })
              .style({ fontSize: 15, color: Look.DIM, lineHeight: NAME_LINE })
              .children(`${post.handle} · ${post.time}`),
          ),
          h.text
            .testId(`post-${post.id}-text`)
            .layout({ height: post.lines.length * TEXT_LINE })
            .set({ numberOfLines: post.lines.length })
            .style({ fontSize: 15, color: Look.INK, lineHeight: TEXT_LINE })
            .children(post.lines.join('\n')),
          post.image > 0 &&
            h.view
              .layout({ height: post.image, marginTop: IMAGE_GAP - GAP })
              .style({ background: Look.LINE, cornerRadius: 12 }),
          h.view.layout({ height: ACTIONS, flexDirection: 'row', alignItems: 'center', gap: 24 }).children(
            h.text.style(Look.small).children(count('Reply', post.replies)),
            h.text.style(Look.small).children(count('Repost', post.reposts)),
            // A plain tap: no pressed look, so the host gives it a tap
            // recogniser, which lets the list scroll when the finger moves.
            h.pressable
              .testId(`post-${post.id}-like`)
              .layout({ height: ACTIONS, justifyContent: 'center', paddingHorizontal: 4 })
              .on('press', RowMessage.PressedLike())
              .children(
                h.text
                  .style({ fontSize: 13, fontWeight: post.liked ? 'semibold' : 'regular', color: post.liked ? Look.INK : Look.DIM })
                  .children(count(post.liked ? 'Liked' : 'Like', post.likes)),
              ),
          ),
        ),
      )
  },
})

// THE SCREEN

export const NativeListMessage = UiSchema.TaggedEnum({
  Liked: { id: Schema.String },
  PressedAdd: {},
  CountedDraws: { draws: Schema.Number },
})

const drawCounts = Subscription.make(
  'NativeList/draws',
  Stream.unwrap(
    Nitro.Host.use(host =>
      Effect.succeed(
        Stream.tick('500 millis').pipe(Stream.map(() => NativeListMessage.CountedDraws({ draws: host.stats.cellRenders }))),
      ),
    ),
  ),
)

const toggleLike = (post: Post): Post => ({ ...post, liked: !post.liked, likes: post.likes + (post.liked ? -1 : 1) })

export const NativeList = Nitro.component({
  name: 'NativeList',
  model: Schema.Struct({ items: Schema.Array(Post), draws: Schema.Number }),
  message: NativeListMessage,
}).make({
  init: () => ({ items: Array.from({ length: LIST_SIZE }, (_, n) => makePost(n)), draws: 0 }),
  update: {
    Liked: ($, { id }) => $.evolve({ items: items => items.map(post => (post.id === id ? toggleLike(post) : post)) }),
    PressedAdd: $ =>
      $.evolve({
        items: items => [...items, ...Array.from({ length: 100 }, (_, k) => makePost(items.length + k))],
      }),
    CountedDraws: ($, { draws }) => (draws === $.model.draws ? $.model : $.evolve({ draws })),
  },
  subscriptions: () => [drawCounts],
  view: (h, model) =>
    h.view.layout(Look.page).children(
      h.view.layout({ ...Look.pad, flexDirection: 'row', alignItems: 'center' }).children(
        h.text
          .testId('list-readout')
          .layout({ flex: 1 })
          .style(Look.small)
          .children(`${model.items.length} posts. Cell draws: ${model.draws}`),
        Look.button(h, 'list-add', 'Add 100', NativeListMessage.PressedAdd()),
      ),
      Look.rule(h),
      h.list
        .testId('list')
        .rows({ items: model.items, key: post => post.id, row: Row, height: postHeight, estimatedHeight: 140 })
        .on('rowEvent', event =>
          RowEvent.guards.Liked(event as never) ? NativeListMessage.Liked({ id: (event as { id: string }).id }) : undefined,
        ),
    ),
})
