export type DailyDurationMinutes = 5 | 10 | 15;

export type DailyBlockKind = 'warmup' | 'flash' | 'sightread' | 'repertoire';

export interface DailySessionBlock {
  id: string;
  kind: DailyBlockKind;
  title: string;
  subtitle: string;
  durationSec: number;
}

export interface DailySessionStats {
  dailyStreak: number;
  lastSessionDate: string | null; // YYYY-MM-DD local date
  todayDate: string;
  todayMinutes: number;
  totalSessions: number;
}

const STORAGE_KEY = 'clavierlab_daily_session_v1';

export function localDateStamp(nowMs: number = Date.now()): string {
  const d = new Date(nowMs);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function dayDiff(dateA: string, dateB: string): number {
  const [ya, ma, da] = dateA.split('-').map(Number);
  const [yb, mb, db] = dateB.split('-').map(Number);
  const ta = Date.UTC(ya, ma - 1, da);
  const tb = Date.UTC(yb, mb - 1, db);
  return Math.round((tb - ta) / 86_400_000);
}

export function loadDailySessionStats(nowMs: number = Date.now()): DailySessionStats {
  const today = localDateStamp(nowMs);
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<DailySessionStats>;
      const lastDate = typeof parsed.lastSessionDate === 'string' ? parsed.lastSessionDate : null;
      const diff = lastDate ? dayDiff(lastDate, today) : 999;
      return {
        dailyStreak:
          typeof parsed.dailyStreak === 'number' && diff <= 1 ? parsed.dailyStreak : 0,
        lastSessionDate: lastDate,
        todayDate: today,
        todayMinutes:
          parsed.todayDate === today && typeof parsed.todayMinutes === 'number'
            ? parsed.todayMinutes
            : 0,
        totalSessions: typeof parsed.totalSessions === 'number' ? parsed.totalSessions : 0,
      };
    }
  } catch {
    // ignore
  }
  return {
    dailyStreak: 0,
    lastSessionDate: null,
    todayDate: today,
    todayMinutes: 0,
    totalSessions: 0,
  };
}

/**
 * Pure state transition when completing a daily session (or adding practiced minutes).
 * Increments streak on consecutive days, preserves streak on same-day extra sessions,
 * and resets to 1 after a gap of >= 2 days.
 */
export function applyCompletedDailySession(
  prev: DailySessionStats,
  addedMinutes: number,
  nowMs: number = Date.now(),
): DailySessionStats {
  const today = localDateStamp(nowMs);
  let nextStreak = prev.dailyStreak;
  if (!prev.lastSessionDate) {
    nextStreak = 1;
  } else {
    const diff = dayDiff(prev.lastSessionDate, today);
    if (diff === 0) {
      nextStreak = Math.max(1, prev.dailyStreak);
    } else if (diff === 1) {
      nextStreak = prev.dailyStreak + 1;
    } else {
      nextStreak = 1;
    }
  }

  const nextTodayMinutes =
    prev.todayDate === today ? prev.todayMinutes + addedMinutes : addedMinutes;

  return {
    dailyStreak: nextStreak,
    lastSessionDate: today,
    todayDate: today,
    todayMinutes: Math.round(nextTodayMinutes),
    totalSessions: prev.totalSessions + 1,
  };
}

export function saveDailySessionStats(stats: DailySessionStats): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(stats));
  } catch {
    // ignore
  }
}

/**
 * Builds a structured 5, 10, or 15-minute balanced piano workout tailored to the active piece.
 */
export function buildDailySessionPlan(opts: {
  minutes: DailyDurationMinutes;
  pieceTitle: string;
  keyLabel: string;
  repertoireHint: string;
}): DailySessionBlock[] {
  const allocations: Record<DailyDurationMinutes, [number, number, number, number]> = {
    5: [60, 60, 60, 120],
    10: [120, 120, 120, 240],
    15: [180, 180, 180, 360],
  };
  const [wuSec, flSec, srSec, repSec] = allocations[opts.minutes];

  return [
    {
      id: 'block_warmup',
      kind: 'warmup',
      title: `Key Warm-Up (${opts.keyLabel})`,
      subtitle: 'Scale, arpeggio & I–IV–V7–I cadence in your piece’s key',
      durationSec: wuSec,
    },
    {
      id: 'block_flash',
      kind: 'flash',
      title: 'Staff Speed & Ear Flash Drills',
      subtitle: 'Bass clef / ledger lines + key signatures on your QX61',
      durationSec: flSec,
    },
    {
      id: 'block_sightread',
      kind: 'sightread',
      title: 'Unseen Sight-Reading',
      subtitle: 'Read 1–2 fresh generated pieces smoothly without stopping',
      durationSec: srSec,
    },
    {
      id: 'block_repertoire',
      kind: 'repertoire',
      title: `Repertoire Focus: ${opts.pieceTitle}`,
      subtitle: opts.repertoireHint,
      durationSec: repSec,
    },
  ];
}
