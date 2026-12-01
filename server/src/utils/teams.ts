import { LeagueDay, SelectedPlayer, Team } from '../types/models';

// Admin-declared "cannot play together" pairs are folded into pairHistory
// with this weight before generateTeams runs, so the existing repeat-
// avoidance scoring keeps them apart far more strongly than any real
// pairing history ever would — without making it a hard failure in the
// rare case (e.g. only 3 golfers, two of whom conflict) where there's
// genuinely no way to seat everyone apart.
export const HARD_CONFLICT_WEIGHT = 10000;

export type TeamRotationRestrictions = {
  // Golfers on Team 1 (first tee-off) last time they played — kept off Team 1
  // again this round unless a deliberate team assignment overrides it.
  avoidFirstTeamIds?: Set<string>;
  // Golfers on the last team (last tee-off) last time they played — kept off
  // the last team again this round. No override exists for this one.
  avoidLastTeamIds?: Set<string>;
};

// Looks at the most recent prior round with teams already generated (by
// date, regardless of gaps) and returns who was on its first and last teams,
// so the next round's generation can avoid repeating those placements.
export function buildRotationRestrictions(
  leagueDays: LeagueDay[],
  currentDate: string,
  excludeLeagueDayId?: string
): TeamRotationRestrictions {
  const previous = leagueDays
    .filter((day) => day.id !== excludeLeagueDayId && day.date < currentDate && day.teams.length > 0)
    .sort((a, b) => b.date.localeCompare(a.date))[0];

  if (!previous) return {};

  const firstTeam = previous.teams[0];
  const lastTeam = previous.teams[previous.teams.length - 1];

  return {
    avoidFirstTeamIds: firstTeam ? new Set(firstTeam.players.map((player) => player.playerId)) : undefined,
    avoidLastTeamIds: lastTeam ? new Set(lastTeam.players.map((player) => player.playerId)) : undefined,
  };
}

function shuffle<T>(items: T[]): T[] {
  const shuffled = [...items];
  for (let i = shuffled.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }
  return shuffled;
}

export function pairKey(a: string, b: string): string {
  return a < b ? `${a}|${b}` : `${b}|${a}`;
}

// Counts how many times each pair of players has been on the same team across
// past rounds. Used to steer new teams away from repeat pairings.
export function buildPairHistory(leagueDays: LeagueDay[], excludeLeagueDayId?: string): Map<string, number> {
  const history = new Map<string, number>();
  for (const day of leagueDays) {
    if (day.id === excludeLeagueDayId) continue;
    for (const team of day.teams) {
      for (let i = 0; i < team.players.length; i += 1) {
        for (let j = i + 1; j < team.players.length; j += 1) {
          const key = pairKey(team.players[i].playerId, team.players[j].playerId);
          history.set(key, (history.get(key) ?? 0) + 1);
        }
      }
    }
  }
  return history;
}

function pairScore(candidateId: string, teamPlayerIds: string[], pairHistory: Map<string, number>): number {
  let score = 0;
  for (const id of teamPlayerIds) {
    score += pairHistory.get(pairKey(candidateId, id)) ?? 0;
  }
  return score;
}

// Total pairing weight a player carries against the rest of the field — how
// entangled their history is with everyone else still to be placed.
function totalWeight(playerId: string, others: SelectedPlayer[], pairHistory: Map<string, number>): number {
  let sum = 0;
  for (const other of others) {
    if (other.playerId === playerId) continue;
    sum += pairHistory.get(pairKey(playerId, other.playerId)) ?? 0;
  }
  return sum;
}

// Number of threesomes needed so the remaining players divide evenly into foursomes.
// 5 players is the one count with no valid 3/4 split (Frobenius number for coins {3,4});
// the leftover-merge below folds it into a single group of 5 as a fallback.
function threesomesNeeded(totalPlayers: number): number {
  switch (totalPlayers % 4) {
    case 1:
      return totalPlayers >= 9 ? 3 : 0;
    case 2:
      return 2;
    case 3:
      return 1;
    default:
      return 0;
  }
}

