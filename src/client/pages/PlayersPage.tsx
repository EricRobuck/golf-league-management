import { useEffect, useMemo, useState } from 'react';
import { deletePlayer, getPlayers, patchPlayer } from '../api';
import { MEMBER_STATUSES, PLAYER_LEAGUES } from '../constants';
import { Player } from '../types';
import { Link } from 'react-router-dom';
import { useCurrentPlayer } from '../context/CurrentPlayerContext';
import { useAdminUnlock } from '../context/AdminUnlockContext';
import AdminPasswordGate from '../components/AdminPasswordGate';
import { isActivePlayer, playerLabel } from '../utils/playerName';

type SortKey = 'name' | 'frontTarget' | 'backTarget' | 'total' | 'status' | 'league' | 'isAdmin';
type SortDirection = 'asc' | 'desc';

const COLUMNS: { key: SortKey; label: string }[] = [
  { key: 'name', label: 'Name' },
  { key: 'frontTarget', label: 'Front Target' },
  { key: 'backTarget', label: 'Back Target' },
  { key: 'total', label: 'Total' },
  { key: 'status', label: 'Status' },
  { key: 'league', label: 'League' },
  { key: 'isAdmin', label: 'Admin' },
];

function sortValue(player: Player, key: SortKey): string | number {
  switch (key) {
    case 'total':
      return player.frontTarget + player.backTarget;
    case 'status':
      return player.status ?? '';
    case 'league':
      return player.league ?? '';
    case 'isAdmin':
      return player.isAdmin ? 1 : 0;
    case 'name':
      return playerLabel(player).toLowerCase();
    default:
      return player[key];
  }
}

