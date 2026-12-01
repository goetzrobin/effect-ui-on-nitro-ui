/**
 * The NoteSearch layer over the native module. Kept apart from the rest so
 * that tests and the fake never load nitro-core.
 */
import type { Layer } from 'effect'
import { NoteIndex } from '../NoteIndex.nitro'
import type { NoteIndexOptions } from '../types'
import { NoteSearch } from './NoteSearch'

export const makeNoteSearchLive = (options?: NoteIndexOptions): Layer.Layer<NoteSearch> =>
  NoteSearch.layer(() => new NoteIndex(options))

export const NoteSearchLive: Layer.Layer<NoteSearch> = makeNoteSearchLive()
