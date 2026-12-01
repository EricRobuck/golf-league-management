import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { addLeagueDayPlayer, getLeagueDay, getPlayers, patchPlayer, updateLeagueDayTeams } from '../api';
import { LeagueDay, Player, SelectedPlayer, Team } from '../types';
import { applyTargetAdjustments, withLatestScores } from '../utils/scoreSave';
import { isActivePlayer, playerLabel } from '../utils/playerName';
import { planLateEntry } from '../utils/lateEntry';
import { useCurrentPlayer } from '../context/CurrentPlayerContext';
import DailyMessageEditor from '../components/DailyMessageEditor';
import ClosestToPinEditor from '../components/ClosestToPinEditor';

function findPlayer(players: Player[], playerId: string) {
  return players.find((player) => player.id === playerId);
}

function normalizeTeams(teams: Team[]) {
  return teams.map((team, index) => ({ ...team, teamNumber: index + 1 }));
}

function teamTotals(team: Team, players: Player[]) {
  const totals = team.players
    .filter((entry) => !entry.playingForPoints)
    .reduce(
      (acc, entry) => {
        const player = findPlayer(players, entry.playerId);
        return {
          front: acc.front + (player?.frontTarget ?? 0),
          back: acc.back + (player?.backTarget ?? 0),
        };
      },
      { front: 0, back: 0 }
    );
  return { ...totals, total: totals.front + totals.back };
}

function escortLabel(entry: SelectedPlayer, players: Player[]) {
  if (!entry.escortId) return null;
  const escort = findPlayer(players, entry.escortId);
  return escort ? playerLabel(escort) : null;
}

