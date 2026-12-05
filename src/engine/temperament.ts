export type TemperamentId =
  | 'equal'
  | 'werckmeister_iii'
  | 'kirnberger_iii'
  | 'vallotti'
  | 'bach_lehman'
  | 'meantone_quarter'
  | 'pythagorean';

export type ReferencePitchId = '440' | '415';

export interface TemperamentSpec {
  id: TemperamentId;
  label: string;
  shortLabel: string;
  era: string;
  description: string;
  /**
   * Exact cent offsets relative to 12-TET for pitch classes 0..11 (C, C#, D, ..., B),
   * anchored at A (pitch class 9) = 0 cents so A4 always matches the chosen concert pitch.
   */
  centsByPc: readonly [
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
  ];
}

const PURE_FIFTH = 1200 * Math.log2(3 / 2); // 701.955000865... cents
const PYTH_COMMA = 12 * PURE_FIFTH - 8400; // 23.460010385... cents
const SYNTONIC_COMMA = 1200 * Math.log2(81 / 80); // 21.506289597... cents
const SCHISMA = PYTH_COMMA - SYNTONIC_COMMA; // 1.953720788... cents

/**
 * Fifth chain starting at C going clockwise around the circle of fifths:
 * 0: C->G, 1: G->D, 2: D->A, 3: A->E, 4: E->B, 5: B->F#,
 * 6: F#->C#, 7: C#->G#, 8: G#->Eb, 9: Eb->Bb, 10: Bb->F, 11: F->C
 */
const FIFTH_CHAIN_PCS = [0, 7, 2, 9, 4, 11, 6, 1, 8, 3, 10, 5] as const;

/**
 * Builds the 12-element cent-offset table (C=0 .. B=11) from 11 fifth sizes (C->G through Bb->F),
 * then anchors A (pc 9) at 0 cents so switching temperaments preserves A4 concert pitch.
 */
function buildFromFifths(fifthSizes: readonly number[]): TemperamentSpec['centsByPc'] {
  const rawCents = new Array<number>(12).fill(0);
  let acc = 0;
  for (let step = 0; step < 11; step++) {
    acc += fifthSizes[step];
    const targetPc = FIFTH_CHAIN_PCS[step + 1];
    const eqCents = targetPc * 100;
    // Wrap acc modulo 1200 to nearest representative of eqCents
    let diff = ((acc - eqCents) % 1200 + 1200) % 1200;
    if (diff > 600) diff -= 1200;
    rawCents[targetPc] = diff;
  }
  // Anchor A (pc 9) = 0 cents
  const aOffset = rawCents[9];
  const anchored = rawCents.map((c) => Number((c - aOffset).toFixed(4)));
  return anchored as unknown as TemperamentSpec['centsByPc'];
}

function f(narrowByCents: number): number {
  return PURE_FIFTH - narrowByCents;
}

const Q_PYTH = PYTH_COMMA / 4;
const SIXTH_PYTH = PYTH_COMMA / 6;
const TWELFTH_PYTH = PYTH_COMMA / 12;
const Q_SYNT = SYNTONIC_COMMA / 4;

