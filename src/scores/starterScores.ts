import {
  MeasureVoiceSpec,
  SimpleNote,
  buildHolidayGrandStaffXml,
  buildFullJesuJoyXml,
  buildFullSilentNightXml,
} from './holidayScores';

export type ScoreTier =
  | 'Tier 1 · Foundations'
  | 'Tier 2 · Patterns & Voicing'
  | 'Tier 3 · Counterpoint Bridge'
  | 'Tier 4 · Ricercar a 6'
  | 'Holiday & Winter Classics';

export interface StarterScore {
  id: string;
  tier: ScoreTier;
  label: string;
  subtitle: string;
  /** Precomputed mathematical difficulty score (1–100) for library browsing */
  difficultyScore: number;
  xml?: string;
  url?: string;
}

export async function loadStarterScoreXml(entry: StarterScore): Promise<string> {
  if (entry.xml) return entry.xml;
  if (entry.url) {
    // Resolve against the page, not the site root, so the build also works when hosted in a subdirectory.
    const href = typeof document !== 'undefined' ? new URL(entry.url.replace(/^\//, ''), document.baseURI).href : entry.url;
    const res = await fetch(href);
    if (!res.ok) {
      throw new Error(`Failed to fetch score (${res.status}): ${entry.url}`);
    }
    return res.text();
  }
  throw new Error(`Starter score "${entry.id}" has neither xml nor url.`);
}

/**
 * TIER 1A: Ludwig van Beethoven — Ode to Joy (Symphony No. 9, Complete 16 mm., C major, 4/4)
 */
function buildOdeToJoyXml(): string {
  const e = (pitch: string, fingering?: string): SimpleNote => ({ pitch, dur: 1, type: 'eighth', fingering });
  const q = (pitch: string, fingering?: string): SimpleNote => ({ pitch, dur: 2, type: 'quarter', fingering });
  const qd = (pitch: string, fingering?: string): SimpleNote => ({ pitch, dur: 3, type: 'quarter', dot: true, fingering });
  const h = (pitch: string, fingering?: string): SimpleNote => ({ pitch, dur: 4, type: 'half', fingering });

  const measures: MeasureVoiceSpec[][] = [
    [{ voice: 1, staff: 1, notes: [q('E4', '3'), q('E4', '3'), q('F4', '4'), q('G4', '5')] }, { voice: 2, staff: 2, notes: [h('C3', '5'), h('G3', '1')] }],
    [{ voice: 1, staff: 1, notes: [q('G4', '5'), q('F4', '4'), q('E4', '3'), q('D4', '2')] }, { voice: 2, staff: 2, notes: [h('G2', '5'), h('G3', '1')] }],
    [{ voice: 1, staff: 1, notes: [q('C4', '1'), q('C4', '1'), q('D4', '2'), q('E4', '3')] }, { voice: 2, staff: 2, notes: [h('C3', '5'), h('E3', '3')] }],
    [{ voice: 1, staff: 1, notes: [qd('E4', '3'), e('D4', '2'), h('D4', '2')] }, { voice: 2, staff: 2, notes: [h('G2', '5'), h('G2', '5')] }],
    [{ voice: 1, staff: 1, notes: [q('E4', '3'), q('E4', '3'), q('F4', '4'), q('G4', '5')] }, { voice: 2, staff: 2, notes: [h('C3', '5'), h('G3', '1')] }],
    [{ voice: 1, staff: 1, notes: [q('G4', '5'), q('F4', '4'), q('E4', '3'), q('D4', '2')] }, { voice: 2, staff: 2, notes: [h('G2', '5'), h('G3', '1')] }],
    [{ voice: 1, staff: 1, notes: [q('C4', '1'), q('C4', '1'), q('D4', '2'), q('E4', '3')] }, { voice: 2, staff: 2, notes: [h('C3', '5'), h('F3', '2')] }],
    [{ voice: 1, staff: 1, notes: [qd('D4', '2'), e('C4', '1'), h('C4', '1')] }, { voice: 2, staff: 2, notes: [h('G2', '5'), h('C3', '3')] }],
    [{ voice: 1, staff: 1, notes: [q('D4', '2'), q('D4', '2'), q('E4', '3'), q('C4', '1')] }, { voice: 2, staff: 2, notes: [h('G2', '5'), h('C3', '2')] }],
    [{ voice: 1, staff: 1, notes: [q('D4', '2'), e('E4', '3'), e('F4', '4'), q('E4', '3'), q('C4', '1')] }, { voice: 2, staff: 2, notes: [h('G2', '5'), h('C3', '2')] }],
    [{ voice: 1, staff: 1, notes: [q('D4', '2'), e('E4', '3'), e('F4', '4'), q('E4', '3'), q('D4', '2')] }, { voice: 2, staff: 2, notes: [h('G2', '5'), h('B2', '3')] }],
    [{ voice: 1, staff: 1, notes: [q('C4', '2'), q('D4', '3'), h('G3', '1')] }, { voice: 2, staff: 2, notes: [q('C3', '2'), q('F2', '5'), h('G2', '4')] }],
    [{ voice: 1, staff: 1, notes: [q('E4', '3'), q('E4', '3'), q('F4', '4'), q('G4', '5')] }, { voice: 2, staff: 2, notes: [h('C3', '5'), h('G3', '1')] }],
    [{ voice: 1, staff: 1, notes: [q('G4', '5'), q('F4', '4'), q('E4', '3'), q('D4', '2')] }, { voice: 2, staff: 2, notes: [h('G2', '5'), h('G3', '1')] }],
    [{ voice: 1, staff: 1, notes: [q('C4', '1'), q('C4', '1'), q('D4', '2'), q('E4', '3')] }, { voice: 2, staff: 2, notes: [h('C3', '5'), h('F3', '2')] }],
    [{ voice: 1, staff: 1, notes: [qd('D4', '2'), e('C4', '1'), h('C4', '1')] }, { voice: 2, staff: 2, notes: [h('G2', '5'), h('C3', '3')] }],
  ];

  return buildHolidayGrandStaffXml({
    title: 'Ode to Joy (Symphony No. 9)',
    composer: 'Ludwig van Beethoven',
    fifths: 0,
    beats: 4,
    beatType: 4,
    divisions: 2,
    tempoBpm: 100,
    measures,
  });
}

/**
 * TIER 4A: Bach — Ricercar a 6 (BWV 1079): Royal Theme & 2-Voice Entry Study (C minor, 16 mm.)
 */
function buildRicercarStudyXml(): string {
  const q = (pitch: string | undefined, fingering?: string): SimpleNote => ({ pitch, dur: 2, type: 'quarter', fingering });
  const h = (pitch: string | undefined, fingering?: string): SimpleNote => ({ pitch, dur: 4, type: 'half', fingering });
  const w = (pitch: string | undefined): SimpleNote => ({ pitch, dur: 8, type: 'whole' });

  const measures: MeasureVoiceSpec[][] = [
    [{ voice: 1, staff: 1, notes: [h('C4', '1'), h('Eb4', '2')] }, { voice: 2, staff: 2, notes: [w(undefined)] }],
    [{ voice: 1, staff: 1, notes: [h('G4', '4'), h('Ab4', '5')] }, { voice: 2, staff: 2, notes: [w(undefined)] }],
    [{ voice: 1, staff: 1, notes: [h('B3', '1'), q(undefined), q('G4', '5')] }, { voice: 2, staff: 2, notes: [w(undefined)] }],
    [{ voice: 1, staff: 1, notes: [h('F#4', '4'), h('F4', '3')] }, { voice: 2, staff: 2, notes: [w(undefined)] }],
    [{ voice: 1, staff: 1, notes: [h('E4', '3'), h('Eb4', '2')] }, { voice: 2, staff: 2, notes: [w(undefined)] }],
    [{ voice: 1, staff: 1, notes: [h('D4', '2'), h('Db4', '2')] }, { voice: 2, staff: 2, notes: [w(undefined)] }],
    [{ voice: 1, staff: 1, notes: [q('C4', '2'), q('B3', '1'), q('G3', '1'), q('C4', '2')] }, { voice: 2, staff: 2, notes: [w(undefined)] }],
    [{ voice: 1, staff: 1, notes: [q('F4', '5'), q('Eb4', '4'), q('D4', '3'), q('C4', '2')] }, { voice: 2, staff: 2, notes: [w(undefined)] }],
    [{ voice: 1, staff: 1, notes: [h('G4', '1'), h('Bb4', '2')] }, { voice: 2, staff: 2, notes: [q('C3', '5'), q('D3', '4'), q('Eb3', '3'), q('G3', '1')] }],
    [{ voice: 1, staff: 1, notes: [h('D5', '4'), h('Eb5', '5')] }, { voice: 2, staff: 2, notes: [q('F#3', '2'), q('G3', '1'), q('C3', '5'), q('Bb2', '5')] }],
    [{ voice: 1, staff: 1, notes: [h('F#4', '1'), q(undefined), q('D5', '5')] }, { voice: 2, staff: 2, notes: [h('A2', '4'), q('D3', '2'), q('C3', '3')] }],
    [{ voice: 1, staff: 1, notes: [h('C#5', '4'), h('C5', '3')] }, { voice: 2, staff: 2, notes: [h('Bb2', '4'), h('A2', '5')] }],
    [{ voice: 1, staff: 1, notes: [h('B4', '3'), h('Bb4', '2')] }, { voice: 2, staff: 2, notes: [h('G2', '5'), h('G3', '1')] }],
    [{ voice: 1, staff: 1, notes: [h('A4', '2'), h('Ab4', '2')] }, { voice: 2, staff: 2, notes: [h('F#3', '2'), h('F3', '3')] }],
    [{ voice: 1, staff: 1, notes: [q('G4', '2'), q('F#4', '1'), q('D4', '1'), q('G4', '2')] }, { voice: 2, staff: 2, notes: [q('E3', '3'), q('D3', '4'), q('C3', '5'), q('Bb2', '4')] }],
    [{ voice: 1, staff: 1, notes: [q('C5', '5'), q('Bb4', '4'), q('A4', '3'), q('G4', '2')] }, { voice: 2, staff: 2, notes: [q('A2', '5'), q('G2', '5'), q('D3', '2'), q('G2', '5')] }],
  ];

  return buildHolidayGrandStaffXml({
    title: 'Ricercar a 6 (BWV 1079) — Royal Theme & 2-Voice Study',
    composer: 'Johann Sebastian Bach',
    fifths: -3,
    beats: 4,
    beatType: 4,
    divisions: 2,
    tempoBpm: 72,
    measures,
  });
}

/**
 * HOLIDAY 4: O Come, All Ye Faithful (Adeste Fideles) — Complete 4-Voice Chorale (18 mm., G major, 4/4)
 */
function buildAdesteFidelesXml(): string {
  const e = (pitch: string | undefined): SimpleNote => ({ pitch, dur: 1, type: 'eighth' });
  const q = (pitch: string | undefined): SimpleNote => ({ pitch, dur: 2, type: 'quarter' });
  const qd = (pitch: string | undefined): SimpleNote => ({ pitch, dur: 3, type: 'quarter', dot: true });
  const h = (pitch: string | undefined): SimpleNote => ({ pitch, dur: 4, type: 'half' });
  const hd = (pitch: string | undefined): SimpleNote => ({ pitch, dur: 6, type: 'half', dot: true });
  const w = (pitch: string | undefined): SimpleNote => ({ pitch, dur: 8, type: 'whole' });

  const bar4 = (
    v1: SimpleNote[],
    v2: SimpleNote[],
    v3: SimpleNote[],
    v4: SimpleNote[],
  ): MeasureVoiceSpec[] => [
    { voice: 1, staff: 1, notes: v1 },
    { voice: 2, staff: 1, notes: v2 },
    { voice: 3, staff: 2, notes: v3 },
    { voice: 4, staff: 2, notes: v4 },
  ];

  const measures: MeasureVoiceSpec[][] = [
    bar4([hd(undefined), q('G4')], [hd(undefined), q('D4')], [hd(undefined), q('B3')], [hd(undefined), q('G2')]),
    bar4([h('G4'), q('D4'), q('G4')], [h('D4'), q('D4'), q('D4')], [h('B3'), q('B3'), q('B3')], [h('G2'), q('B2'), q('G2')]),
    bar4([h('A4'), h('D4')], [h('D4'), h('D4')], [h('F#3'), h('A3')], [h('D3'), h('D3')]),
    bar4([q('B4'), q('A4'), q('B4'), q('C5')], [q('D4'), q('D4'), q('D4'), q('E4')], [q('G3'), q('F#3'), q('G3'), q('G3')], [q('G2'), q('D3'), q('G3'), q('E3')]),
    bar4([h('B4'), q('A4'), q('G4')], [h('D4'), q('D4'), q('D4')], [h('G3'), q('F#3'), q('G3')], [h('D3'), q('D3'), q('B2')]),
    bar4([h('G4'), q('F#4'), q('E4')], [h('E4'), q('D4'), q('C#4')], [h('B3'), q('A3'), q('A3')], [h('E3'), q('D3'), q('A2')]),
    bar4([q('F#4'), q('G4'), q('A4'), q('B4')], [q('D4'), q('D4'), q('D4'), q('D4')], [q('A3'), q('G3'), q('F#3'), q('G3')], [q('D3'), q('B2'), q('D3'), q('G2')]),
    bar4([h('F#4'), qd('E4'), e('D4')], [h('D4'), h('C#4')], [h('A3'), q('A3'), q('G3')], [h('A2'), h('A2')]),
    bar4([hd('D4'), q(undefined)], [hd('D4'), q(undefined)], [hd('F#3'), q(undefined)], [hd('D3'), q(undefined)]),
    bar4([h('D5'), q('C5'), q('B4')], [h('D4'), q('E4'), q('D4')], [h('B3'), q('A3'), q('G3')], [h('G3'), q('C3'), q('G3')]),
    bar4([h('C5'), h('B4')], [h('E4'), h('D4')], [h('G3'), h('G3')], [h('C3'), h('G2')]),
    bar4([q('A4'), q('B4'), q('G4'), q('A4')], [q('D4'), q('D4'), q('E4'), q('D4')], [q('F#3'), q('G3'), q('B3'), q('A3')], [q('D3'), q('G2'), q('E3'), q('C3')]),
    bar4([qd('F#4'), e('E4'), q('D4'), q('G4')], [h('D4'), q('D4'), q('D4')], [h('A3'), q('F#3'), q('B3')], [h('D3'), q('D3'), q('G2')]),
    bar4([q('G4'), q('F#4'), q('G4'), q('A4')], [q('D4'), q('D4'), q('D4'), q('D4')], [q('B3'), q('A3'), q('B3'), q('C4')], [q('G2'), q('D3'), q('G2'), q('F#2')]),
    bar4([h('G4'), q('D4'), q('B4')], [h('D4'), q('D4'), q('D4')], [h('B3'), q('B3'), q('G3')], [h('G2'), q('B2'), q('G2')]),
    bar4([q('B4'), q('A4'), q('B4'), q('C5')], [q('D4'), q('D4'), q('D4'), q('E4')], [q('G3'), q('F#3'), q('G3'), q('G3')], [q('G2'), q('D3'), q('G2'), q('C3')]),
    bar4([h('B4'), qd('A4'), e('G4')], [h('D4'), q('D4'), q('C4')], [h('G3'), h('F#3')], [h('D3'), h('D3')]),
    bar4([w('G4')], [w('B3')], [w('D3')], [w('G2')]),
  ];

  return buildHolidayGrandStaffXml({
    title: 'O Come, All Ye Faithful (4-Voice Chorale)',
    composer: 'John Francis Wade (1751)',
    fifths: 1,
    beats: 4,
    beatType: 4,
    divisions: 2,
    tempoBpm: 92,
    measures,
  });
}

export const STARTER_SCORES: StarterScore[] = [
  // ---- Tier 1 · Foundations ----
  {
    id: 'starter_ode_to_joy',
    tier: 'Tier 1 · Foundations',
    label: 'Beethoven — Ode to Joy (Complete · 16 mm)',
    subtitle: '16 mm · C major · Classic Day-1 Melody',
    difficultyScore: 20,
    xml: buildOdeToJoyXml(),
  },
  {
    id: 'starter_pachelbel_canon',
    tier: 'Tier 1 · Foundations',
    label: 'Pachelbel — Canon in D (Complete · 102 mm)',
    subtitle: '102 mm · D major · Authentic Concert Piano Transcription',
    difficultyScore: 48,
    url: '/scores/pachelbel-canon-in-d.musicxml',
  },
  {
    id: 'starter_clementi_36_1',
    tier: 'Tier 1 · Foundations',
    label: 'Clementi — Sonatina in C Major, Op. 36/1 (Complete · 38 mm)',
    subtitle: '38 mm · C major · Classic Beginner Sonatina',
    difficultyScore: 41,
    url: '/scores/clementi-op36-1.musicxml',
  },
  {
    id: 'starter_minuet_g',
    tier: 'Tier 1 · Foundations',
    label: 'Petzold / Bach — Minuet in G (Complete · 32 mm)',
    subtitle: '32 mm · G major · Full Section A + B (Urtext)',
    difficultyScore: 46,
    url: '/scores/minuet-in-g.musicxml',
  },
  {
    id: 'starter_chopin_28_7',
    tier: 'Tier 1 · Foundations',
    label: 'Chopin — Prelude in A Major, Op. 28/7 (Complete · 17 mm)',
    subtitle: '17 mm · A major · Gentle Chordal Miniature',
    difficultyScore: 57,
    url: '/scores/chopin-op28-7.musicxml',
  },
  {
    id: 'starter_gymnopedie1',
    tier: 'Tier 1 · Foundations',
    label: 'Erik Satie — Gymnopédie No. 1 (Complete · 47 mm)',
    subtitle: '47 mm · D major · Full Urtext',
    difficultyScore: 61,
    url: '/scores/gymnopedie-1.musicxml',
  },
  {
    id: 'starter_mozart_k545',
    tier: 'Tier 1 · Foundations',
    label: 'Mozart — Sonata in C Major, K. 545 (Complete · 73 mm)',
    subtitle: '73 mm · C major · Full 1st Movement (Urtext)',
    difficultyScore: 65,
    url: '/scores/mozart-k545-1.musicxml',
  },
  {
    id: 'starter_gnossienne1',
    tier: 'Tier 1 · Foundations',
    label: 'Erik Satie — Gnossienne No. 1 (Complete · 82 mm)',
    subtitle: '82 mm · F minor · Hypnotic Modal Waltz',
    difficultyScore: 67,
    url: '/scores/satie-gnossienne-1.musicxml',
  },

  // ---- Tier 2 · Patterns, Romantic & Ragtime ----
  {
    id: 'starter_chopin_em',
    tier: 'Tier 2 · Patterns & Voicing',
    label: 'Chopin — Prelude in E Minor, Op. 28 No. 4 (Complete · 26 mm)',
    subtitle: '26 mm · E minor · Full Urtext',
    difficultyScore: 48,
    url: '/scores/chopin-op28-4.musicxml',
  },
  {
    id: 'starter_fur_elise',
    tier: 'Tier 2 · Patterns & Voicing',
    label: 'Beethoven — Für Elise, WoO 59 (Complete · 105 mm)',
    subtitle: '105 mm · A minor · Full Piece incl. B & C Sections',
    difficultyScore: 61,
    url: '/scores/fur-elise.musicxml',
  },
  {
    id: 'starter_bwv846',
    tier: 'Tier 2 · Patterns & Voicing',
    label: 'Bach — Prelude in C Major, BWV 846 (Complete · 35 mm)',
    subtitle: '35 mm · C major · Full Urtext',
    difficultyScore: 61,
    url: '/scores/bach-bwv846.musicxml',
  },
  {
    id: 'starter_moonlight1',
    tier: 'Tier 2 · Patterns & Voicing',
    label: 'Beethoven — Moonlight Sonata, Mvt. 1 (Complete · 69 mm)',
    subtitle: '69 mm · C# minor · Full 1st Movement (Urtext)',
    difficultyScore: 67,
    url: '/scores/moonlight-1.musicxml',
  },
  {
    id: 'starter_chopin_noct9_2',
    tier: 'Tier 2 · Patterns & Voicing',
    label: 'Chopin — Nocturne in E♭ Major, Op. 9/2 (Complete · 38 mm)',
    subtitle: '38 mm · E♭ major (3♭) · Iconic Singing Bel Canto',
    difficultyScore: 69,
    url: '/scores/chopin-nocturne-9-2.musicxml',
  },
  {
    id: 'starter_clair_de_lune',
    tier: 'Tier 2 · Patterns & Voicing',
    label: 'Debussy — Clair de Lune (Complete · 72 mm)',
    subtitle: '72 mm · D♭ major (5♭) · Suite Bergamasque',
    difficultyScore: 73,
    url: '/scores/debussy-clair-de-lune.musicxml',
  },
  {
    id: 'starter_pathetique2',
    tier: 'Tier 2 · Patterns & Voicing',
    label: 'Beethoven — Pathétique Sonata, Mvt. 2 Adagio (Complete · 73 mm)',
    subtitle: '73 mm · A♭ major (4♭) · 3-Layer Cantabile Voicing',
    difficultyScore: 75,
    url: '/scores/beethoven-pathetique-2.musicxml',
  },
  {
    id: 'starter_entertainer',
    tier: 'Tier 2 · Patterns & Voicing',
    label: 'Scott Joplin — The Entertainer (Complete · 152 mm)',
    subtitle: '152 mm · C major · Full Ragtime Piece',
    difficultyScore: 75,
    url: '/scores/entertainer.musicxml',
  },
  {
    id: 'starter_maple_leaf',
    tier: 'Tier 2 · Patterns & Voicing',
    label: 'Scott Joplin — Maple Leaf Rag (Complete · 144 mm)',
    subtitle: '144 mm · A♭ major (4♭) · Classic Stride Ragtime',
    difficultyScore: 75,
    url: '/scores/joplin-maple-leaf-rag.musicxml',
  },
  {
    id: 'starter_turkish_march',
    tier: 'Tier 2 · Patterns & Voicing',
    label: 'Mozart — Rondo Alla Turca / Turkish March (Complete · 128 mm)',
    subtitle: '128 mm · A minor / A major · K. 331 Finale',
    difficultyScore: 78,
    url: '/scores/mozart-turkish-march.musicxml',
  },

  // ---- Tier 3 · Bach Counterpoint Bridge ----
  {
    id: 'starter_invention1',
    tier: 'Tier 3 · Counterpoint Bridge',
    label: 'Bach — Invention No. 1, BWV 772 (Complete · 22 mm)',
    subtitle: '22 mm · C major · Full 2-Voice Invention',
    difficultyScore: 47,
    url: '/scores/bach-invention-1.musicxml',
  },
  {
    id: 'starter_invention13',
    tier: 'Tier 3 · Counterpoint Bridge',
    label: 'Bach — Invention No. 13 in A Minor, BWV 784 (Complete · 25 mm)',
    subtitle: '25 mm · A minor · Broken-Chord 2-Voice Counterpoint',
    difficultyScore: 56,
    url: '/scores/bach-invention-13.musicxml',
  },
  {
    id: 'starter_invention8',
    tier: 'Tier 3 · Counterpoint Bridge',
    label: 'Bach — Invention No. 8 in F Major, BWV 779 (Complete · 34 mm)',
    subtitle: '34 mm · F major (1♭) · Lively Canonic Invention',
    difficultyScore: 59,
    url: '/scores/bach-invention-8.musicxml',
  },
  {
    id: 'starter_air_g_string',
    tier: 'Tier 3 · Counterpoint Bridge',
    label: 'Bach — Air on the G String, BWV 1068 (Complete · 37 mm)',
    subtitle: '37 mm · G major · Authentic Solo Piano Transcription',
    difficultyScore: 56,
    url: '/scores/bach-air-on-g-string.musicxml',
  },
  {
    id: 'starter_bwv999',
    tier: 'Tier 3 · Counterpoint Bridge',
    label: 'Bach — Little Prelude in C Minor, BWV 999 (Complete · 43 mm)',
    subtitle: '43 mm · C minor (3♭) · Full Urtext in Ricercar Key',
    difficultyScore: 64,
    url: '/scores/bach-bwv999.musicxml',
  },
  {
    id: 'starter_goldberg_aria',
    tier: 'Tier 3 · Counterpoint Bridge',
    label: 'Bach — Goldberg Variations: Aria, BWV 988 (Complete · 32 mm)',
    subtitle: '32 mm · G major · Expressive Baroque Ornamentation',
    difficultyScore: 65,
    url: '/scores/bach-goldberg-aria.musicxml',
  },
  {
    id: 'starter_sinfonia1',
    tier: 'Tier 3 · Counterpoint Bridge',
    label: 'Bach — Sinfonia No. 1 in C Major, BWV 787 (Complete · 21 mm)',
    subtitle: '21 mm · C major · 3-Part Invention Bridge',
    difficultyScore: 65,
    url: '/scores/bach-sinfonia-1.musicxml',
  },
  {
    id: 'starter_bwv847_fugue',
    tier: 'Tier 3 · Counterpoint Bridge',
    label: 'Bach — WTC I Fugue No. 2 in C Minor, BWV 847 (Complete · 31 mm)',
    subtitle: '31 mm · C minor (3♭) · 3-Voice Fugue in Ricercar Key',
    difficultyScore: 69,
    url: '/scores/bach-bwv847-fugue.musicxml',
  },

  // ---- Tier 4 · The Musical Offering (Ricercars) ----
  {
    id: 'starter_ricercar_study',
    tier: 'Tier 4 · Ricercar a 6',
    label: 'Bach — Ricercar a 6 (Royal Theme Warmup · 16 mm)',
    subtitle: '16 mm · C minor · 2-Voice Exposition Warmup',
    difficultyScore: 21,
    xml: buildRicercarStudyXml(),
  },
  {
    id: 'starter_ricercar_3v',
    tier: 'Tier 4 · Ricercar a 6',
    label: 'Bach — Ricercar a 3, BWV 1079.1 (Complete 3 Voices · 185 mm)',
    subtitle: '185 mm · C minor (3♭) · Full 3-Voice Musical Offering Companion',
    difficultyScore: 67,
    url: '/scores/ricercar-a-3.musicxml',
  },
  {
    id: 'starter_ricercar_full_6v',
    tier: 'Tier 4 · Ricercar a 6',
    label: 'Bach — Ricercar a 6, BWV 1079.5 (Complete 6 Voices · 206 mm)',
    subtitle: '206 mm · C minor · Full Urtext 6-Voice Piano Reduction',
    difficultyScore: 76,
    url: '/scores/ricercar-a-6.musicxml',
  },

  // ---- Holiday & Winter Classics ----
  {
    id: 'holiday_silent_night',
    tier: 'Holiday & Winter Classics',
    label: 'Silent Night (Full 2-Verse Arrangement · 28 mm)',
    subtitle: '28 mm · C major · Intro, Verse 1 & Harmonized Verse 2',
    difficultyScore: 36,
    xml: buildFullSilentNightXml(),
  },
  {
    id: 'holiday_carol_bells',
    tier: 'Holiday & Winter Classics',
    label: 'Carol of the Bells (Complete · 65 mm)',
    subtitle: '65 mm · D minor · Authentic Piano Arrangement with Ritardando',
    difficultyScore: 49,
    url: '/scores/carol-of-the-bells.musicxml',
  },
  {
    id: 'holiday_sugar_plum',
    tier: 'Holiday & Winter Classics',
    label: 'Tchaikovsky — Dance of the Sugar Plum Fairy, Op. 71a (Complete · 53 mm)',
    subtitle: '53 mm · E minor · Authentic 1892 Piano Transcription',
    difficultyScore: 63,
    url: '/scores/tchaikovsky-sugar-plum-fairy.musicxml',
  },
  {
    id: 'holiday_jesu_joy',
    tier: 'Holiday & Winter Classics',
    label: "Bach — Jesu, Joy of Man's Desiring (Full · 54 mm)",
    subtitle: '54 mm · G major · Full 3-Voice Chorale + Triplets',
    difficultyScore: 51,
    xml: buildFullJesuJoyXml(),
  },
  {
    id: 'holiday_adeste_fideles',
    tier: 'Holiday & Winter Classics',
    label: 'O Come, All Ye Faithful (4-Voice Chorale · 18 mm)',
    subtitle: '18 mm · G major · Complete Verse & Refrain · 4 Voices',
    difficultyScore: 55,
    xml: buildAdesteFidelesXml(),
  },
];