export default function PlayersPage() {
  const { currentPlayer } = useCurrentPlayer();
  const rawIsAdmin = currentPlayer?.isAdmin ?? false;
  const { isUnlocked } = useAdminUnlock();
  const isAdmin = rawIsAdmin && isUnlocked;
  const [players, setPlayers] = useState<Player[]>([]);
  const [dirtyIds, setDirtyIds] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [savingRowId, setSavingRowId] = useState<string | null>(null);
  const [savedRowId, setSavedRowId] = useState<string | null>(null);
  const [sortKey, setSortKey] = useState<SortKey>('name');
  const [sortDirection, setSortDirection] = useState<SortDirection>('asc');
  const [search, setSearch] = useState('');
  const [deletingId, setDeletingId] = useState<string | null>(null);

  useEffect(() => {
    getPlayers()
      .then((result) => setPlayers(result.filter(isActivePlayer)))
      .catch(() => setError('Unable to load players.'));
  }, []);

  const handleToggleAdmin = async (player: Player) => {
    const makeAdmin = !player.isAdmin;
    if (!window.confirm(`${makeAdmin ? 'Make' : 'Remove'} ${playerLabel(player)} ${makeAdmin ? 'an admin' : 'as an admin'}?`)) {
      return;
    }
    try {
      const updated = await patchPlayer(player.id, { isAdmin: makeAdmin });
      setPlayers((current) => current.map((p) => (p.id === player.id ? updated : p)));
    } catch (_error) {
      setError('Unable to update admin status.');
    }
  };

  const handleDelete = async (player: Player) => {
    if (
      !window.confirm(
        `Delete ${playerLabel(player)}? They'll be removed from the roster and can't sign up for rounds. Past round results are kept.`
      )
    ) {
      return;
    }
    setDeletingId(player.id);
    setError(null);
    try {
      await deletePlayer(player.id);
      setPlayers((current) => current.filter((p) => p.id !== player.id));
      setDirtyIds((current) => {
        const next = new Set(current);
        next.delete(player.id);
        return next;
      });
    } catch (error: any) {
      setError(error.response?.data?.message ?? 'Unable to delete golfer.');
    } finally {
      setDeletingId(null);
    }
  };

  const handleSort = (key: SortKey) => {
    if (key === sortKey) {
      setSortDirection((current) => (current === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortKey(key);
      setSortDirection('asc');
    }
  };

  const handleTargetChange = (playerId: string, field: 'frontTarget' | 'backTarget', value: string) => {
    const numeric = value === '' ? 0 : Number(value);
    if (!Number.isInteger(numeric) || numeric < 0) return;
    setPlayers((current) => current.map((p) => (p.id === playerId ? { ...p, [field]: numeric } : p)));
    setDirtyIds((current) => new Set(current).add(playerId));
    setSaved(false);
    setSavedRowId(null);
  };

  const handleStatusChange = (playerId: string, value: string) => {
    const status = (value || undefined) as Player['status'];
    setPlayers((current) => current.map((p) => (p.id === playerId ? { ...p, status } : p)));
    setDirtyIds((current) => new Set(current).add(playerId));
    setSaved(false);
    setSavedRowId(null);
  };

  const handleLeagueChange = (playerId: string, value: string) => {
    const league = (value || undefined) as Player['league'];
    setPlayers((current) => current.map((p) => (p.id === playerId ? { ...p, league } : p)));
    setDirtyIds((current) => new Set(current).add(playerId));
    setSaved(false);
    setSavedRowId(null);
  };

  const handleSave = async () => {
    if (dirtyIds.size === 0) return;
    setSaving(true);
    setError(null);
    try {
      const updated = await Promise.all(
        Array.from(dirtyIds).map((playerId) => {
          const player = players.find((p) => p.id === playerId)!;
          return patchPlayer(playerId, {
            frontTarget: player.frontTarget,
            backTarget: player.backTarget,
            status: player.status,
            league: player.league,
          });
        })
      );
      setPlayers((current) => current.map((p) => updated.find((u) => u.id === p.id) ?? p));
      setDirtyIds(new Set());
      setSaved(true);
    } catch (_error) {
      setError('Unable to save changes.');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveRow = async (playerId: string) => {
    setSavingRowId(playerId);
    setSavedRowId(null);
    setError(null);
    try {
      const player = players.find((p) => p.id === playerId)!;
      const updated = await patchPlayer(playerId, {
        frontTarget: player.frontTarget,
        backTarget: player.backTarget,
        status: player.status,
        league: player.league,
      });
      setPlayers((current) => current.map((p) => (p.id === playerId ? updated : p)));
      setDirtyIds((current) => {
        const next = new Set(current);
        next.delete(playerId);
        return next;
      });
      setSavedRowId(playerId);
    } catch (_error) {
      setError('Unable to save changes.');
    } finally {
      setSavingRowId(null);
    }
  };

  const sortedPlayers = useMemo(() => {
    const query = search.trim().toLowerCase();
    const filtered = query ? players.filter((player) => playerLabel(player).toLowerCase().includes(query)) : players;
    const factor = sortDirection === 'asc' ? 1 : -1;
    return [...filtered].sort((a, b) => {
      const valueA = sortValue(a, sortKey);
      const valueB = sortValue(b, sortKey);
      if (valueA < valueB) return -1 * factor;
      if (valueA > valueB) return 1 * factor;
      return 0;
    });
  }, [players, search, sortKey, sortDirection]);

  return (
    <div className="page-card">
      <h2 className="section-title">Players</h2>
      {error && <div className="alert">{error}</div>}
      {rawIsAdmin && !isUnlocked && <AdminPasswordGate />}
      <div className="panel-search" style={{ marginBottom: '1rem' }}>
        <input
          type="search"
          placeholder="Search golfers..."
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
      </div>
      <div className="table-scroll">
        <table className="table" style={{ fontSize: '1.15rem' }}>
          <thead>
            <tr>
              {COLUMNS.map((column) => (
                <th key={column.key} style={{ cursor: 'pointer', userSelect: 'none' }} onClick={() => handleSort(column.key)}>
                  {column.label}
                  {sortKey === column.key ? (sortDirection === 'asc' ? ' ▲' : ' ▼') : ''}
                </th>
              ))}
              {isAdmin && <th>Save</th>}
              {isAdmin && <th>Actions</th>}
            </tr>
          </thead>
          <tbody>
            {sortedPlayers.map((player) => (
              <tr key={player.id}>
                <td>{playerLabel(player)}</td>
                <td>
                  {isAdmin ? (
                    <input
                      type="number"
                      min="0"
                      style={{ width: '4.5rem' }}
                      value={player.frontTarget}
                      onChange={(event) => handleTargetChange(player.id, 'frontTarget', event.target.value)}
                    />
                  ) : (
                    player.frontTarget
                  )}
                </td>
                <td>
                  {isAdmin ? (
                    <input
                      type="number"
                      min="0"
                      style={{ width: '4.5rem' }}
                      value={player.backTarget}
                      onChange={(event) => handleTargetChange(player.id, 'backTarget', event.target.value)}
                    />
                  ) : (
                    player.backTarget
                  )}
                </td>
                <td>{player.frontTarget + player.backTarget}</td>
                <td>
                  {isAdmin ? (
                    <select
                      value={player.status ?? ''}
                      onChange={(event) => handleStatusChange(player.id, event.target.value)}
                    >
                      <option value="">—</option>
                      {MEMBER_STATUSES.map((status) => (
                        <option key={status} value={status}>
                          {status}
                        </option>
                      ))}
                    </select>
                  ) : (
                    player.status ?? ''
                  )}
                </td>
                <td>
                  {isAdmin ? (
                    <select
                      value={player.league ?? ''}
                      onChange={(event) => handleLeagueChange(player.id, event.target.value)}
                    >
                      <option value="">—</option>
                      {PLAYER_LEAGUES.map((league) => (
                        <option key={league} value={league}>
                          {league}
                        </option>
                      ))}
                    </select>
                  ) : (
                    player.league ?? ''
                  )}
                </td>
                <td>
                  {isAdmin ? (
                    <input
                      type="checkbox"
                      checked={player.isAdmin}
                      onChange={() => handleToggleAdmin(player)}
                      title={player.isAdmin ? 'Remove admin' : 'Make admin'}
                    />
                  ) : player.isAdmin ? (
                    'Admin'
                  ) : (
                    ''
                  )}
                </td>
                {isAdmin && (
                  <td>
                    <button
                      className="button secondary"
                      style={{ padding: '0.4rem 0.85rem', fontSize: '0.85rem' }}
                      onClick={() => handleSaveRow(player.id)}
                      disabled={savingRowId === player.id || !dirtyIds.has(player.id)}
                    >
                      {savingRowId === player.id ? 'Saving...' : savedRowId === player.id ? 'Saved!' : 'Save'}
                    </button>
                  </td>
                )}
                {isAdmin && (
                  <td>
                    <div style={{ display: 'flex', gap: '0.4rem' }}>
                      <Link
                        className="button-icon secondary"
                        title="Edit"
                        to={`/players/edit/${player.id}`}
                        style={{ width: '2.1rem', height: '2.1rem', fontSize: '0.95rem' }}
                      >
                        ✎
                      </Link>
                      {player.id !== currentPlayer?.id && (
                        <button
                          className="button-icon button-icon-danger"
                          title="Delete golfer"
                          onClick={() => handleDelete(player)}
                          disabled={deletingId === player.id}
                          style={{ width: '2.1rem', height: '2.1rem', fontSize: '0.95rem' }}
                        >
                          🗑
                        </button>
                      )}
                    </div>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {isAdmin && (
        <div style={{ marginTop: '1.25rem', display: 'flex', gap: '0.75rem', alignItems: 'center' }}>
          <button className="button" onClick={handleSave} disabled={saving || dirtyIds.size === 0}>
            {saving ? 'Saving...' : 'Save'}
          </button>
          {saved && <span className="unsaved-note" style={{ color: '#15803d' }}>Saved!</span>}
        </div>
      )}
    </div>
  );
}