export const TEMPERAMENT_OPTIONS: readonly TemperamentSpec[] = [
  {
    id: 'equal',
    label: 'Equal Temperament (12-TET)',
    shortLabel: '12-TET',
    era: 'Modern',
    description: 'Uniform 100-cent semitones across all 12 keys.',
    centsByPc: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  },
  {
    id: 'werckmeister_iii',
    label: 'Werckmeister III (1691)',
    shortLabel: 'Werck. III',
    era: 'Baroque',
    description:
      'Classic German Baroque well temperament (4 fifths C–G–D–A and B–F♯ narrowed by ¼ Pythagorean comma); warm pure home keys with expressive remote-key color.',
    centsByPc: buildFromFifths([
      f(Q_PYTH), // C->G
      f(Q_PYTH), // G->D
      f(Q_PYTH), // D->A
      f(0), // A->E
      f(0), // E->B
      f(Q_PYTH), // B->F#
      f(0), // F#->C#
      f(0), // C#->G#
      f(0), // G#->Eb
      f(0), // Eb->Bb
      f(0), // Bb->F
    ]),
  },
  {
    id: 'kirnberger_iii',
    label: 'Kirnberger III (1779)',
    shortLabel: 'Kirnb. III',
    era: 'Bach Circle',
    description:
      'Devised by Bach’s student J.P. Kirnberger: pure 5:4 C–E major third (C–G–D–A–E narrowed by ¼ syntonic comma) with a schisma-tempered F♯–C♯ fifth.',
    centsByPc: buildFromFifths([
      f(Q_SYNT), // C->G
      f(Q_SYNT), // G->D
      f(Q_SYNT), // D->A
      f(Q_SYNT), // A->E
      f(0), // E->B
      f(0), // B->F#
      f(SCHISMA), // F#->C#
      f(0), // C#->G#
      f(0), // G#->Eb
      f(0), // Eb->Bb
      f(0), // Bb->F
    ]),
  },
  {
    id: 'vallotti',
    label: 'Vallotti (1754)',
    shortLabel: 'Vallotti',
    era: 'Baroque',
    description:
      'Smooth Italian Baroque well temperament (F–C–G–D–A–E–B narrowed by ⅙ Pythagorean comma, 6 pure fifths on the chromatic side); prized on harpsichord.',
    centsByPc: buildFromFifths([
      f(SIXTH_PYTH), // C->G
      f(SIXTH_PYTH), // G->D
      f(SIXTH_PYTH), // D->A
      f(SIXTH_PYTH), // A->E
      f(SIXTH_PYTH), // E->B
      f(0), // B->F#
      f(0), // F#->C#
      f(0), // C#->G#
      f(0), // G#->Eb
      f(0), // Eb->Bb
      f(0), // Bb->F (closing F->C carries the 6th -1/6 comma)
    ]),
  },
  {
    id: 'bach_lehman',
    label: 'Bach / Lehman (1722)',
    shortLabel: 'Bach 1722',
    era: 'WTC',
    description:
      'Bradley Lehman’s reconstruction of J.S. Bach’s Well-Tempered Clavier title-page diagram (five ⅙-comma fifths C–E, three pure, three 1/12-comma).',
    centsByPc: buildFromFifths([
      f(SIXTH_PYTH), // C->G (-1/6)
      f(SIXTH_PYTH), // G->D (-1/6)
      f(SIXTH_PYTH), // D->A (-1/6)
      f(SIXTH_PYTH), // A->E (-1/6)
      f(0), // E->B (pure)
      f(0), // B->F# (pure)
      f(0), // F#->C# (pure)
      f(TWELFTH_PYTH), // C#->G# (-1/12)
      f(TWELFTH_PYTH), // G#->Eb (-1/12)
      f(TWELFTH_PYTH), // Eb->Bb (-1/12)
      f(-TWELFTH_PYTH), // Bb->F (+1/12; closing F->C = -1/6)
    ]),
  },
  {
    id: 'meantone_quarter',
    label: '¼-Comma Meantone',
    shortLabel: 'Meantone',
    era: 'Renaissance',
    description:
      'Beatless pure 5:4 major thirds across central keys (C, G, D, F, B♭, A) with a dramatic wolf fifth at G♯–E♭; luminous on Renaissance organ & Italian harpsichord.',
    centsByPc: buildFromFifths([
      f(Q_SYNT), // C->G
      f(Q_SYNT), // G->D
      f(Q_SYNT), // D->A
      f(Q_SYNT), // A->E
      f(Q_SYNT), // E->B
      f(Q_SYNT), // B->F#
      f(Q_SYNT), // F#->C#
      f(Q_SYNT), // C#->G#
      PURE_FIFTH + 11 * Q_SYNT - PYTH_COMMA, // G#->Eb (wolf fifth ~737.6c)
      f(Q_SYNT), // Eb->Bb
      f(Q_SYNT), // Bb->F (closing F->C = -1/4 syntonic)
    ]),
  },
  {
    id: 'pythagorean',
    label: 'Pythagorean',
    shortLabel: 'Pythag.',
    era: 'Early',
    description:
      'Pure 3:2 fifths across 11 keys (E♭ through G♯) with bright, high leading tones; authentic for medieval & early Renaissance polyphony.',
    centsByPc: buildFromFifths([
      f(0), // C->G
      f(0), // G->D
      f(0), // D->A
      f(0), // A->E
      f(0), // E->B
      f(0), // B->F#
      f(0), // F#->C#
      f(0), // C#->G#
      PURE_FIFTH - PYTH_COMMA, // G#->Eb (Pythagorean wolf ~678.5c)
      f(0), // Eb->Bb
      f(0), // Bb->F (closing F->C = pure)
    ]),
  },
];

export const TEMPERAMENT_MAP: Record<TemperamentId, TemperamentSpec> = Object.fromEntries(
  TEMPERAMENT_OPTIONS.map((t) => [t.id, t]),
) as Record<TemperamentId, TemperamentSpec>;

export const BAROQUE_415_CENTS = 1200 * Math.log2(415 / 440); // -101.2485... cents

export function getReferencePitchCents(ref: ReferencePitchId): number {
  return ref === '415' ? BAROQUE_415_CENTS : 0;
}

/**
 * Total detune offset in cents (relative to 12-TET A=440 Hz) for a given MIDI note,
 * combining the active historical temperament and reference concert pitch (A=440 or A=415).
 */
export function getMidiDetuneCents(
  midi: number,
  temperament: TemperamentId,
  referencePitch: ReferencePitchId,
): number {
  const pc = ((midi % 12) + 12) % 12;
  const spec = TEMPERAMENT_MAP[temperament] ?? TEMPERAMENT_MAP.equal;
  return spec.centsByPc[pc] + getReferencePitchCents(referencePitch);
}
