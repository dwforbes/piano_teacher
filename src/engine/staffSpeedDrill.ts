export type StaffClefMode = 'bass' | 'treble' | 'grand' | 'ledger_focus';
export type SingleClef = 'treble' | 'bass';

export interface StaffTargetNote {
  midi: number;
  clef: SingleClef;
  step: 'C' | 'D' | 'E' | 'F' | 'G' | 'A' | 'B';
  octave: number;
  label: string; // e.g. "G2", "C4"
  /** Diatonic steps above the bottom line of the clef (E4=0 for treble, G2=0 for bass; top line = 8) */
  staffPos: number;
  isLedger: boolean;
}

export interface StaffNoteReactionStat {
  midi: number;
  clef: SingleClef;
  label: string;
  emaMs: number;
  attempts: number;
  misses: number;
  lastSeenAt: number;
}

export type StaffReactionStore = Record<string, StaffNoteReactionStat>;

const STORAGE_KEY = 'clavierlab_staff_rt_v1';

const LETTERS: Array<'C' | 'D' | 'E' | 'F' | 'G' | 'A' | 'B'> = [
  'C',
  'D',
  'E',
  'F',
  'G',
  'A',
  'B',
];
const LETTER_SEMI: Record<string, number> = {
  C: 0,
  D: 2,
  E: 4,
  F: 5,
  G: 7,
  A: 9,
  B: 11,
};

// Diatonic index: C0 = 0, D0 = 1, ..., C4 = 28, E4 = 30, G2 = 18
function diatonicIndex(step: string, octave: number): number {
  return octave * 7 + LETTERS.indexOf(step as (typeof LETTERS)[number]);
}

const TREBLE_BOTTOM_DIATONIC = diatonicIndex('E', 4); // 30 (E4)
const BASS_BOTTOM_DIATONIC = diatonicIndex('G', 2); // 18 (G2)

function buildDiatonicRange(
  clef: SingleClef,
  minDiatonic: number,
  maxDiatonic: number,
): StaffTargetNote[] {
  const bottom = clef === 'treble' ? TREBLE_BOTTOM_DIATONIC : BASS_BOTTOM_DIATONIC;
  const out: StaffTargetNote[] = [];
  for (let d = minDiatonic; d <= maxDiatonic; d++) {
    const octave = Math.floor(d / 7);
    const step = LETTERS[((d % 7) + 7) % 7];
    const midi = (octave + 1) * 12 + LETTER_SEMI[step];
    const staffPos = d - bottom;
    const isLedger = staffPos <= -2 || staffPos >= 10;
    out.push({
      midi,
      clef,
      step,
      octave,
      label: `${step}${octave}`,
      staffPos,
      isLedger,
    });
  }
  return out;
}

/**
 * Curated natural note pools tailored to a 61-key Alesis QX61 (C2..C7):
 * - Bass: C2 (36) .. E4 (64)
 * - Treble: A3 (57) .. C6 (84)
 * - Ledger Focus: below/above both staves where sight-readers hesitate most
 */
export function getStaffNotePool(mode: StaffClefMode): StaffTargetNote[] {
  const bassAll = buildDiatonicRange('bass', diatonicIndex('C', 2), diatonicIndex('E', 4));
  const trebleAll = buildDiatonicRange('treble', diatonicIndex('A', 3), diatonicIndex('C', 6));

  if (mode === 'bass') return bassAll;
  if (mode === 'treble') return trebleAll;
  if (mode === 'ledger_focus') {
    const bassLedgers = bassAll.filter((n) => n.isLedger);
    const trebleLedgers = trebleAll.filter((n) => n.isLedger);
    return [...bassLedgers, ...trebleLedgers];
  }
  return [...bassAll, ...trebleAll];
}

export function staffStatKey(clef: SingleClef, midi: number): string {
  return `${clef}:${midi}`;
}

export function loadStaffReactionStats(): StaffReactionStore {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as StaffReactionStore;
      if (parsed && typeof parsed === 'object') return parsed;
    }
  } catch {
    // ignore storage errors
  }
  return {};
}

