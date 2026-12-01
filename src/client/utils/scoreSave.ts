import { Player, SelectedPlayer, Team } from '../types';
import { adjustTargets } from './targetAdjustment';

// Pages hold a copy of the round from whenever they loaded it, but golfers
// save scores from their own phones while an admin has the Teams page open
// (and vice versa). Every save therefore starts from a fresh copy of the
// round and fresh player targets — writing back an old copy would wipe or
// revert scores saved in the meantime, and re-adjust targets that were
// already adjusted for this round.

// Copies each golfer's latest saved score state from `latest` onto a team
// layout built from an older copy (matched by golfer, not by position).
// `keepLocal` names score boxes someone has typed into on this page and not
// saved yet; those keep the typed value.
export function withLatestScores(
  teams: Team[],
  latest: Team[],
  keepLocal: (playerId: string, field: 'frontScore' | 'backScore') => boolean = () => false
): Team[] {
  const latestByPlayer = new Map<string, SelectedPlayer>();
  for (const team of latest) {
    for (const entry of team.players) latestByPlayer.set(entry.playerId, entry);
  }
  return teams.map((team) => ({
    ...team,
    players: team.players.map((entry) => {
      const fresh = latestByPlayer.get(entry.playerId);
      if (!fresh) return entry;
      return {
        ...entry,
        frontScore: keepLocal(entry.playerId, 'frontScore') ? entry.frontScore : fresh.frontScore,
        backScore: keepLocal(entry.playerId, 'backScore') ? entry.backScore : fresh.backScore,
        targetAdjusted: fresh.targetAdjusted,
        frontTargetAtSave: fresh.frontTargetAtSave,
        backTargetAtSave: fresh.backTargetAtSave,
      };
    }),
  }));
}

export type TargetPatch = { playerId: string; frontTarget?: number; backTarget?: number };

// For every golfer on the team with both nines entered whose target hasn't
// been adjusted for this round yet: freeze the target they played against
// (so front/back/total +/- are all measured from the same numbers) and work
// out their new target. `players` must be freshly loaded — adjusting from a
// stale target would compound or undo an earlier round's adjustment.
export function applyTargetAdjustments(team: Team, players: Player[]): { team: Team; patches: TargetPatch[] } {
  const patches: TargetPatch[] = [];
  const updated = team.players.map((entry) => {
    const player = players.find((p) => p.id === entry.playerId);
    if (!player || entry.frontScore === undefined || entry.backScore === undefined || entry.targetAdjusted) {
      return entry;
    }
    const { frontTarget, backTarget } = adjustTargets(player, entry.frontScore, entry.backScore);
    const patch: TargetPatch = { playerId: entry.playerId };
    if (frontTarget !== player.frontTarget) patch.frontTarget = frontTarget;
    if (backTarget !== player.backTarget) patch.backTarget = backTarget;
    if (patch.frontTarget !== undefined || patch.backTarget !== undefined) patches.push(patch);
    return {
      ...entry,
      targetAdjusted: true,
      frontTargetAtSave: player.frontTarget,
      backTargetAtSave: player.backTarget,
    };
  });
  return { team: { ...team, players: updated }, patches };
}
