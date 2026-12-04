export interface SimpleNote {
  pitch?: string; // e.g. "C4", "Eb4", "F#4", or omit for rest
  dur: number; // in divisions
  type: 'whole' | 'half' | 'quarter' | 'eighth' | '16th';
  dot?: boolean;
  chord?: boolean;
  tieStart?: boolean;
  tieStop?: boolean;
  fingering?: string;
  tuplet?: { actual: number; normal: number; start?: boolean; stop?: boolean };
  beam?: 'begin' | 'continue' | 'end';
}

export interface MeasureVoiceSpec {
  voice: number;
  staff: number;
  notes: SimpleNote[];
}

function escapeXml(str: string): string {
  return str.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function parsePitchToken(token: string): { step: string; alter: number; octave: number } {
  const match = token.match(/^([A-G])([#b]?)(-?\d)$/);
  if (!match) {
    throw new Error(`Invalid pitch token: ${token}`);
  }
  const step = match[1];
  const acc = match[2];
  const alter = acc === '#' ? 1 : acc === 'b' ? -1 : 0;
  const octave = parseInt(match[3], 10);
  return { step, alter, octave };
}

function renderNoteXml(n: SimpleNote, voice: number, staff: number): string {
  const parts: string[] = ['      <note>'];
  if (n.chord) parts.push('        <chord/>');
  if (!n.pitch) {
    parts.push('        <rest/>');
  } else {
    const { step, alter, octave } = parsePitchToken(n.pitch);
    parts.push('        <pitch>');
    parts.push(`          <step>${step}</step>`);
    if (alter !== 0) parts.push(`          <alter>${alter}</alter>`);
    parts.push(`          <octave>${octave}</octave>`);
    parts.push('        </pitch>');
  }
  parts.push(`        <duration>${n.dur}</duration>`);
  if (n.tieStop) parts.push('        <tie type="stop"/>');
  if (n.tieStart) parts.push('        <tie type="start"/>');
  parts.push(`        <voice>${voice}</voice>`);
  parts.push(`        <type>${n.type}</type>`);
  if (n.dot) parts.push('        <dot/>');
  if (n.tuplet) {
    parts.push('        <time-modification>');
    parts.push(`          <actual-notes>${n.tuplet.actual}</actual-notes>`);
    parts.push(`          <normal-notes>${n.tuplet.normal}</normal-notes>`);
    parts.push('        </time-modification>');
  }
  parts.push(`        <staff>${staff}</staff>`);
  if (n.beam && n.pitch) {
    parts.push(`        <beam number="1">${n.beam}</beam>`);
  }
  const hasTupletNotation = Boolean(n.tuplet?.start || n.tuplet?.stop);
  if (n.tieStart || n.tieStop || n.fingering || hasTupletNotation) {
    parts.push('        <notations>');
    if (n.tieStop) parts.push('          <tied type="stop"/>');
    if (n.tieStart) parts.push('          <tied type="start"/>');
    if (n.tuplet?.start) parts.push('          <tuplet type="start" number="1"/>');
    if (n.tuplet?.stop) parts.push('          <tuplet type="stop" number="1"/>');
    if (n.fingering) {
      parts.push('          <technical>');
      parts.push(`            <fingering>${n.fingering}</fingering>`);
      parts.push('          </technical>');
    }
    parts.push('        </notations>');
  }
  parts.push('      </note>');
  return parts.join('\n');
}

export function buildHolidayGrandStaffXml(opts: {
  title: string;
  composer: string;
  fifths: number;
  beats: number;
  beatType: number;
  divisions: number;
  tempoBpm: number;
  measures: MeasureVoiceSpec[][];
}): string {
  const measureDurationDivs = Math.round(opts.divisions * opts.beats * (4 / opts.beatType));

  const measureXmls = opts.measures.map((voices, idx) => {
    const mNum = idx + 1;
    const chunks: string[] = [`    <measure number="${mNum}">`];

    if (idx === 0) {
      chunks.push(`      <attributes>
        <divisions>${opts.divisions}</divisions>
        <key><fifths>${opts.fifths}</fifths></key>
        <time><beats>${opts.beats}</beats><beat-type>${opts.beatType}</beat-type></time>
        <staves>2</staves>
        <clef number="1"><sign>G</sign><line>2</line></clef>
        <clef number="2"><sign>F</sign><line>4</line></clef>
      </attributes>
      <direction placement="above">
        <direction-type>
          <metronome>
            <beat-unit>quarter</beat-unit>
            <per-minute>${opts.tempoBpm}</per-minute>
          </metronome>
        </direction-type>
        <sound tempo="${opts.tempoBpm}"/>
      </direction>`);
    }

    voices.forEach((vSpec, vIdx) => {
      if (vIdx > 0) {
        chunks.push(`      <backup><duration>${measureDurationDivs}</duration></backup>`);
      }
      for (const n of vSpec.notes) {
        chunks.push(renderNoteXml(n, vSpec.voice, vSpec.staff));
      }
    });

    if (idx === opts.measures.length - 1) {
      chunks.push('      <barline location="right"><bar-style>light-heavy</bar-style></barline>');
    }
    chunks.push('    </measure>');
    return chunks.join('\n');
  });

  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 3.1 Partwise//EN" "http://www.musicxml.org/dtds/partwise.dtd">
<score-partwise version="3.1">
  <work><work-title>${escapeXml(opts.title)}</work-title></work>
  <identification>
    <creator type="composer">${escapeXml(opts.composer)}</creator>
  </identification>
  <part-list>
    <score-part id="P1"><part-name>Piano</part-name></score-part>
  </part-list>
  <part id="P1">
${measureXmls.join('\n')}
  </part>
</score-partwise>`;
}

/**
 * 1. Silent Night (Stille Nacht) — Full 2-Verse Concert Arrangement (28 mm., C major, 6/8)
 * Intro (2 mm) + Verse 1 (12 mm) + Interlude (2 mm) + Harmonized Verse 2 (12 mm)
 * Divisions = 4 (16th=1, 8th=2, dotted-8th=3, quarter=4, dotted-quarter=6, dotted-half=12)
 */
export function buildFullSilentNightXml(): string {
  const s = (pitch: string): SimpleNote => ({ pitch, dur: 1, type: '16th' });
  const e = (pitch: string | undefined): SimpleNote => ({ pitch, dur: 2, type: 'eighth' });
  const ed = (pitch: string): SimpleNote => ({ pitch, dur: 3, type: 'eighth', dot: true });
  const q = (pitch: string): SimpleNote => ({ pitch, dur: 4, type: 'quarter' });
  const qd = (pitch: string | undefined): SimpleNote => ({ pitch, dur: 6, type: 'quarter', dot: true });
  const hd = (pitch: string | undefined): SimpleNote => ({ pitch, dur: 12, type: 'half', dot: true });

  const arp68 = (
    p1: string,
    p2: string,
    p3: string,
    p4?: string,
    p5?: string,
    p6?: string,
  ): MeasureVoiceSpec => ({
    voice: 2,
    staff: 2,
    notes: [e(p1), e(p2), e(p3), e(p4 ?? p1), e(p5 ?? p2), e(p6 ?? p3)],
  });

  const lhC = () => arp68('C3', 'G3', 'C4');
  const lhG = () => arp68('G2', 'D3', 'G3');
  const lhF = () => arp68('F2', 'C3', 'F3');

  // Fuller sweeping LH arpeggios for Verse 2
  const lhCWide = () => arp68('C2', 'G2', 'C3', 'E3', 'G3', 'C4');
  const lhGWide = () => arp68('G2', 'D3', 'G3', 'B3', 'G3', 'D3');
  const lhFWide = () => arp68('F2', 'C3', 'F3', 'A3', 'F3', 'C3');

  // Helper to pair a RH melody note with a lower harmony pitch
  const dyad = (top: SimpleNote, bottomPitch: string): SimpleNote[] => [
    top,
    { ...top, pitch: bottomPitch, chord: true },
  ];

  const measures: MeasureVoiceSpec[][] = [
    // ---- Intro (mm. 1–2) ----
    [{ voice: 1, staff: 1, notes: [e('E4'), e('G4'), e('C5'), e('G4'), e('E4'), e('C4')] }, lhC()],
    [{ voice: 1, staff: 1, notes: [e('E4'), e('G4'), e('C5'), qd('G4')] }, lhC()],

    // ---- Verse 1: Simple & Tender (mm. 3–14) ----
    [{ voice: 1, staff: 1, notes: [ed('G4'), s('A4'), e('G4'), qd('E4')] }, lhC()],
    [{ voice: 1, staff: 1, notes: [ed('G4'), s('A4'), e('G4'), qd('E4')] }, lhC()],
    [{ voice: 1, staff: 1, notes: [q('D5'), e('D5'), qd('B4')] }, lhG()],
    [{ voice: 1, staff: 1, notes: [q('C5'), e('C5'), qd('G4')] }, lhC()],
    [{ voice: 1, staff: 1, notes: [q('A4'), e('A4'), ed('C5'), s('B4'), e('A4')] }, lhF()],
    [{ voice: 1, staff: 1, notes: [ed('G4'), s('A4'), e('G4'), qd('E4')] }, lhC()],
    [{ voice: 1, staff: 1, notes: [q('A4'), e('A4'), ed('C5'), s('B4'), e('A4')] }, lhF()],
    [{ voice: 1, staff: 1, notes: [ed('G4'), s('A4'), e('G4'), qd('E4')] }, lhC()],
    [
      { voice: 1, staff: 1, notes: [q('D5'), e('D5'), ed('F5'), s('D5'), e('B4')] },
      arp68('G2', 'D3', 'G3', 'G2', 'D3', 'F3'),
    ],
    [{ voice: 1, staff: 1, notes: [qd('C5'), qd('E5')] }, lhC()],
    [
      { voice: 1, staff: 1, notes: [e('C5'), e('G4'), e('E4'), ed('G4'), s('F4'), e('D4')] },
      arp68('C3', 'G3', 'C4', 'G2', 'D3', 'G3'),
    ],
    [{ voice: 1, staff: 1, notes: [hd('C4')] }, lhC()],

    // ---- Interlude ascending into Verse 2 (mm. 15–16) ----
    [{ voice: 1, staff: 1, notes: [e('E4'), e('G4'), e('C5'), e('E5'), e('G5'), e('E5')] }, lhCWide()],
    [{ voice: 1, staff: 1, notes: [e('F5'), e('D5'), e('B4'), qd('G4')] }, lhGWide()],

    // ---- Verse 2: Harmonized Concert Climax (mm. 17–28) ----
    [{ voice: 1, staff: 1, notes: [...dyad(ed('G5'), 'E5'), s('A5'), ...dyad(e('G5'), 'E5'), ...dyad(qd('E5'), 'C5')] }, lhCWide()],
    [{ voice: 1, staff: 1, notes: [...dyad(ed('G5'), 'E5'), s('A5'), ...dyad(e('G5'), 'E5'), ...dyad(qd('E5'), 'C5')] }, lhCWide()],
    [{ voice: 1, staff: 1, notes: [...dyad(q('D6'), 'F5'), e('D6'), ...dyad(qd('B5'), 'D5')] }, lhGWide()],
    [{ voice: 1, staff: 1, notes: [...dyad(q('C6'), 'E5'), e('C6'), ...dyad(qd('G5'), 'E5')] }, lhCWide()],
    [{ voice: 1, staff: 1, notes: [...dyad(q('A5'), 'C5'), e('A5'), ...dyad(ed('C6'), 'A5'), s('B5'), ...dyad(e('A5'), 'F5')] }, lhFWide()],
    [{ voice: 1, staff: 1, notes: [...dyad(ed('G5'), 'E5'), s('A5'), ...dyad(e('G5'), 'E5'), ...dyad(qd('E5'), 'C5')] }, lhCWide()],
    [{ voice: 1, staff: 1, notes: [...dyad(q('A5'), 'C5'), e('A5'), ...dyad(ed('C6'), 'A5'), s('B5'), ...dyad(e('A5'), 'F5')] }, lhFWide()],
    [{ voice: 1, staff: 1, notes: [...dyad(ed('G5'), 'E5'), s('A5'), ...dyad(e('G5'), 'E5'), ...dyad(qd('E5'), 'C5')] }, lhCWide()],
    [
      { voice: 1, staff: 1, notes: [...dyad(q('D6'), 'F5'), e('D6'), ...dyad(ed('F6'), 'B5'), s('D6'), ...dyad(e('B5'), 'G5')] },
      arp68('G2', 'D3', 'G3', 'B3', 'F3', 'D3'),
    ],
    [{ voice: 1, staff: 1, notes: [...dyad(qd('C6'), 'E5'), ...dyad(qd('E6'), 'G5')] }, lhCWide()],
    [
      { voice: 1, staff: 1, notes: [e('C6'), e('G5'), e('E5'), ...dyad(ed('G5'), 'B4'), s('F5'), ...dyad(e('D5'), 'B4')] },
      arp68('C3', 'G3', 'C4', 'G2', 'D3', 'F3'),
    ],
    // Final glowing C major chord
    [
      {
        voice: 1,
        staff: 1,
        notes: [
          hd('C5'),
          { pitch: 'E5', dur: 12, type: 'half', dot: true, chord: true },
          { pitch: 'G5', dur: 12, type: 'half', dot: true, chord: true },
          { pitch: 'C6', dur: 12, type: 'half', dot: true, chord: true },
        ],
      },
      {
        voice: 2,
        staff: 2,
        notes: [
          hd('C2'),
          { pitch: 'G2', dur: 12, type: 'half', dot: true, chord: true },
          { pitch: 'C3', dur: 12, type: 'half', dot: true, chord: true },
        ],
      },
    ],
  ];

  return buildHolidayGrandStaffXml({
    title: 'Silent Night (Stille Nacht) — Full 2-Verse Arrangement',
    composer: 'Franz Xaver Gruber (1818)',
    fifths: 0,
    beats: 6,
    beatType: 8,
    divisions: 4,
    tempoBpm: 54,
    measures,
  });
}

/**
 * 2. Carol of the Bells (Shchedryk) — Full Concert Arrangement (52 mm., G minor, 3/4)
 * Intro -> Bass Pedal -> Lament Counterpoint -> High Chimes -> Cascading Bells ->
 * Ascending Runs -> LH-Ostinato Middle Section -> Whisper Return -> Grand Climax & Coda
 * Divisions = 2 (eighth=1, quarter=2, half=4, dotted-half=6)
 */
export function buildFullCarolOfTheBellsXml(): string {
  const e = (pitch: string): SimpleNote => ({ pitch, dur: 1, type: 'eighth' });
  const q = (pitch: string): SimpleNote => ({ pitch, dur: 2, type: 'quarter' });
  const hd = (pitch: string | undefined): SimpleNote => ({ pitch, dur: 6, type: 'half', dot: true });

  const ostRH = (): MeasureVoiceSpec => ({
    voice: 1,
    staff: 1,
    notes: [q('Bb4'), e('A4'), e('Bb4'), q('G4')],
  });

  const ostRHChord = (): MeasureVoiceSpec => ({
    voice: 1,
    staff: 1,
    notes: [
      q('Bb4'), { pitch: 'D5', dur: 2, type: 'quarter', chord: true },
      e('A4'), { pitch: 'C5', dur: 1, type: 'eighth', chord: true },
      e('Bb4'), { pitch: 'D5', dur: 1, type: 'eighth', chord: true },
      q('G4'), { pitch: 'Bb4', dur: 2, type: 'quarter', chord: true },
    ],
  });

  const ostLH = (): MeasureVoiceSpec => ({
    voice: 2,
    staff: 2,
    notes: [q('Bb3'), e('A3'), e('Bb3'), q('G3')],
  });

  const restLH = (): MeasureVoiceSpec => ({ voice: 2, staff: 2, notes: [hd(undefined)] });
  const bassHold = (p1: string, p2?: string): MeasureVoiceSpec => ({
    voice: 2,
    staff: 2,
    notes: p2
      ? [hd(p1), { pitch: p2, dur: 6, type: 'half', dot: true, chord: true }]
      : [hd(p1)],
  });

  const scaleRunA = (): MeasureVoiceSpec => ({
    voice: 1,
    staff: 1,
    notes: [e('D4'), e('E4'), e('F#4'), e('G4'), e('A4'), e('Bb4')],
  });
  const scaleRunB = (): MeasureVoiceSpec => ({
    voice: 1,
    staff: 1,
    notes: [e('C5'), e('D5'), e('C5'), e('Bb4'), e('A4'), e('G4')],
  });

  const measures: MeasureVoiceSpec[][] = [
    // ---- A (mm. 1–4): Solo Whisper Ostinato ----
    [ostRH(), restLH()],
    [ostRH(), restLH()],
    [ostRH(), restLH()],
    [ostRH(), restLH()],

    // ---- B (mm. 5–8): Deep G Minor Bass Entry ----
    [ostRH(), bassHold('G3')],
    [ostRH(), bassHold('G3')],
    [ostRH(), bassHold('G2', 'G3')],
    [ostRH(), bassHold('G2', 'G3')],

    // ---- C (mm. 9–12): Iconic Descending Lament Bass (G -> F -> Eb -> D) ----
    [ostRH(), bassHold('G2', 'G3')],
    [ostRH(), bassHold('F2', 'F3')],
    [ostRH(), bassHold('Eb2', 'Eb3')],
    [ostRH(), bassHold('D2', 'D3')],

    // ---- D (mm. 13–16): High Ringing Bell Chimes ----
    [{ voice: 1, staff: 1, notes: [q('D5'), e('C5'), e('D5'), q('Bb4')] }, { voice: 2, staff: 2, notes: [q('G2'), q('G3'), q('G3')] }],
    [{ voice: 1, staff: 1, notes: [q('D5'), e('C5'), e('D5'), q('Bb4')] }, { voice: 2, staff: 2, notes: [q('G2'), q('G3'), q('G3')] }],
    [{ voice: 1, staff: 1, notes: [q('G5'), e('G5'), e('G5'), e('F5'), e('Eb5')] }, { voice: 2, staff: 2, notes: [q('Eb3'), q('Bb3'), q('G3')] }],
    [{ voice: 1, staff: 1, notes: [q('D5'), e('D5'), e('D5'), e('C5'), e('Bb4')] }, { voice: 2, staff: 2, notes: [q('D3'), q('A3'), q('F#3')] }],

    // ---- E (mm. 17–20): "Merry, merry, merry, merry Christmas" Cascades ----
    [{ voice: 1, staff: 1, notes: [q('C5'), e('C5'), e('C5'), e('D5'), e('C5')] }, { voice: 2, staff: 2, notes: [q('C3'), q('G3'), q('Eb3')] }],
    [{ voice: 1, staff: 1, notes: [q('Bb4'), e('A4'), e('Bb4'), q('G4')] }, { voice: 2, staff: 2, notes: [q('G2'), q('D3'), q('Bb2')] }],
    [{ voice: 1, staff: 1, notes: [q('C5'), e('C5'), e('C5'), e('D5'), e('C5')] }, { voice: 2, staff: 2, notes: [q('C3'), q('G3'), q('Eb3')] }],
    [{ voice: 1, staff: 1, notes: [q('Bb4'), e('A4'), e('Bb4'), q('G4')] }, { voice: 2, staff: 2, notes: [q('G2'), q('D3'), q('G3')] }],

    // ---- F (mm. 21–24): Iconic Ascending Scalar Rushes over D Pedal ----
    [scaleRunA(), bassHold('D2', 'D3')],
    [scaleRunB(), bassHold('D2', 'D3')],
    [scaleRunA(), bassHold('D2', 'D3')],
    [scaleRunB(), bassHold('D2', 'D3')],

    // ---- G (mm. 25–32): Contrapuntal Hand-Swap Middle Section (LH Ostinato + RH Bells) ----
    [{ voice: 1, staff: 1, notes: [hd('D5')] }, ostLH()],
    [{ voice: 1, staff: 1, notes: [hd('C5')] }, ostLH()],
    [{ voice: 1, staff: 1, notes: [hd('Bb4')] }, ostLH()],
    [{ voice: 1, staff: 1, notes: [hd('A4')] }, ostLH()],
    [{ voice: 1, staff: 1, notes: [hd('G5')] }, ostLH()],
    [{ voice: 1, staff: 1, notes: [hd('F5')] }, ostLH()],
    [{ voice: 1, staff: 1, notes: [hd('Eb5')] }, ostLH()],
    [{ voice: 1, staff: 1, notes: [hd('D5')] }, bassHold('D2', 'A2')],

    // ---- H (mm. 33–36): Quiet Whisper Return ----
    [ostRH(), bassHold('G2')],
    [ostRH(), bassHold('G2')],
    [ostRH(), bassHold('F2')],
    [ostRH(), bassHold('Eb2')],

    // ---- I (mm. 37–44): Grand Harmonized Climax ----
    [ostRHChord(), bassHold('G2', 'G3')],
    [ostRHChord(), bassHold('F2', 'F3')],
    [ostRHChord(), bassHold('Eb2', 'Eb3')],
    [ostRHChord(), bassHold('D2', 'D3')],
    [{ voice: 1, staff: 1, notes: [q('G5'), e('G5'), e('G5'), e('F5'), e('Eb5')] }, { voice: 2, staff: 2, notes: [q('Eb2'), q('Bb2'), q('G3')] }],
    [{ voice: 1, staff: 1, notes: [q('D5'), e('D5'), e('D5'), e('C5'), e('Bb4')] }, { voice: 2, staff: 2, notes: [q('D2'), q('A2'), q('F#3')] }],
    [{ voice: 1, staff: 1, notes: [q('C5'), e('C5'), e('C5'), e('D5'), e('C5')] }, { voice: 2, staff: 2, notes: [q('C2'), q('G2'), q('Eb3')] }],
    [ostRHChord(), { voice: 2, staff: 2, notes: [q('G2'), q('D3'), q('G3')] }],

    // ---- J (mm. 45–52): Final Double Rush & Ringing Coda ----
    [scaleRunA(), bassHold('D2', 'D3')],
    [scaleRunB(), bassHold('D2', 'D3')],
    [scaleRunA(), bassHold('D2', 'A2')],
    [{ voice: 1, staff: 1, notes: [q('D5'), q('A4'), q('F#4')] }, bassHold('D2', 'D3')],
    [ostRH(), bassHold('G2', 'D3')],
    [ostRH(), bassHold('G2', 'D3')],
    [{ voice: 1, staff: 1, notes: [q('Bb4'), e('A4'), e('Bb4'), q('D5')] }, bassHold('D2', 'D3')],
    [
      {
        voice: 1,
        staff: 1,
        notes: [
          hd('G4'),
          { pitch: 'Bb4', dur: 6, type: 'half', dot: true, chord: true },
          { pitch: 'D5', dur: 6, type: 'half', dot: true, chord: true },
          { pitch: 'G5', dur: 6, type: 'half', dot: true, chord: true },
        ],
      },
      bassHold('G2', 'G3'),
    ],
  ];

  return buildHolidayGrandStaffXml({
    title: 'Carol of the Bells (Shchedryk) — Full Concert Arrangement',
    composer: 'Mykola Leontovych (1916)',
    fifths: -2, // G minor
    beats: 3,
    beatType: 4,
    divisions: 2,
    tempoBpm: 112,
    measures,
  });
}

/**
 * 3. Tchaikovsky — Dance of the Sugar Plum Fairy (Full Multi-Section Arrangement, 64 mm., E minor, 2/4)
 * Intro (4) + A1 (8) + A2 (8) + B-Section (16) + Sparkling Celesta Cadenza (8) + Reprise (12) + Coda (8)
 * Divisions = 4 (16th=1, 8th=2, quarter=4, half=8)
 */
export function buildFullSugarPlumXml(): string {
  const s = (pitch: string | undefined): SimpleNote => ({ pitch, dur: 1, type: '16th' });
  const e = (pitch: string | undefined): SimpleNote => ({ pitch, dur: 2, type: 'eighth' });
  const q = (pitch: string | undefined): SimpleNote => ({ pitch, dur: 4, type: 'quarter' });
  const h = (pitch: string | undefined): SimpleNote => ({ pitch, dur: 8, type: 'half' });

  const lhPizz = (p1: string, p2: string): MeasureVoiceSpec => ({
    voice: 2,
    staff: 2,
    notes: [e(p1), e(undefined), e(p2), e(undefined)],
  });

  const lhChordQ = (b1: string, t1: string, b2: string, t2: string): MeasureVoiceSpec => ({
    voice: 2,
    staff: 2,
    notes: [
      q(b1), { pitch: t1, dur: 4, type: 'quarter', chord: true },
      q(b2), { pitch: t2, dur: 4, type: 'quarter', chord: true },
    ],
  });

  // Reusable 8-bar iconic A-section theme
  const sectionABars = (): MeasureVoiceSpec[][] => [
    [{ voice: 1, staff: 1, notes: [e(undefined), s('G5'), s('E5'), e('G5'), e('F#5')] }, lhPizz('E3', 'B2')],
    [{ voice: 1, staff: 1, notes: [e('D#5'), e('E5'), s('D5'), s('D5'), e('D5')] }, lhPizz('E3', 'B2')],
    [{ voice: 1, staff: 1, notes: [s('C#5'), s('C#5'), e('C#5'), s('C5'), s('C5'), e('C5')] }, lhPizz('A2', 'E3')],
    [{ voice: 1, staff: 1, notes: [s('B4'), s('E5'), s('C5'), s('E5'), q('B4')] }, lhPizz('B2', 'B2')],
    [{ voice: 1, staff: 1, notes: [e(undefined), s('G5'), s('E5'), e('G5'), e('F#5')] }, lhPizz('E3', 'B2')],
    [{ voice: 1, staff: 1, notes: [e('B5'), e('G5'), s('F#5'), s('F#5'), e('F#5')] }, lhPizz('E3', 'B2')],
    [{ voice: 1, staff: 1, notes: [s('E5'), s('E5'), e('E5'), s('D#5'), s('D#5'), e('D#5')] }, lhPizz('C3', 'B2')],
    [{ voice: 1, staff: 1, notes: [q('E5'), q(undefined)] }, { voice: 2, staff: 2, notes: [e('E2'), e('B2'), e('E3'), e(undefined)] }],
  ];

  const measures: MeasureVoiceSpec[][] = [
    // ---- Intro (mm. 1–4) ----
    [{ voice: 1, staff: 1, notes: [h(undefined)] }, { voice: 2, staff: 2, notes: [e('E3'), e('B2'), e('E3'), e('B2')] }],
    [{ voice: 1, staff: 1, notes: [h(undefined)] }, { voice: 2, staff: 2, notes: [e('G3'), e('B2'), e('G3'), e('B2')] }],
    [{ voice: 1, staff: 1, notes: [h(undefined)] }, { voice: 2, staff: 2, notes: [e('E3'), e('B2'), e('E3'), e('B2')] }],
    [{ voice: 1, staff: 1, notes: [h(undefined)] }, lhPizz('B2', 'B2')],

    // ---- Section A1 (mm. 5–12) ----
    ...sectionABars(),

    // ---- Section A2: Sparkling Echo & Transition to B Minor (mm. 13–20) ----
    [{ voice: 1, staff: 1, notes: [e(undefined), s('G5'), s('E5'), e('B5'), e('A5')] }, lhPizz('E3', 'B2')],
    [{ voice: 1, staff: 1, notes: [e('G5'), e('F#5'), s('E5'), s('D#5'), e('E5')] }, lhPizz('D3', 'B2')],
    [{ voice: 1, staff: 1, notes: [s('C5'), s('E5'), s('A5'), s('G5'), e('F#5'), e('E5')] }, lhPizz('C3', 'A2')],
    [{ voice: 1, staff: 1, notes: [e('D#5'), e('F#5'), q('B4')] }, lhPizz('B2', 'F#2')],
    [{ voice: 1, staff: 1, notes: [e(undefined), s('B5'), s('G5'), e('F#5'), e('E5')] }, lhPizz('E3', 'G3')],
    [{ voice: 1, staff: 1, notes: [e('D#5'), e('F#5'), e('B5'), e('A5')] }, lhPizz('B2', 'D#3')],
    [{ voice: 1, staff: 1, notes: [e('G5'), e('F#5'), e('E5'), e('D#5')] }, lhPizz('E3', 'B2')],
    [{ voice: 1, staff: 1, notes: [q('E5'), q(undefined)] }, lhPizz('E2', 'E3')],

    // ---- Section B: Sweeping B Minor / G Major Middle Section (mm. 21–36) ----
    [{ voice: 1, staff: 1, notes: [e('B4'), e('D5'), e('F#5'), e('B5')] }, lhChordQ('B2', 'F#3', 'D3', 'F#3')],
    [{ voice: 1, staff: 1, notes: [e('A5'), e('G5'), e('F#5'), e('E5')] }, lhChordQ('E3', 'G3', 'C#3', 'G3')],
    [{ voice: 1, staff: 1, notes: [q('D5'), e('C#5'), e('B4')] }, lhChordQ('F#2', 'F#3', 'B2', 'D3')],
    [{ voice: 1, staff: 1, notes: [q('F#5'), q(undefined)] }, lhChordQ('F#2', 'C#3', 'F#2', 'E3')],
    [{ voice: 1, staff: 1, notes: [e('D5'), e('G5'), e('B5'), e('A5')] }, lhChordQ('G2', 'D3', 'B2', 'G3')],
    [{ voice: 1, staff: 1, notes: [e('G5'), e('F#5'), e('E5'), e('D5')] }, lhChordQ('C3', 'G3', 'A2', 'G3')],
    [{ voice: 1, staff: 1, notes: [e('C5'), e('B4'), e('A4'), e('G4')] }, lhChordQ('D3', 'F#3', 'D2', 'C3')],
    [{ voice: 1, staff: 1, notes: [q('F#4'), e('A4'), e('D5')] }, lhChordQ('D2', 'A2', 'D3', 'F#3')],
    // Chromatic climb back toward E minor
    [{ voice: 1, staff: 1, notes: [e('B4'), e('E5'), e('G5'), e('F#5')] }, lhChordQ('E2', 'E3', 'G2', 'E3')],
    [{ voice: 1, staff: 1, notes: [e('E5'), e('D#5'), e('E5'), e('G5')] }, lhChordQ('C3', 'G3', 'B2', 'G3')],
    [{ voice: 1, staff: 1, notes: [e('F#5'), e('E5'), e('D#5'), e('C#5')] }, lhChordQ('A2', 'F#3', 'B2', 'F#3')],
    [{ voice: 1, staff: 1, notes: [q('B4'), e('D#5'), e('F#5')] }, lhChordQ('B2', 'F#3', 'B2', 'A3')],
    [{ voice: 1, staff: 1, notes: [e('G5'), e('F#5'), e('E5'), e('D#5')] }, lhPizz('E3', 'B2')],
    [{ voice: 1, staff: 1, notes: [e('C5'), e('B4'), e('A4'), e('G4')] }, lhPizz('C3', 'A2')],
    [{ voice: 1, staff: 1, notes: [e('F#4'), e('A4'), e('B4'), e('D#5')] }, lhPizz('B2', 'F#2')],
    [{ voice: 1, staff: 1, notes: [q('F#5'), q(undefined)] }, lhChordQ('B2', 'D#3', 'B2', 'F#3')],

    // ---- Celesta Cadenza: Sparkling 16th-Note Waterfalls (mm. 37–44) ----
    [{ voice: 1, staff: 1, notes: [s('B5'), s('A5'), s('G5'), s('F#5'), s('E5'), s('D#5'), s('E5'), s('F#5')] }, { voice: 2, staff: 2, notes: [h('B2')] }],
    [{ voice: 1, staff: 1, notes: [s('G5'), s('F#5'), s('E5'), s('D#5'), s('C5'), s('B4'), s('A4'), s('G4')] }, { voice: 2, staff: 2, notes: [h('E2')] }],
    [{ voice: 1, staff: 1, notes: [s('F#5'), s('E5'), s('D#5'), s('C5'), s('B4'), s('A4'), s('G4'), s('F#4')] }, { voice: 2, staff: 2, notes: [h('A2')] }],
    [{ voice: 1, staff: 1, notes: [s('B4'), s('D#5'), s('F#5'), s('A5'), s('B5'), s('A5'), s('F#5'), s('D#5')] }, { voice: 2, staff: 2, notes: [h('B2')] }],
    [{ voice: 1, staff: 1, notes: [s('E6'), s('B5'), s('G5'), s('E5'), s('D#6'), s('B5'), s('F#5'), s('D#5')] }, { voice: 2, staff: 2, notes: [q('E2'), q('B2')] }],
    [{ voice: 1, staff: 1, notes: [s('E6'), s('C6'), s('A5'), s('E5'), s('D#6'), s('B5'), s('F#5'), s('D#5')] }, { voice: 2, staff: 2, notes: [q('C3'), q('B2')] }],
    [{ voice: 1, staff: 1, notes: [s('B5'), s('A5'), s('G5'), s('F#5'), s('E5'), s('D#5'), s('C5'), s('B4')] }, { voice: 2, staff: 2, notes: [h('B2')] }],
    [{ voice: 1, staff: 1, notes: [e('A4'), e('F#4'), q('B4')] }, lhPizz('B2', 'B2')],

    // ---- Section A3: Full Reprise (mm. 45–52) ----
    ...sectionABars(),

    // ---- Transition & Sparkling Coda (mm. 53–64) ----
    [{ voice: 1, staff: 1, notes: [e('G5'), e('F#5'), e('E5'), e('D#5')] }, lhPizz('C3', 'B2')],
    [{ voice: 1, staff: 1, notes: [e('E5'), e('B4'), e('C5'), e('A4')] }, lhPizz('E3', 'A2')],
    [{ voice: 1, staff: 1, notes: [e('B4'), e('E5'), e('D#5'), e('F#5')] }, lhPizz('B2', 'B2')],
    [{ voice: 1, staff: 1, notes: [e('G5'), e('E5'), q('B5')] }, lhPizz('E3', 'G3')],
    [{ voice: 1, staff: 1, notes: [s('E5'), s('G5'), s('B5'), s('E6'), e('B5'), e('G5')] }, lhPizz('E2', 'E3')],
    [{ voice: 1, staff: 1, notes: [s('D#5'), s('F#5'), s('B5'), s('D#6'), e('B5'), e('F#5')] }, lhPizz('B2', 'F#3')],
    [{ voice: 1, staff: 1, notes: [s('E5'), s('G5'), s('B5'), s('E6'), e('G5'), e('B5')] }, lhPizz('E2', 'E3')],
    [{ voice: 1, staff: 1, notes: [e('F#5'), e('D#5'), q('B4')] }, lhPizz('B2', 'B2')],
    [{ voice: 1, staff: 1, notes: [e('E5'), e(undefined), e('G5'), e(undefined)] }, lhPizz('E2', 'B2')],
    [{ voice: 1, staff: 1, notes: [e('B5'), e(undefined), e('G5'), e(undefined)] }, lhPizz('E3', 'B2')],
    [{ voice: 1, staff: 1, notes: [e('F#5'), e('D#5'), e('B5'), e('F#5')] }, lhPizz('B2', 'B2')],
    [
      {
        voice: 1,
        staff: 1,
        notes: [
          h('E5'),
          { pitch: 'G5', dur: 8, type: 'half', chord: true },
          { pitch: 'B5', dur: 8, type: 'half', chord: true },
          { pitch: 'E6', dur: 8, type: 'half', chord: true },
        ],
      },
      {
        voice: 2,
        staff: 2,
        notes: [
          h('E2'),
          { pitch: 'B2', dur: 8, type: 'half', chord: true },
          { pitch: 'E3', dur: 8, type: 'half', chord: true },
        ],
      },
    ],
  ];

  return buildHolidayGrandStaffXml({
    title: 'Dance of the Sugar Plum Fairy — Full Arrangement',
    composer: 'Pyotr Ilyich Tchaikovsky (1892)',
    fifths: 1, // E minor
    beats: 2,
    beatType: 4,
    divisions: 4,
    tempoBpm: 68,
    measures,
  });
}

/**
 * 4. J.S. Bach — Jesu, Joy of Man's Desiring (BWV 147) — Complete 3-Voice Chorale & Triplets (54 mm., G major, 3/4)
 * Opening Ritornello (8) + Chorale Stanza 1 (8) + Interlude (4) + Chorale Stanza 2 (8) +
 * Middle Episode (10) + Final Chorale Climax (8) + Closing Ritornello (8)
 * Divisions = 6 (triplet 8th=2, quarter=6, half=12, dotted-half=18)
 */
export function buildFullJesuJoyXml(): string {
  const q = (pitch: string | undefined): SimpleNote => ({ pitch, dur: 6, type: 'quarter' });
  const h = (pitch: string | undefined): SimpleNote => ({ pitch, dur: 12, type: 'half' });
  const hd = (pitch: string | undefined): SimpleNote => ({ pitch, dur: 18, type: 'half', dot: true });

  // Build 9 eighth-note triplets per 3/4 bar with explicit <tuplet start/stop> notations
  // and clean per-beat beaming so OSMD/VexFlow compresses every 3 eighths to exactly 1 beat.
  const tripBar = (p: Array<string | undefined>): SimpleNote[] => {
    const out: SimpleNote[] = [];
    for (let g = 0; g < p.length; g += 3) {
      const group = p.slice(g, g + 3);
      const pitchedIndices = group
        .map((pitch, idx) => (pitch ? idx : -1))
        .filter((idx) => idx >= 0);

      for (let i = 0; i < group.length; i++) {
        const pitch = group[i];
        let beam: 'begin' | 'continue' | 'end' | undefined;
        // Beam contiguous pitched notes within the triplet group (never beam rests)
        if (pitch && pitchedIndices.length >= 2) {
          const isContiguous =
            pitchedIndices[pitchedIndices.length - 1] - pitchedIndices[0] + 1 === pitchedIndices.length;
          if (isContiguous) {
            if (i === pitchedIndices[0]) beam = 'begin';
            else if (i === pitchedIndices[pitchedIndices.length - 1]) beam = 'end';
            else beam = 'continue';
          }
        }
        out.push({
          pitch,
          dur: 2,
          type: 'eighth',
          tuplet: {
            actual: 3,
            normal: 2,
            start: i === 0,
            stop: i === group.length - 1,
          },
          beam,
        });
      }
    }
    return out;
  };

  // Reusable 8-bar iconic triplet ritornello (Voice 2 = triplets, Voice 3 = walking bass)
  const ritornelloBars = (): MeasureVoiceSpec[][] => [
    [
      { voice: 1, staff: 1, notes: [hd(undefined)] },
      { voice: 2, staff: 1, notes: tripBar([undefined, 'G4', 'A4', 'B4', 'D5', 'C5', 'C5', 'E5', 'D5']) },
      { voice: 3, staff: 2, notes: [h('G3'), q('F#3')] },
    ],
    [
      { voice: 1, staff: 1, notes: [hd(undefined)] },
      { voice: 2, staff: 1, notes: tripBar(['D5', 'G5', 'F#5', 'G5', 'D5', 'B4', 'G4', 'A4', 'B4']) },
      { voice: 3, staff: 2, notes: [h('E3'), q('D3')] },
    ],
    [
      { voice: 1, staff: 1, notes: [hd(undefined)] },
      { voice: 2, staff: 1, notes: tripBar(['C5', 'D5', 'E5', 'D5', 'C5', 'B4', 'A4', 'B4', 'G4']) },
      { voice: 3, staff: 2, notes: [q('C3'), q('A2'), q('B2')] },
    ],
    [
      { voice: 1, staff: 1, notes: [hd(undefined)] },
      { voice: 2, staff: 1, notes: tripBar(['F#4', 'G4', 'A4', 'D4', 'F#4', 'A4', 'C5', 'B4', 'A4']) },
      { voice: 3, staff: 2, notes: [h('D3'), q('D2')] },
    ],
    [
      { voice: 1, staff: 1, notes: [hd(undefined)] },
      { voice: 2, staff: 1, notes: tripBar(['B4', 'G4', 'A4', 'B4', 'D5', 'C5', 'C5', 'E5', 'D5']) },
      { voice: 3, staff: 2, notes: [h('G2'), q('F#2')] },
    ],
    [
      { voice: 1, staff: 1, notes: [hd(undefined)] },
      { voice: 2, staff: 1, notes: tripBar(['D5', 'G5', 'F#5', 'G5', 'D5', 'B4', 'G4', 'A4', 'B4']) },
      { voice: 3, staff: 2, notes: [h('E2'), q('D2')] },
    ],
    [
      { voice: 1, staff: 1, notes: [hd(undefined)] },
      { voice: 2, staff: 1, notes: tripBar(['E4', 'G4', 'C5', 'B4', 'A4', 'G4', 'D4', 'G4', 'F#4']) },
      { voice: 3, staff: 2, notes: [q('C3'), q('D3'), q('D2')] },
    ],
    [
      { voice: 1, staff: 1, notes: [hd(undefined)] },
      { voice: 2, staff: 1, notes: tripBar(['G4', 'B4', 'D5', 'G5', 'D5', 'B4', 'G4', 'B4', 'D5']) },
      { voice: 3, staff: 2, notes: [hd('G2')] },
    ],
  ];

  // Reusable 8-bar Chorale Phrase (V1 = Chorale Melody, V2 = Inner Triplets, V3 = Bass)
  const choralePhrase = (finalCadenceToG: boolean): MeasureVoiceSpec[][] => [
    // "Je-su" (B4)
    [
      { voice: 1, staff: 1, notes: [hd('B4')] },
      { voice: 2, staff: 1, notes: tripBar(['G4', 'D4', 'G4', 'D4', 'G4', 'A4', 'G4', 'D4', 'G4']) },
      { voice: 3, staff: 2, notes: [h('G2'), q('G3')] },
    ],
    // "Joy of" (C5 - D5)
    [
      { voice: 1, staff: 1, notes: [h('C5'), q('D5')] },
      { voice: 2, staff: 1, notes: tripBar(['E4', 'G4', 'A4', 'G4', 'E4', 'G4', 'F#4', 'A4', 'B4']) },
      { voice: 3, staff: 2, notes: [h('C3'), q('B2')] },
    ],
    // "man's de-" (D5 - C5)
    [
      { voice: 1, staff: 1, notes: [h('D5'), q('C5')] },
      { voice: 2, staff: 1, notes: tripBar(['G4', 'B4', 'A4', 'G4', 'F#4', 'G4', 'E4', 'G4', 'A4']) },
      { voice: 3, staff: 2, notes: [h('B2'), q('A2')] },
    ],
    // "si-ring," (B4 - A4)
    [
      { voice: 1, staff: 1, notes: [h('B4'), q('A4')] },
      { voice: 2, staff: 1, notes: tripBar(['D4', 'G4', 'F#4', 'G4', 'D4', 'G4', 'D4', 'F#4', 'G4']) },
      { voice: 3, staff: 2, notes: [h('G2'), q('D3')] },
    ],
    // "Ho-ly" (G4)
    [
      { voice: 1, staff: 1, notes: [hd('G4')] },
      { voice: 2, staff: 1, notes: tripBar(['B3', 'D4', 'G4', 'D4', 'B3', 'D4', 'E4', 'D4', 'E4']) },
      { voice: 3, staff: 2, notes: [h('E2'), q('E3')] },
    ],
    // "wis-dom," (G4 - A4)
    [
      { voice: 1, staff: 1, notes: [h('G4'), q('A4')] },
      { voice: 2, staff: 1, notes: tripBar(['C4', 'E4', 'G4', 'E4', 'C4', 'E4', 'D4', 'F#4', 'A4']) },
      { voice: 3, staff: 2, notes: [h('C3'), q('D3')] },
    ],
    // "love most" (B4 - B4 or B4 - A4)
    [
      { voice: 1, staff: 1, notes: [h('B4'), q(finalCadenceToG ? 'A4' : 'B4')] },
      {
        voice: 2,
        staff: 1,
        notes: finalCadenceToG
          ? tripBar(['D4', 'G4', 'A4', 'G4', 'D4', 'G4', 'D4', 'F#4', 'D4'])
          : tripBar(['D4', 'G4', 'A4', 'G4', 'D4', 'G4', 'E4', 'G4', 'B4']),
      },
      { voice: 3, staff: 2, notes: finalCadenceToG ? [h('G2'), q('D3')] : [h('G2'), q('E3')] },
    ],
    // "bright!" (A4 half-cadence or G4 authentic cadence)
    [
      { voice: 1, staff: 1, notes: [hd(finalCadenceToG ? 'G4' : 'A4')] },
      {
        voice: 2,
        staff: 1,
        notes: finalCadenceToG
          ? tripBar(['B3', 'D4', 'G4', 'B4', 'G4', 'D4', 'B3', 'D4', 'G4'])
          : tripBar(['D4', 'F#4', 'A4', 'D4', 'F#4', 'A4', 'C5', 'B4', 'A4']),
      },
      { voice: 3, staff: 2, notes: [hd(finalCadenceToG ? 'G2' : 'D3')] },
    ],
  ];

  const measures: MeasureVoiceSpec[][] = [
    // ---- 1. Opening Ritornello (mm. 1–8) ----
    ...ritornelloBars(),

    // ---- 2. Chorale Phrase 1 (mm. 9–16, half cadence on D) ----
    ...choralePhrase(false),

    // ---- 3. Short Triplet Interlude (mm. 17–20) ----
    [
      { voice: 1, staff: 1, notes: [hd(undefined)] },
      { voice: 2, staff: 1, notes: tripBar(['B4', 'G4', 'A4', 'B4', 'D5', 'C5', 'C5', 'E5', 'D5']) },
      { voice: 3, staff: 2, notes: [h('G3'), q('F#3')] },
    ],
    [
      { voice: 1, staff: 1, notes: [hd(undefined)] },
      { voice: 2, staff: 1, notes: tripBar(['D5', 'G5', 'F#5', 'G5', 'D5', 'B4', 'G4', 'A4', 'B4']) },
      { voice: 3, staff: 2, notes: [h('E3'), q('D3')] },
    ],
    [
      { voice: 1, staff: 1, notes: [hd(undefined)] },
      { voice: 2, staff: 1, notes: tripBar(['C5', 'B4', 'A4', 'G4', 'F#4', 'E4', 'D4', 'G4', 'F#4']) },
      { voice: 3, staff: 2, notes: [q('C3'), q('D3'), q('D2')] },
    ],
    [
      { voice: 1, staff: 1, notes: [hd(undefined)] },
      { voice: 2, staff: 1, notes: tripBar(['G4', 'B4', 'D5', 'G5', 'D5', 'B4', 'G4', 'A4', 'B4']) },
      { voice: 3, staff: 2, notes: [hd('G2')] },
    ],

    // ---- 4. Chorale Phrase 2 (mm. 21–28, authentic cadence on G) ----
    ...choralePhrase(true),

    // ---- 5. Middle Episode: "Word of God..." (mm. 29–38, E minor / C / D7 colors) ----
    [
      { voice: 1, staff: 1, notes: [hd('D5')] },
      { voice: 2, staff: 1, notes: tripBar(['G4', 'B4', 'A4', 'B4', 'G4', 'B4', 'G4', 'B4', 'A4']) },
      { voice: 3, staff: 2, notes: [h('G2'), q('B2')] },
    ],
    [
      { voice: 1, staff: 1, notes: [h('D5'), q('C5')] },
      { voice: 2, staff: 1, notes: tripBar(['F#4', 'A4', 'B4', 'A4', 'F#4', 'A4', 'E4', 'G4', 'A4']) },
      { voice: 3, staff: 2, notes: [h('D3'), q('E3')] },
    ],
    [
      { voice: 1, staff: 1, notes: [h('B4'), q('C5')] },
      { voice: 2, staff: 1, notes: tripBar(['E4', 'G4', 'F#4', 'G4', 'E4', 'G4', 'E4', 'A4', 'G4']) },
      { voice: 3, staff: 2, notes: [h('E2'), q('A2')] },
    ],
    [
      { voice: 1, staff: 1, notes: [hd('D5')] },
      { voice: 2, staff: 1, notes: tripBar(['F#4', 'A4', 'G4', 'A4', 'F#4', 'A4', 'F#4', 'A4', 'C5']) },
      { voice: 3, staff: 2, notes: [h('D3'), q('F#3')] },
    ],
    [
      { voice: 1, staff: 1, notes: [h('C5'), q('B4')] },
      { voice: 2, staff: 1, notes: tripBar(['E4', 'G4', 'A4', 'G4', 'E4', 'G4', 'D4', 'G4', 'F#4']) },
      { voice: 3, staff: 2, notes: [h('G3'), q('G2')] },
    ],
    [
      { voice: 1, staff: 1, notes: [h('A4'), q('G4')] },
      { voice: 2, staff: 1, notes: tripBar(['C4', 'E4', 'F#4', 'E4', 'C4', 'E4', 'B3', 'E4', 'G4']) },
      { voice: 3, staff: 2, notes: [h('C3'), q('E2')] },
    ],
    [
      { voice: 1, staff: 1, notes: [h('F#4'), q('G4')] },
      { voice: 2, staff: 1, notes: tripBar(['A3', 'D4', 'E4', 'D4', 'A3', 'D4', 'B3', 'D4', 'G4']) },
      { voice: 3, staff: 2, notes: [h('D2'), q('G2')] },
    ],
    [
      { voice: 1, staff: 1, notes: [hd('A4')] },
      { voice: 2, staff: 1, notes: tripBar(['D4', 'F#4', 'G4', 'F#4', 'D4', 'F#4', 'D4', 'F#4', 'A4']) },
      { voice: 3, staff: 2, notes: [h('D3'), q('D2')] },
    ],
    // 2-bar bridge back to final chorale
    [
      { voice: 1, staff: 1, notes: [hd(undefined)] },
      { voice: 2, staff: 1, notes: tripBar(['B4', 'C5', 'D5', 'E5', 'D5', 'C5', 'B4', 'A4', 'G4']) },
      { voice: 3, staff: 2, notes: [q('G2'), q('C3'), q('G2')] },
    ],
    [
      { voice: 1, staff: 1, notes: [hd(undefined)] },
      { voice: 2, staff: 1, notes: tripBar(['F#4', 'G4', 'A4', 'D4', 'F#4', 'A4', 'C5', 'B4', 'A4']) },
      { voice: 3, staff: 2, notes: [h('D3'), q('D2')] },
    ],

    // ---- 6. Final Chorale Climax (mm. 39–46, authentic cadence on G) ----
    ...choralePhrase(true),

    // ---- 7. Closing Ritornello (mm. 47–53) + Final G Major Chord (m. 54) ----
    ...ritornelloBars().slice(0, 7),
    [
      {
        voice: 1,
        staff: 1,
        notes: [
          hd('G4'),
          { pitch: 'B4', dur: 18, type: 'half', dot: true, chord: true },
          { pitch: 'D5', dur: 18, type: 'half', dot: true, chord: true },
          { pitch: 'G5', dur: 18, type: 'half', dot: true, chord: true },
        ],
      },
      { voice: 2, staff: 1, notes: [hd(undefined)] },
      {
        voice: 3,
        staff: 2,
        notes: [
          hd('G2'),
          { pitch: 'D3', dur: 18, type: 'half', dot: true, chord: true },
          { pitch: 'G3', dur: 18, type: 'half', dot: true, chord: true },
        ],
      },
    ],
  ];

  return buildHolidayGrandStaffXml({
    title: "Jesu, Joy of Man's Desiring (BWV 147) — Complete 3-Voice Arrangement",
    composer: 'Johann Sebastian Bach',
    fifths: 1, // G major
    beats: 3,
    beatType: 4,
    divisions: 6,
    tempoBpm: 64,
    measures,
  });
}
