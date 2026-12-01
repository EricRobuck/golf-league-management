import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { getLeagueDay, getPlayers, patchPlayer, updateLeagueDayTeams } from '../api';
import { useCurrentPlayer } from '../context/CurrentPlayerContext';
import { useAdminUnlock } from '../context/AdminUnlockContext';
import { LeagueDay, SelectedPlayer, Team } from '../types';
import { applyTargetAdjustments } from '../utils/scoreSave';
import { playerLabel } from '../utils/playerName';

export default function EnterScoresPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { currentPlayer, players } = useCurrentPlayer();
  const { isUnlocked } = useAdminUnlock();
  const isAdmin = (currentPlayer?.isAdmin ?? false) && isUnlocked;
  const [leagueDay, setLeagueDay] = useState<LeagueDay | null>(null);
  const [scores, setScores] = useState<Record<string, { front: string; back: string }>>({});
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!id) return;
    getLeagueDay(id)
      .then((day) => setLeagueDay(day))
      .catch(() => setError('Unable to load league day.'));
  }, [id]);

  const myTeam = useMemo(() => {
    if (!leagueDay || !currentPlayer) return null;
    return leagueDay.teams.find((team) => team.players.some((entry) => entry.playerId === currentPlayer.id)) ?? null;
  }, [leagueDay, currentPlayer]);

  // Once any score on the team has been saved, the team's entry is locked
  // for everyone but an admin — no re-editing after the round is in.
  const isLocked = useMemo(
    () => Boolean(myTeam && !isAdmin && myTeam.players.some((entry) => entry.targetAdjusted)),
    [myTeam, isAdmin]
  );

  useEffect(() => {
    if (!myTeam) return;
    setScores((current) => {
      const next = { ...current };
      for (const entry of myTeam.players) {
        if (next[entry.playerId]) continue;
        next[entry.playerId] = {
          front: entry.frontScore !== undefined ? String(entry.frontScore) : '',
          back: entry.backScore !== undefined ? String(entry.backScore) : '',
        };
      }
      return next;
    });
  }, [myTeam]);

  const handleScoreChange = (playerId: string, field: 'front' | 'back', value: string) => {
    setScores((current) => ({
      ...current,
      [playerId]: { ...current[playerId], [field]: value },
    }));
  };

  const handleSave = async () => {
    if (!id || !leagueDay || !myTeam || isLocked) return;

    const parsed: Record<string, { front?: number; back?: number }> = {};
    for (const entry of myTeam.players) {
      const value = scores[entry.playerId] ?? { front: '', back: '' };
      const front = value.front === '' ? undefined : Number(value.front);
      const back = value.back === '' ? undefined : Number(value.back);
      if (front !== undefined && (!Number.isInteger(front) || front < 0)) {
        setError('Scores must be non-negative whole numbers.');
        return;
      }
      if (back !== undefined && (!Number.isInteger(back) || back < 0)) {
        setError('Scores must be non-negative whole numbers.');
        return;
      }
      parsed[entry.playerId] = { front, back };
    }

    setSaving(true);
    setError(null);
    try {
      // Start from the round and targets as they are right now, not as they
      // were when this page opened — see utils/scoreSave.ts.
      const [freshDay, freshPlayers] = await Promise.all([getLeagueDay(id), getPlayers()]);
      const freshTeam = freshDay.teams.find((team) => team.players.some((entry) => entry.playerId === currentPlayer?.id));
      if (!freshTeam) {
        setLeagueDay(freshDay);
        setError('Your team changed since this page was opened. Check the scores and save again.');
        return;
      }
      if (!isAdmin && freshTeam.players.some((entry) => entry.targetAdjusted)) {
        setLeagueDay(freshDay);
        setError('Scores have already been saved for this team. Ask an admin to make changes.');
        return;
      }

      const withScores: Team = {
        ...freshTeam,
        players: freshTeam.players.map((entry): SelectedPlayer => {
          const typed = parsed[entry.playerId];
          return typed ? { ...entry, frontScore: typed.front, backScore: typed.back } : entry;
        }),
      };
      const { team: savedTeam, patches } = applyTargetAdjustments(withScores, freshPlayers);
      const updatedTeams: Team[] = freshDay.teams.map((team) => (team.teamNumber === savedTeam.teamNumber ? savedTeam : team));

      await updateLeagueDayTeams(id, updatedTeams, isAdmin);
      await Promise.all(patches.map(({ playerId, ...patch }) => patchPlayer(playerId, patch)));

      navigate('/profile');
    } catch (err: any) {
      if (err.response?.status === 409) {
        // Someone else's save for this team landed first — pull the current
        // state so the form locks instead of leaving a stale, still-editable
        // form the next click would just fail against again.
        setError(err.response.data?.message ?? 'Scores have already been saved for this team.');
        getLeagueDay(id)
          .then((day) => setLeagueDay(day))
          .catch(() => {});
      } else {
        setError('Unable to save scores.');
      }
    } finally {
      setSaving(false);
    }
  };

  if (!leagueDay) {
    return (
      <div className="page-card">
        <p>Loading...</p>
      </div>
    );
  }

  if (!myTeam) {
    return (
      <div className="page-card">
        <h2 className="section-title">Enter Scores</h2>
        <p className="empty-state">You're not on a team for this round.</p>
      </div>
    );
  }

  return (
    <div className="page-card">
      <h2 className="section-title">Enter Scores — Team {myTeam.teamNumber}</h2>
      {error && <div className="alert">{error}</div>}
      {isLocked && (
        <p className="hint-note">Scores have already been saved for this round — ask an admin to make changes.</p>
      )}

      <div className="form-grid">
        {myTeam.players.map((entry) => {
          const player = players.find((p) => p.id === entry.playerId);
          const label = player ? playerLabel(player) : entry.playerId;
          const value = scores[entry.playerId] ?? { front: '', back: '' };
          return (
            <div key={entry.playerId} className="panel" style={{ padding: '1.1rem 1.25rem' }}>
              <div className="player-name" style={{ marginBottom: '0.75rem', fontSize: '1.1rem' }}>
                {label}
                {player?.id === currentPlayer?.id ? ' (You)' : ''}
                {entry.playingForPoints && (
                  <span className="meta-chip" style={{ marginLeft: '0.5rem' }}>
                    Playing for Points
                  </span>
                )}
              </div>
              <div style={{ display: 'flex', gap: '1rem', flexWrap: 'wrap' }}>
                <div className="form-field" style={{ flex: '1 1 140px' }}>
                  <label>Front Score</label>
                  <input
                    type="number"
                    min="0"
                    value={value.front}
                    disabled={isLocked}
                    onChange={(event) => handleScoreChange(entry.playerId, 'front', event.target.value)}
                  />
                </div>
                <div className="form-field" style={{ flex: '1 1 140px' }}>
                  <label>Back Score</label>
                  <input
                    type="number"
                    min="0"
                    value={value.back}
                    disabled={isLocked}
                    onChange={(event) => handleScoreChange(entry.playerId, 'back', event.target.value)}
                  />
                </div>
              </div>
            </div>
          );
        })}
      </div>

      <div style={{ marginTop: '1.25rem' }}>
        <button className="button" onClick={handleSave} disabled={saving || isLocked}>
          {saving ? 'Saving...' : 'Save'}
        </button>
      </div>
    </div>
  );
}
