import express from 'express';
import { v4 as uuidv4 } from 'uuid';
import { SqlitePlayerRepository } from '../repositories/playerRepository';
import { SqliteLeagueDayRepository } from '../repositories/leagueDayRepository';
import { SqliteExceptionListRepository } from '../repositories/exceptionListRepository';
import { MEMBER_STATUSES, PLAYER_LEAGUES, Player } from '../types/models';

const router = express.Router();
const repository = new SqlitePlayerRepository();
const leagueDayRepository = new SqliteLeagueDayRepository();
const exceptionListRepository = new SqliteExceptionListRepository();

function isValidTarget(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0;
}

// null means "no status set" — the DB column is nullable and round-trips as
// null (not undefined) for players who haven't been assigned one yet.
function isValidStatus(value: unknown): value is Player['status'] | null {
  return value === null || (typeof value === 'string' && (MEMBER_STATUSES as string[]).includes(value));
}

// null means "no league set" — the DB column is nullable and round-trips as
// null (not undefined) for players who haven't been assigned one yet.
function isValidLeague(value: unknown): value is Player['league'] | null {
  return value === null || (typeof value === 'string' && (PLAYER_LEAGUES as string[]).includes(value));
}

router.get('/', async (_req, res, next) => {
  try {
    const players = await repository.getAll();
    res.json(players);
  } catch (error) {
    next(error);
  }
});

router.get('/:id', async (req, res, next) => {
  try {
    const player = await repository.getById(req.params.id);
    if (!player) {
      return res.status(404).json({ message: 'Player not found.' });
    }
    res.json(player);
  } catch (error) {
    next(error);
  }
});

router.post('/', async (req, res, next) => {
  try {
    const payload = req.body as Partial<Player>;
    if (!payload.firstName || !payload.lastName) {
      return res.status(400).json({ message: 'First name and last name are required.' });
    }
    if (!isValidTarget(payload.frontTarget)) {
      return res.status(400).json({ message: 'Front target must be a non-negative integer.' });
    }
    if (!isValidTarget(payload.backTarget)) {
      return res.status(400).json({ message: 'Back target must be a non-negative integer.' });
    }
    if (payload.status !== undefined && !isValidStatus(payload.status)) {
      return res.status(400).json({ message: 'Invalid status.' });
    }
    if (payload.league !== undefined && !isValidLeague(payload.league)) {
      return res.status(400).json({ message: 'Invalid league.' });
    }

    const players = await repository.getAll();
    const duplicate = players.find(
      (player) => !player.deletedAt && player.firstName === payload.firstName && player.lastName === payload.lastName
    );
    if (duplicate) {
      return res.status(409).json({ message: 'A golfer with the same name already exists.' });
    }

    const now = new Date().toISOString();
    const player: Player = {
      id: `player-${uuidv4()}`,
      firstName: payload.firstName,
      lastName: payload.lastName,
      frontTarget: payload.frontTarget,
      backTarget: payload.backTarget,
      notes: payload.notes,
      isAdmin: false,
      status: payload.status,
      league: payload.league ?? 'Locker Room',
      createdAt: now,
      updatedAt: now,
    };

    const created = await repository.create(player);
    res.status(201).json(created);
  } catch (error) {
    next(error);
  }
});

router.put('/:id', async (req, res, next) => {
  try {
    const payload = req.body as Partial<Player>;
    if (!payload.firstName || !payload.lastName) {
      return res.status(400).json({ message: 'First name and last name are required.' });
    }
    if (!isValidTarget(payload.frontTarget)) {
      return res.status(400).json({ message: 'Front target must be a non-negative integer.' });
    }
    if (!isValidTarget(payload.backTarget)) {
      return res.status(400).json({ message: 'Back target must be a non-negative integer.' });
    }
    if (payload.status !== undefined && !isValidStatus(payload.status)) {
      return res.status(400).json({ message: 'Invalid status.' });
    }
    if (payload.league !== undefined && !isValidLeague(payload.league)) {
      return res.status(400).json({ message: 'Invalid league.' });
    }

    const updated = await repository.update(req.params.id, payload);
    if (!updated) {
      return res.status(404).json({ message: 'Player not found.' });
    }
    res.json(updated);
  } catch (error) {
    next(error);
  }
});

router.patch('/:id', async (req, res, next) => {
  try {
    const payload = req.body as Partial<Player>;
    if (payload.frontTarget !== undefined && (!Number.isInteger(payload.frontTarget) || payload.frontTarget < 0)) {
      return res.status(400).json({ message: 'Front target must be a non-negative integer.' });
    }
    if (payload.backTarget !== undefined && (!Number.isInteger(payload.backTarget) || payload.backTarget < 0)) {
      return res.status(400).json({ message: 'Back target must be a non-negative integer.' });
    }
    if (payload.isAdmin !== undefined && typeof payload.isAdmin !== 'boolean') {
      return res.status(400).json({ message: 'isAdmin must be a boolean.' });
    }
    if (payload.status !== undefined && !isValidStatus(payload.status)) {
      return res.status(400).json({ message: 'Invalid status.' });
    }
    if (payload.league !== undefined && !isValidLeague(payload.league)) {
      return res.status(400).json({ message: 'Invalid league.' });
    }

    const updated = await repository.update(req.params.id, payload);
    if (!updated) {
      return res.status(404).json({ message: 'Player not found.' });
    }
    res.json(updated);
  } catch (error) {
    next(error);
  }
});

// A golfer who has never been on a team is removed outright. One who has
// played is soft-deleted instead: erasing them would drop their scores out of
// old team totals and could change who won (and was paid) in past rounds.
// Either way they come off any round still being signed up (no teams yet)
// and off the exception list.
router.delete('/:id', async (req, res, next) => {
  try {
    const player = await repository.getById(req.params.id);
    if (!player || player.deletedAt) {
      return res.status(404).json({ message: 'Player not found.' });
    }

    let hasPlayed = false;
    for (const day of await leagueDayRepository.getAll()) {
      if (day.teams.some((team) => team.players.some((entry) => entry.playerId === player.id))) {
        hasPlayed = true;
        continue;
      }
      if (day.teams.length === 0 && day.selectedPlayers.some((entry) => entry.playerId === player.id)) {
        await leagueDayRepository.update(day.id, {
          selectedPlayers: day.selectedPlayers.filter((entry) => entry.playerId !== player.id),
        });
      }
    }

    await exceptionListRepository.remove(player.id);

    if (hasPlayed) {
      await repository.softDelete(player.id);
      return res.json({ removed: 'archived' });
    }
    await repository.delete(player.id);
    res.json({ removed: 'deleted' });
  } catch (error) {
    next(error);
  }
});

export default router;