function computeTeamSizes(totalPlayers: number): number[] {
  const threesomes = threesomesNeeded(totalPlayers);
  const sizes: number[] = [];
  let remaining = totalPlayers;
  for (let i = 0; i < threesomes; i += 1) {
    sizes.push(3);
    remaining -= 3;
  }
  while (remaining >= 4) {
    sizes.push(4);
    remaining -= 4;
  }
  if (remaining > 0) {
    if (sizes.length > 0) {
      sizes[sizes.length - 1] += remaining;
    } else {
      sizes.push(remaining);
    }
  }
  return sizes;
}

export function generateTeams(
  players: SelectedPlayer[],
  pairHistory: Map<string, number> = new Map(),
  restrictions: TeamRotationRestrictions = {}
): Team[] {
  const totalPlayers = players.length;
  if (totalPlayers < 3) {
    throw new Error('At least three golfers are required to construct teams.');
  }

  const avoidFirstTeamIds = restrictions.avoidFirstTeamIds ?? new Set<string>();
  const avoidLastTeamIds = restrictions.avoidLastTeamIds ?? new Set<string>();

  const teamSizes = computeTeamSizes(totalPlayers);
  const slots: SelectedPlayer[][] = teamSizes.map(() => []);
  const lastSlotIndex = slots.length - 1;

  // Players who requested a specific team (any team number — "Random" leaves
  // assignedTeam unset) are seated there first. This is a deliberate choice,
  // so it overrides the "no repeat" rotation below even for someone who was
  // on that team last time. If the requested team number doesn't exist for
  // this round's size, or is already full, the player falls through to the
  // normal pairing-based placement instead of being dropped.
  const assignedPlayers = shuffle(players.filter((player) => player.assignedTeam));
  const unplacedAssigned: SelectedPlayer[] = [];
  for (const player of assignedPlayers) {
    const slotIndex = player.assignedTeam! - 1;
    if (slotIndex < slots.length && slots[slotIndex].length < teamSizes[slotIndex]) {
      slots[slotIndex].push(player);
    } else {
      unplacedAssigned.push(player);
    }
  }

  // Remaining players are placed most-entangled-first: whoever has the most
  // pairing history against the rest of the field gets seated while every
  // team still has room to choose from, into whichever team currently shares
  // the least history with them (ties broken randomly). Players with no
  // conflicting history at all are processed last, since they can go
  // anywhere without creating a repeat. Filling teams in parallel like this
  // (rather than completing one team before starting the next) avoids two
  // conflicting players both being left stranded for the same last team.
  const remaining = [...players.filter((player) => !player.assignedTeam), ...unplacedAssigned];
  const ordered = shuffle(remaining)
    .map((player) => ({ player, weight: totalWeight(player.playerId, remaining, pairHistory) }))
    .sort((a, b) => b.weight - a.weight)
    .map((entry) => entry.player);

  const findBestSlotIndexes = (playerId: string, enforceRotation: boolean) => {
    let bestScore = Infinity;
    let bestSlotIndexes: number[] = [];
    slots.forEach((slot, i) => {
      if (slot.length >= teamSizes[i]) return;
      if (enforceRotation) {
        if (i === 0 && avoidFirstTeamIds.has(playerId)) return;
        if (i === lastSlotIndex && avoidLastTeamIds.has(playerId)) return;
      }
      const score = pairScore(
        playerId,
        slot.map((p) => p.playerId),
        pairHistory
      );
      if (score < bestScore) {
        bestScore = score;
        bestSlotIndexes = [i];
      } else if (score === bestScore) {
        bestSlotIndexes.push(i);
      }
    });
    return bestSlotIndexes;
  };

  for (const player of ordered) {
    // Fall back to ignoring the no-repeat rotation only if honoring it would
    // leave this player with nowhere to go (e.g. a very small round).
    const restricted = findBestSlotIndexes(player.playerId, true);
    const bestSlotIndexes = restricted.length > 0 ? restricted : findBestSlotIndexes(player.playerId, false);
    const chosen = bestSlotIndexes[Math.floor(Math.random() * bestSlotIndexes.length)];
    slots[chosen].push(player);
  }

  return slots.map((slotPlayers, i) => ({ teamNumber: i + 1, players: slotPlayers }));
}