export function saveStaffReactionStats(store: StaffReactionStore): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(store));
  } catch {
    // ignore quota errors
  }
}

export function clearStaffReactionStats(): StaffReactionStore {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // ignore
  }
  return {};
}

/**
 * Updates exponential moving average reaction time and miss count for a target staff note.
 */
export function recordStaffReaction(
  store: StaffReactionStore,
  target: StaffTargetNote,
  reactionMs: number,
  correct: boolean,
  nowMs: number = Date.now(),
): StaffReactionStore {
  const key = staffStatKey(target.clef, target.midi);
  const clampedMs = Math.max(150, Math.min(8000, Math.round(reactionMs)));
  const prev = store[key];
  const next: StaffNoteReactionStat = prev
    ? {
        ...prev,
        attempts: prev.attempts + 1,
        misses: prev.misses + (correct ? 0 : 1),
        // Penalize misses gently in reaction time so spaced repetition drills them right back
        emaMs: Math.round(prev.emaMs * 0.65 + (correct ? clampedMs : Math.max(clampedMs, 2600)) * 0.35),
        lastSeenAt: nowMs,
      }
    : {
        midi: target.midi,
        clef: target.clef,
        label: target.label,
        emaMs: correct ? clampedMs : Math.max(clampedMs, 2600),
        attempts: 1,
        misses: correct ? 0 : 1,
        lastSeenAt: nowMs,
      };
  return { ...store, [key]: next };
}

/**
 * Spaced-repetition weighted sampler:
 * - Unseen notes get baseline weight 1.6
 * - Slow notes (> 1400ms EMA) or high-miss notes get 3x–5.5x higher selection weight
 * - Never repeats the exact same note back-to-back
 */
export function pickNextStaffTarget(
  mode: StaffClefMode,
  store: StaffReactionStore,
  prevKey?: string,
  rng: () => number = Math.random,
): StaffTargetNote {
  const pool = getStaffNotePool(mode);
  const candidates = pool.filter((n) => staffStatKey(n.clef, n.midi) !== prevKey);
  const active = candidates.length > 0 ? candidates : pool;

  const weights = active.map((n) => {
    const st = store[staffStatKey(n.clef, n.midi)];
    if (!st) return 1.6;
    const speedFactor = st.emaMs > 1400 ? Math.min(4.2, 1.5 + (st.emaMs - 1400) / 550) : 0.7;
    const missRate = st.attempts > 0 ? st.misses / st.attempts : 0;
    const missBoost = missRate * 3.0;
    return Math.max(0.4, speedFactor + missBoost);
  });

  const totalW = weights.reduce((a, b) => a + b, 0);
  let r = rng() * totalW;
  for (let i = 0; i < active.length; i++) {
    r -= weights[i];
    if (r <= 0) return active[i];
  }
  return active[active.length - 1];
}

/** Returns the slowest / most missed staff notes for the current clef mode so the player sees their bottlenecks */
export function getSlowestStaffNotes(
  mode: StaffClefMode,
  store: StaffReactionStore,
  limit = 5,
): StaffNoteReactionStat[] {
  const poolKeys = new Set(getStaffNotePool(mode).map((n) => staffStatKey(n.clef, n.midi)));
  return Object.entries(store)
    .filter(([k, v]) => poolKeys.has(k) && v.attempts >= 1)
    .map(([, v]) => v)
    .sort((a, b) => b.emaMs - a.emaMs || b.misses - a.misses)
    .slice(0, limit);
}

/** Compute exact ledger line `staffPos` coordinates needed for a note at `staffPos` (even steps <= -2 or >= 10) */
export function getLedgerLinePositions(staffPos: number): number[] {
  const lines: number[] = [];
  if (staffPos <= -2) {
    for (let p = -2; p >= staffPos; p -= 2) lines.push(p);
  } else if (staffPos >= 10) {
    for (let p = 10; p <= staffPos; p += 2) lines.push(p);
  }
  return lines;
}
