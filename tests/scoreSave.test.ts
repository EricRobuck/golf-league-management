import { describe, expect, it } from 'vitest';
import { applyTargetAdjustments, withLatestScores } from '../src/client/utils/scoreSave';
import { individualDiff } from '../src/client/utils/money';
import { Player, Team } from '../src/client/types';

function makePlayer(id: string, frontTarget: number, backTarget: number): Player {
  return { id, firstName: id, lastName: 'Golfer', frontTarget, backTarget, isAdmin: false, createdAt: '', updatedAt: '' };
}

describe('withLatestScores', () => {
  // The admin page loaded before team 2 saved from a phone.
  const staleTeams: Team[] = [
    { teamNumber: 1, players: [{ playerId: 'a', selectionOrder: 1 }] },
    { teamNumber: 2, players: [{ playerId: 'b', selectionOrder: 2 }] },
  ];
  const serverTeams: Team[] = [
    { teamNumber: 1, players: [{ playerId: 'a', selectionOrder: 1 }] },
    {
      teamNumber: 2,
      players: [
        { playerId: 'b', selectionOrder: 2, frontScore: 16, backScore: 21, targetAdjusted: true, frontTargetAtSave: 17, backTargetAtSave: 18 },
      ],
    },
  ];

  it("keeps scores saved from a phone instead of writing back the page's blank copy", () => {
    const merged = withLatestScores(staleTeams, serverTeams);
    expect(merged[1].players[0]).toMatchObject({ frontScore: 16, backScore: 21, targetAdjusted: true, frontTargetAtSave: 17 });
  });

  it('keeps score boxes the admin typed into', () => {
    const typed: Team[] = [staleTeams[0], { teamNumber: 2, players: [{ playerId: 'b', selectionOrder: 2, frontScore: 15 }] }];
    const merged = withLatestScores(typed, serverTeams, (id, field) => id === 'b' && field === 'frontScore');
    expect(merged[1].players[0]).toMatchObject({ frontScore: 15, backScore: 21, targetAdjusted: true });
  });
});

describe('applyTargetAdjustments', () => {
  it('freezes the target played against so front + back always equals total', () => {
    const players = [makePlayer('a', 17, 18)];
    const team: Team = { teamNumber: 1, players: [{ playerId: 'a', selectionOrder: 1, frontScore: 16, backScore: 21 }] };
    const { team: saved, patches } = applyTargetAdjustments(team, players);
    const entry = saved.players[0];
    expect(entry).toMatchObject({ targetAdjusted: true, frontTargetAtSave: 17, backTargetAtSave: 18 });
    // -1 front, +3 back, +2 total — measured from the frozen 17/18 even after
    // the live target moves.
    const moved = makePlayer('a', 18, 19);
    expect(individualDiff(entry, moved, 'front')).toBe(-1);
    expect(individualDiff(entry, moved, 'back')).toBe(3);
    expect(individualDiff(entry, moved, 'total')).toBe(2);
    expect(patches).toEqual([]); // +2 total is under the 3-point step
  });

  it('never adjusts the same golfer twice in one round', () => {
    const players = [makePlayer('a', 17, 18)];
    const team: Team = { teamNumber: 1, players: [{ playerId: 'a', selectionOrder: 1, frontScore: 20, backScore: 21 }] };
    const first = applyTargetAdjustments(team, players);
    expect(first.patches).toHaveLength(1);
    const adjustedPlayers = [{ ...players[0], ...first.patches[0] }];
    const second = applyTargetAdjustments(first.team, adjustedPlayers);
    expect(second.patches).toEqual([]);
    expect(second.team.players[0]).toMatchObject({ frontTargetAtSave: 17, backTargetAtSave: 18 });
  });
});
