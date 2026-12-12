/**
 * Original editorial sample passages and prepared contextual definitions for
 * Scene 2 ("Look it up") and Scene 3 ("Keep it").
 */

export interface WordDefinition {
  key: string
  word: string
  partOfSpeech: string
  meaning: string
  inContext: string
}

export type PassageToken =
  | { type: 'text'; value: string }
  | { type: 'word'; value: string; key: string }

export const SCENE2_DEFINITIONS: Record<string, WordDefinition> = {
  cadence: {
    key: 'cadence',
    word: 'cadence',
    partOfSpeech: 'noun',
    meaning: 'The measured rhythm and inflection of a spoken or written phrase.',
    inContext:
      'Here it names the quiet tempo of prose that slows a reader down enough to notice.',
  },
  palimpsest: {
    key: 'palimpsest',
    word: 'palimpsest',
    partOfSpeech: 'noun',
    meaning: 'A page or manuscript bearing earlier writing beneath later marks.',
    inContext:
      'Describes how your highlights and notes layer over a book without altering the original file.',
  },
  solitude: {
    key: 'solitude',
    word: 'solitude',
    partOfSpeech: 'noun',
    meaning: 'Deliberate quiet and privacy, free from interruption or onlookers.',
    inContext:
      'Refers to reading locally on your own device, with no account or server watching.',
  },
  marginalia: {
    key: 'marginalia',
    word: 'marginalia',
    partOfSpeech: 'noun, plural',
    meaning: 'Notes, questions, and cross-references written beside a passage.',
    inContext:
      'The thoughts you anchor to a specific page or chapter so you can return to them later.',
  },
  lucid: {
    key: 'lucid',
    word: 'lucid',
    partOfSpeech: 'adjective',
    meaning: 'Expressed clearly; transparent to thought.',
    inContext:
      'What a difficult sentence becomes once an unfamiliar term is clarified in place.',
  },
}

export const SCENE2_TOKENS: PassageToken[] = [
  { type: 'text', value: 'Close reading begins with ' },
  { type: 'word', value: 'cadence', key: 'cadence' },
  { type: 'text', value: ': a slower attention that turns any page into a personal ' },
  { type: 'word', value: 'palimpsest', key: 'palimpsest' },
  { type: 'text', value: '. In the ' },
  { type: 'word', value: 'solitude', key: 'solitude' },
  { type: 'text', value: ' of your own browser, a single word opens into ' },
  { type: 'word', value: 'lucid', key: 'lucid' },
  { type: 'text', value: ' sense without breaking your place, while ' },
  { type: 'word', value: 'marginalia', key: 'marginalia' },
  { type: 'text', value: ' keep every insight anchored beside the line.' },
]

export function findPassageDefinition(rawWord: string): WordDefinition | null {
  const normalized = rawWord
    .trim()
    .toLowerCase()
    .replace(/^[^a-z]+|[^a-z]+$/g, '')
  if (!normalized) return null
  return SCENE2_DEFINITIONS[normalized] ?? null
}

export const SCENE3_PASSAGE = {
  before: 'We forget most of what we skim in haste, yet some lines stay with us: "',
  highlightedSentence:
    'There is only one good, knowledge, and one evil, ignorance.',
  after: '" Return weeks later and the margin still remembers why that line mattered.',
  noteLocation: 'Page 14',
  noteLabel: 'Linked note',
  noteBody: 'Socrates — worth keeping close; slow reading turns a line into knowledge.',
} as const
