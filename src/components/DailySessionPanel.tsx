import React, { useMemo, useState } from 'react';
import { Calendar, Clock, Flame, Play, Sparkles } from 'lucide-react';
import {
  DailyDurationMinutes,
  DailySessionBlock,
  DailySessionStats,
  buildDailySessionPlan,
} from '../engine/dailySessionStore';

interface DailySessionPanelProps {
  pieceTitle: string;
  keyLabel: string;
  repertoireHint: string;
  stats: DailySessionStats;
  isSessionActive: boolean;
  onStartSession: (minutes: DailyDurationMinutes, blocks: DailySessionBlock[]) => void;
}

export const DailySessionPanel: React.FC<DailySessionPanelProps> = ({
  pieceTitle,
  keyLabel,
  repertoireHint,
  stats,
  isSessionActive,
  onStartSession,
}) => {
  const [minutes, setMinutes] = useState<DailyDurationMinutes>(10);

  const blocks = useMemo(
    () =>
      buildDailySessionPlan({
        minutes,
        pieceTitle,
        keyLabel,
        repertoireHint,
      }),
    [minutes, pieceTitle, keyLabel, repertoireHint],
  );

  return (
    <div className="daily-panel-wrap">
      <div className="flash-drill-toolbar">
        <div className="segmented">
          {([5, 10, 15] as const).map((m) => (
            <button
              key={m}
              type="button"
              className={minutes === m ? 'active' : ''}
              onClick={() => setMinutes(m)}
            >
              {m} Min
            </button>
          ))}
        </div>

        <div className="flash-stats-row">
          <span className="stat-chip daily-streak-chip">
            <Flame size={12} /> Streak: <strong>{stats.dailyStreak}d</strong>
          </span>
          <span className="stat-chip">
            <Clock size={12} /> Today: <strong>{stats.todayMinutes} min</strong>
          </span>
          <span className="stat-chip">
            <Calendar size={12} /> Total: <strong>{stats.totalSessions}</strong>
          </span>
        </div>

        <button
          type="button"
          className="btn btn-primary"
          onClick={() => onStartSession(minutes, blocks)}
        >
          <Play size={14} />{' '}
          {isSessionActive ? `Restart ${minutes}-Min Session` : `Start ${minutes}-Min Guided Session`}
        </button>
      </div>

      <div className="daily-blocks-grid">
        {blocks.map((b, idx) => (
          <div key={b.id} className="daily-block-card">
            <div className="daily-block-top">
              <span className="daily-block-num">
                <Sparkles size={11} /> Step {idx + 1}
              </span>
              <span className="daily-block-dur">{Math.round(b.durationSec / 60)} min</span>
            </div>
            <strong>{b.title}</strong>
            <span className="muted small">{b.subtitle}</span>
          </div>
        ))}
      </div>
    </div>
  );
};