export default function GeneratedTeamsPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { currentPlayer } = useCurrentPlayer();
  const [leagueDay, setLeagueDay] = useState<LeagueDay | null>(null);
  const [players, setPlayers] = useState<Player[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [dirtyTeams, setDirtyTeams] = useState<Set<number>>(new Set());
  const [savingTeam, setSavingTeam] = useState<number | null>(null);
  const [savedTeam, setSavedTeam] = useState<number | null>(null);
  const [swapSelection, setSwapSelection] = useState<string[]>([]);
  const [swapping, setSwapping] = useState(false);
  const [showLateGolferPanel, setShowLateGolferPanel] = useState(false);
  const [lateGolferSearch, setLateGolferSearch] = useState('');
  const [addingLateGolferId, setAddingLateGolferId] = useState<string | null>(null);
  const [showPointsPanel, setShowPointsPanel] = useState(false);
  const [pointsPlayerId, setPointsPlayerId] = useState('');
  const [escortPlayerId, setEscortPlayerId] = useState('');
  const [addingPointsPlayer, setAddingPointsPlayer] = useState(false);
  // `${playerId}|frontScore` / `|backScore` for score boxes the admin has typed
  // in since the last save — those win over whatever is on the server.
  const [editedScores, setEditedScores] = useState<Set<string>>(new Set());
  const isEdited = (playerId: string, field: 'frontScore' | 'backScore') => editedScores.has(`${playerId}|${field}`);

  useEffect(() => {
    if (!id) return;
    getLeagueDay(id)
      .then(setLeagueDay)
      .catch(() => setError('Unable to load league day.'));
    getPlayers()
      .then(setPlayers)
      .catch(() => setError('Unable to load players.'));
  }, [id]);

  const selectedPlayers = useMemo(() => leagueDay?.selectedPlayers ?? [], [leagueDay]);
  const teams = useMemo(() => leagueDay?.teams ?? [], [leagueDay]);

  const availableForLateEntry = useMemo(() => {
    const query = lateGolferSearch.trim().toLowerCase();
    return players
      .filter(isActivePlayer)
      .filter((player) => !selectedPlayers.some((entry) => entry.playerId === player.id))
      .filter((player) => !query || playerLabel(player).toLowerCase().includes(query))
      .sort((a, b) => playerLabel(a).localeCompare(playerLabel(b)));
  }, [players, selectedPlayers, lateGolferSearch]);

  const handleAddLateGolfer = async (playerId: string) => {
    if (!id || !leagueDay) return;
    const player = players.find((p) => p.id === playerId);
    const name = player ? playerLabel(player) : 'this golfer';
    const nextSelectionOrder = leagueDay.selectedPlayers.length + 1;
    const plan = planLateEntry(teams, { playerId, selectionOrder: nextSelectionOrder });
    const confirmMessage = plan.createdNewTeam
      ? `Add ${name} as a late entry on a new Team ${plan.targetTeamNumber}?`
      : `Add ${name} as a late entry to Team ${plan.targetTeamNumber}?`;
    if (!window.confirm(confirmMessage)) return;

    setAddingLateGolferId(playerId);
    setError(null);
    try {
      const freshDay = await getLeagueDay(id);
      const updatedSelectedPlayers = await addLeagueDayPlayer(id, playerId);
      // Re-plan on top of scores saved from phones since this page loaded.
      const freshPlan = planLateEntry(withLatestScores(teams, freshDay.teams, isEdited), {
        playerId,
        selectionOrder: nextSelectionOrder,
      });
      const normalized = normalizeTeams(freshPlan.teams);
      await updateLeagueDayTeams(id, normalized, currentPlayer?.isAdmin ?? false);
      setLeagueDay((current) =>
        current ? { ...current, selectedPlayers: updatedSelectedPlayers, teams: normalized } : current
      );
      setLateGolferSearch('');
    } catch (error: any) {
      setError(error.response?.data?.message ?? 'Unable to add late golfer.');
    } finally {
      setAddingLateGolferId(null);
    }
  };

  // Only golfers currently on a threesome can escort a points player — pairing
  // onto a team that's already a foursome would leave no way to tell which
  // three of the resulting five players are supposed to count.
  const eligibleEscorts = useMemo(() => {
    const result: { player: Player; teamNumber: number }[] = [];
    for (const team of teams) {
      if (team.players.length !== 3) continue;
      for (const entry of team.players) {
        const player = findPlayer(players, entry.playerId);
        if (player) result.push({ player, teamNumber: team.teamNumber });
      }
    }
    return result.sort((a, b) => playerLabel(a.player).localeCompare(playerLabel(b.player)));
  }, [teams, players]);

  const handleAddPointsPlayer = async () => {
    if (!id || !leagueDay || !pointsPlayerId || !escortPlayerId) return;
    const escort = eligibleEscorts.find((entry) => entry.player.id === escortPlayerId);
    if (!escort) {
      setError('Choose an escort who is currently on a threesome.');
      return;
    }
    const escortTeam = teams.find((team) => team.teamNumber === escort.teamNumber);
    if (!escortTeam || escortTeam.players.length !== 3) {
      setError('That escort is no longer on a threesome — pick another escort.');
      return;
    }

    const pointsPlayer = players.find((p) => p.id === pointsPlayerId);
    const name = pointsPlayer ? playerLabel(pointsPlayer) : 'this golfer';
    const confirmMessage = `Add ${name} to Team ${escort.teamNumber} playing for points, paired with ${playerLabel(
      escort.player
    )}? Their score will not count toward the team.`;
    if (!window.confirm(confirmMessage)) return;

    setAddingPointsPlayer(true);
    setError(null);
    try {
      const freshDay = await getLeagueDay(id);
      const updatedSelectedPlayers = await addLeagueDayPlayer(id, pointsPlayerId);
      const nextSelectionOrder = leagueDay.selectedPlayers.length + 1;
      const updatedTeams = withLatestScores(teams, freshDay.teams, isEdited).map((team) => {
        if (team.teamNumber !== escort.teamNumber) return team;
        return {
          ...team,
          players: [
            ...team.players,
            {
              playerId: pointsPlayerId,
              selectionOrder: nextSelectionOrder,
              playingForPoints: true,
              escortId: escortPlayerId,
            },
          ],
        };
      });
      const normalized = normalizeTeams(updatedTeams);
      await updateLeagueDayTeams(id, normalized, currentPlayer?.isAdmin ?? false);
      setLeagueDay((current) =>
        current ? { ...current, selectedPlayers: updatedSelectedPlayers, teams: normalized } : current
      );
      setPointsPlayerId('');
      setEscortPlayerId('');
    } catch (error: any) {
      setError(error.response?.data?.message ?? 'Unable to add points player.');
    } finally {
      setAddingPointsPlayer(false);
    }
  };

  const updateLocalTeams = (updatedTeams: Team[], changedTeamNumber: number) => {
    setLeagueDay((current) => (current ? { ...current, teams: normalizeTeams(updatedTeams) } : current));
    setDirtyTeams((current) => new Set(current).add(changedTeamNumber));
    setSavedTeam((current) => (current === changedTeamNumber ? null : current));
  };

  const removePlayerFromTeam = (teamIndex: number, playerIndex: number) => {
    if (!leagueDay) return;
    const updatedTeams = [...teams];
    const sourceTeam = { ...updatedTeams[teamIndex], players: [...updatedTeams[teamIndex].players] };
    sourceTeam.players.splice(playerIndex, 1);
    updatedTeams[teamIndex] = sourceTeam;
    updateLocalTeams(updatedTeams, sourceTeam.teamNumber);
  };

  const handleScoreChange = (teamIndex: number, playerIndex: number, field: 'frontScore' | 'backScore', value: string) => {
    if (!leagueDay) return;
    const updatedTeams = [...teams];
    const team = { ...updatedTeams[teamIndex], players: [...updatedTeams[teamIndex].players] };
    const entry = { ...team.players[playerIndex], [field]: value === '' ? undefined : Number(value) };
    team.players[playerIndex] = entry;
    setEditedScores((current) => new Set(current).add(`${entry.playerId}|${field}`));
    updatedTeams[teamIndex] = team;
    updateLocalTeams(updatedTeams, team.teamNumber);
  };

  const handleSaveTeam = async (teamNumber: number) => {
    if (!id || !leagueDay) return;
    const targetTeam = teams.find((team) => team.teamNumber === teamNumber);
    if (!targetTeam) return;

    for (const entry of targetTeam.players) {
      for (const value of [entry.frontScore, entry.backScore]) {
        if (value !== undefined && (!Number.isInteger(value) || value < 0)) {
          setError('Scores must be non-negative whole numbers.');
          return;
        }
      }
    }

    setSavingTeam(teamNumber);
    setError(null);
    try {
      // Golfers may have saved from their phones since this page loaded, so
      // start from the server's current round and targets (utils/scoreSave.ts).
      // This team keeps the admin's layout; a score box the admin typed in
      // wins, every other score comes from the fresh copy. Other teams are
      // written back exactly as the server has them.
      const [freshDay, freshPlayers] = await Promise.all([getLeagueDay(id), getPlayers()]);
      const [merged] = withLatestScores([targetTeam], freshDay.teams, isEdited);
      const { team: savedTeam, patches } = applyTargetAdjustments(merged, freshPlayers);
      if (!freshDay.teams.some((team) => team.teamNumber === teamNumber)) {
        throw new Error('missing team');
      }
      const updatedTeams = freshDay.teams.map((team) => (team.teamNumber === teamNumber ? savedTeam : team));

      await updateLeagueDayTeams(id, updatedTeams, currentPlayer?.isAdmin ?? false);
      await Promise.all(patches.map(({ playerId, ...patch }) => patchPlayer(playerId, patch)));

      // Show the fresh copy, but keep unsaved edits on any other team.
      setLeagueDay((current) =>
        current
          ? {
              ...freshDay,
              teams: updatedTeams.map((team) =>
                team.teamNumber !== teamNumber && dirtyTeams.has(team.teamNumber)
                  ? current.teams.find((t) => t.teamNumber === team.teamNumber) ?? team
                  : team
              ),
            }
          : current
      );
      setPlayers(
        freshPlayers.map((player) => {
          const patch = patches.find((p) => p.playerId === player.id);
          return patch ? { ...player, ...patch } : player;
        })
      );
      setEditedScores((current) => {
        const next = new Set(current);
        for (const entry of targetTeam.players) {
          next.delete(`${entry.playerId}|frontScore`);
          next.delete(`${entry.playerId}|backScore`);
        }
        return next;
      });
      setDirtyTeams((current) => {
        const next = new Set(current);
        next.delete(teamNumber);
        return next;
      });
      setSavedTeam(teamNumber);
    } catch (_error) {
      setError('Unable to save.');
    } finally {
      setSavingTeam(null);
    }
  };

  const toggleSwapSelection = (playerId: string) => {
    setSwapSelection((current) => {
      if (current.includes(playerId)) return current.filter((pid) => pid !== playerId);
      if (current.length >= 2) return [current[1], playerId];
      return [...current, playerId];
    });
  };

  const handleSwap = async () => {
    if (!id || !leagueDay || swapSelection.length !== 2) return;
    const [idA, idB] = swapSelection;

    const locate = (playerId: string) => {
      for (let ti = 0; ti < teams.length; ti += 1) {
        const pi = teams[ti].players.findIndex((entry) => entry.playerId === playerId);
        if (pi !== -1) return { ti, pi };
      }
      return null;
    };
    const locA = locate(idA);
    const locB = locate(idB);
    if (!locA || !locB) {
      setSwapSelection([]);
      return;
    }
    if (locA.ti === locB.ti) {
      setError('Select two golfers on different teams to swap them.');
      return;
    }

    setSwapping(true);
    setError(null);
    try {
      // Carry over scores saved from phones since this page loaded.
      const freshDay = await getLeagueDay(id);
      const updatedTeams = withLatestScores(teams, freshDay.teams, isEdited).map((team) => ({ ...team, players: [...team.players] }));
      const entryA = updatedTeams[locA.ti].players[locA.pi];
      const entryB = updatedTeams[locB.ti].players[locB.pi];
      updatedTeams[locA.ti].players[locA.pi] = entryB;
      updatedTeams[locB.ti].players[locB.pi] = entryA;
      const normalized = normalizeTeams(updatedTeams);
      await updateLeagueDayTeams(id, normalized, currentPlayer?.isAdmin ?? false);
      setLeagueDay((current) => (current ? { ...current, teams: normalized } : current));
      setDirtyTeams((current) => {
        const next = new Set(current);
        next.delete(updatedTeams[locA.ti].teamNumber);
        next.delete(updatedTeams[locB.ti].teamNumber);
        return next;
      });
      setSwapSelection([]);
    } catch (_error) {
      setError('Unable to swap players.');
    } finally {
      setSwapping(false);
    }
  };

  const canPrint = () => teams.length > 0;

  if (!leagueDay) {
    return (
      <div className="page-card">
        <p>Loading...</p>
      </div>
    );
  }

  return (
    <div className="page-card generated-teams-page">
      {error && <div className="alert">{error}</div>}
      <DailyMessageEditor date={leagueDay.date} />
      <ClosestToPinEditor leagueDay={leagueDay} onUpdate={setLeagueDay} />
      <div className="page-toolbar">
        <button className="button secondary" onClick={() => navigate(`/league-days/${id}/select`)}>
          Role Call
        </button>
        <button className="button secondary" onClick={() => window.print()} disabled={!canPrint()}>
          Print Teams
        </button>
        <Link className="button secondary" to={`/league-days/${id}/scores`}>
          View Team Scores
        </Link>
        <Link className="button secondary" to="/players/add">
          Add Golfer
        </Link>
        <button
          className="button secondary"
          onClick={() => setShowLateGolferPanel((current) => !current)}
          disabled={teams.length === 0}
          title={teams.length === 0 ? 'Generate teams first' : 'Add an existing golfer to today’s round'}
        >
          Late Golfer
        </button>
        <button
          className="button secondary"
          onClick={() => setShowPointsPanel((current) => !current)}
          disabled={eligibleEscorts.length === 0}
          title={
            eligibleEscorts.length === 0
              ? 'Need a team with exactly 3 players to pair a points player with'
              : 'Add a golfer playing to establish their points'
          }
        >
          Playing for Points
        </button>
      </div>
      {showLateGolferPanel && (
        <div className="page-card" style={{ marginBottom: '1rem' }}>
          <h3 style={{ marginTop: 0 }}>Add Late Golfer</h3>
          <p className="hint-note" style={{ marginBottom: '0.75rem' }}>
            Picking a golfer here adds them to today's round and slots them onto a team using the late-entry rules
            — it does not create a new golfer in the system.
          </p>
          <div className="panel-search" style={{ marginBottom: '0.75rem' }}>
            <input
              type="search"
              placeholder="Search golfers..."
              value={lateGolferSearch}
              onChange={(event) => setLateGolferSearch(event.target.value)}
              autoFocus
            />
          </div>
          {availableForLateEntry.length === 0 ? (
            <p className="empty-state">
              {lateGolferSearch ? 'No golfers match your search.' : 'Everyone is already in today’s round.'}
            </p>
          ) : (
            <ul className="roster-list">
              {availableForLateEntry.map((player) => (
                <li key={player.id} className="roster-item">
                  <div className="player-name">{playerLabel(player)}</div>
                  <button
                    className="button-icon"
                    title="Add as late entry"
                    onClick={() => handleAddLateGolfer(player.id)}
                    disabled={addingLateGolferId !== null}
                  >
                    {addingLateGolferId === player.id ? '...' : '+'}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      {showPointsPanel && (
        <div className="page-card" style={{ marginBottom: '1rem' }}>
          <h3 style={{ marginTop: 0 }}>Add Golfer Playing for Points</h3>
          <p className="hint-note" style={{ marginBottom: '0.75rem' }}>
            Pairs a golfer with an escort already on a threesome, adding them to that team as a fourth. Their score
            is still recorded and adjusts their own target, but it does not count toward the team's score or money.
          </p>
          <div className="form-grid">
            <div className="form-field">
              <label>Playing for Points</label>
              <select value={pointsPlayerId} onChange={(event) => setPointsPlayerId(event.target.value)}>
                <option value="">Select a golfer...</option>
                {availableForLateEntry.map((player) => (
                  <option key={player.id} value={player.id}>
                    {playerLabel(player)}
                  </option>
                ))}
              </select>
            </div>
            <div className="form-field">
              <label>Escort</label>
              <select value={escortPlayerId} onChange={(event) => setEscortPlayerId(event.target.value)}>
                <option value="">Select an escort...</option>
                {eligibleEscorts.map(({ player, teamNumber }) => (
                  <option key={player.id} value={player.id}>
                    {playerLabel(player)} — Team {teamNumber}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <button
                className="button"
                onClick={handleAddPointsPlayer}
                disabled={!pointsPlayerId || !escortPlayerId || addingPointsPlayer}
              >
                {addingPointsPlayer ? 'Adding...' : 'Add to Round'}
              </button>
            </div>
          </div>
        </div>
      )}
      <div style={{ marginBottom: '1rem' }}>
        <strong>League Date:</strong> {leagueDay.date} · <strong>Players:</strong> {selectedPlayers.length}
      </div>
      {swapSelection.length > 0 && (
        <div className="league-day-meta" style={{ marginBottom: '1rem', alignItems: 'center' }}>
          <span className="meta-chip meta-chip-accent">
            Swap:{' '}
            {swapSelection
              .map((playerId) => {
                const player = findPlayer(players, playerId);
                return player ? playerLabel(player) : playerId;
              })
              .join(' ⇄ ')}
          </span>
          <button className="button" onClick={handleSwap} disabled={swapSelection.length !== 2 || swapping}>
            {swapping ? 'Swapping...' : 'Swap'}
          </button>
          <button className="button secondary" onClick={() => setSwapSelection([])} disabled={swapping}>
            Cancel
          </button>
        </div>
      )}
      {teams.length > 0 ? (
        <div className="team-grid">
          {teams.map((team, teamIndex) => {
            const totals = teamTotals(team, players);
            return (
              <div key={team.teamNumber} className="team-card">
                <h3>Team {team.teamNumber} — {team.players.length === 3 ? 'Threesome' : 'Foursome'}</h3>
                <div className="league-day-meta" style={{ marginBottom: '0.75rem' }}>
                  <span className="meta-chip">Size {team.players.length}</span>
                  <span className="meta-chip meta-chip-accent">Front Total {totals.front}</span>
                  <span className="meta-chip meta-chip-accent">Back Total {totals.back}</span>
                  <span className="meta-chip meta-chip-accent">Total Points Needed {totals.total}</span>
                </div>
                <div className="table-scroll">
                  <table className="table">
                    <thead>
                      <tr>
                        <th>Golfer</th>
                        <th>Front</th>
                        <th>Back</th>
                        <th>Swap</th>
                        <th></th>
                      </tr>
                    </thead>
                    <tbody>
                      {team.players.map((entry, playerIndex) => {
                        const player = findPlayer(players, entry.playerId);
                        return (
                          <tr key={entry.playerId}>
                            <td>
                              {player ? playerLabel(player) : entry.playerId}
                              {entry.playingForPoints && (
                                <span className="meta-chip" style={{ marginLeft: '0.5rem' }}>
                                  Playing for Points{escortLabel(entry, players) ? ` (w/ ${escortLabel(entry, players)})` : ''}
                                </span>
                              )}
                              <div className="player-meta">
                                Target: Front {player?.frontTarget ?? '-'} / Back {player?.backTarget ?? '-'}
                              </div>
                            </td>
                            <td>
                              <input
                                type="number"
                                min="0"
                                style={{ width: '4.5rem' }}
                                value={entry.frontScore ?? ''}
                                onChange={(event) => handleScoreChange(teamIndex, playerIndex, 'frontScore', event.target.value)}
                              />
                            </td>
                            <td>
                              <input
                                type="number"
                                min="0"
                                style={{ width: '4.5rem' }}
                                value={entry.backScore ?? ''}
                                onChange={(event) => handleScoreChange(teamIndex, playerIndex, 'backScore', event.target.value)}
                              />
                            </td>
                            <td>
                              <input
                                type="checkbox"
                                checked={swapSelection.includes(entry.playerId)}
                                title="Select for swap"
                                onChange={() => toggleSwapSelection(entry.playerId)}
                              />
                            </td>
                            <td>
                              <button
                                className="button secondary"
                                style={{ background: '#dc2626' }}
                                onClick={() => {
                                  const name = player ? playerLabel(player) : 'this golfer';
                                  if (window.confirm(`Remove ${name} from Team ${team.teamNumber}?`)) {
                                    removePlayerFromTeam(teamIndex, playerIndex);
                                  }
                                }}
                              >
                                →
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                <div style={{ marginTop: '1rem', display: 'flex', gap: '0.75rem', alignItems: 'center' }}>
                  <button
                    className="button"
                    onClick={() => handleSaveTeam(team.teamNumber)}
                    disabled={savingTeam === team.teamNumber || !dirtyTeams.has(team.teamNumber)}
                  >
                    {savingTeam === team.teamNumber ? 'Saving...' : 'Save Team'}
                  </button>
                  {savedTeam === team.teamNumber && <span className="unsaved-note" style={{ color: '#15803d' }}>Saved!</span>}
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <p>No teams generated yet.</p>
      )}
    </div>
  );
}
