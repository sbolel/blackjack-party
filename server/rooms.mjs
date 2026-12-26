import { randomBytes } from 'node:crypto';
import { createPlayer } from '../src/lib/gameLogic.ts';
import { advanceTable, canPlaceMinimumBet, createTable, TableActionError } from '../src/lib/table.ts';

const PHASE_DELAYS = { dealing: 450, 'dealer-turn': 1000 };
const ACTIONS = new Set(['start', 'bet', 'hit', 'stand', 'next-round']);
const MAX_ROOMS = 500;
const MAX_HISTORY = 100;
const ADMISSION_RETRY_WINDOW = 120_000;
const ADMISSION_ENDED = 'This room admission has ended. Submit again to start a new request.';

export class RoomError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function name(value, label, limit) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > limit) {
    throw new RoomError(400, `${label} must contain 1–${limit} characters.`);
  }
  return value.trim();
}

function integer(value, min, max, label) {
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    throw new RoomError(400, `${label} must be a whole number from ${min} to ${max}.`);
  }
  return value;
}

export function createRoomStore({
  now = Date.now,
  guestGrace = 60_000,
  hostGrace = 120_000,
  phaseDelays = PHASE_DELAYS,
} = {}) {
  const rooms = new Map();
  const retired = new Set();
  const admissions = new Map();

  function findRoom(id) {
    const room = rooms.get(id);
    if (room) {
      advanceClock(room);
      if (rooms.has(id)) return room;
    }
    if (retired.has(id)) throw new RoomError(410, 'This room has closed.');
    throw new RoomError(404, 'Room not found.');
  }

  function endAdmission(key) {
    const admission = admissions.get(key);
    if (!admission) return;

    const remaining = admission.expiresAt - now();
    if (remaining <= 0) {
      admissions.delete(key);
      return;
    }

    const ended = { fingerprint: admission.fingerprint, expiresAt: admission.expiresAt, ended: true };
    ended.timer = setTimeout(() => {
      if (admissions.get(key) === ended) admissions.delete(key);
    }, remaining);
    ended.timer.unref();
    admissions.set(key, ended);
  }

  function retire(room) {
    clearTimeout(room.timer);
    rooms.delete(room.game.roomId);
    for (const seat of room.seats.values()) endAdmission(seat.admissionKey);
    retired.add(room.game.roomId);
    if (retired.size > MAX_ROOMS) retired.delete(retired.keys().next().value);
  }

  function member(room, token) {
    const seat = token && room.seats.get(token);
    if (!seat) throw new RoomError(401, 'This browser session is no longer in the room.');
    seat.lastSeen = now();
    return seat;
  }

  function roomView(room, seat) {
    const { game } = room;
    return {
      version: room.version,
      roomName: room.name,
      playerId: seat.id,
      isHost: seat.id === room.host.id,
      game: {
        roomId: game.roomId,
        players: game.players,
        currentPlayerIndex: game.currentPlayerIndex,
        phase: game.phase,
        dealerHand: game.dealerRevealed ? game.dealerHand : game.dealerHand.slice(0, 1),
        dealerRevealed: game.dealerRevealed,
        roundNumber: game.roundNumber,
        maxPlayers: game.maxPlayers,
        isOnline: game.isOnline,
        startingChips: game.startingChips,
        minBet: game.minBet,
        roundNotice: game.roundNotice,
      },
      history: room.history.get(seat.id) ?? [],
    };
  }

  function commit(room, game, entries = []) {
    if (game.phase !== room.game.phase) {
      room.phaseDeadline = now() + (phaseDelays[game.phase] ?? 0);
    }
    room.game = game;
    room.version++;
    for (const entry of entries) {
      const history = room.history.get(entry.playerId) ?? [];
      room.history.set(entry.playerId, [...history.slice(-(MAX_HISTORY - 1)), entry]);
    }
  }

  function transition(room, action, actorId) {
    const { game, entries } = advanceTable(room.game, action, actorId);
    commit(room, game, entries);
  }

  function dueSeat(room) {
    if (room.game.phase !== 'betting' && room.game.phase !== 'playing') return;
    const player = room.game.players[room.game.currentPlayerIndex];
    if (!player) return;
    return { player, seat: room.byId.get(player.id) };
  }

  function removeSeat(room, seat) {
    room.seats.delete(seat.token);
    room.byId.delete(seat.id);
    room.history.delete(seat.id);
    endAdmission(seat.admissionKey);
    const { game } = room;
    const players = game.phase === 'lobby'
      ? game.players.filter(player => player.id !== seat.id)
      : game.players.map(player => player.id === seat.id ? { ...player, inactive: true } : player);
    commit(room, { ...game, players });
  }

  function isPresent(room, seat, time) {
    return seat && (seat === room.host || seat.lastSeen + guestGrace > time);
  }

  function skipAbsentTurns(room, time) {
    for (let count = 0; count < room.game.players.length; count++) {
      const due = dueSeat(room);
      if (!due || isPresent(room, due.seat, time)) break;
      transition(room, { type: 'skip' }, due.player.id);
    }
  }

  function resumeBetting(room, time) {
    if (room.game.phase !== 'waiting-for-players') return;

    const eligible = room.game.players.filter(player => canPlaceMinimumBet(player, room.game.minBet));
    if (eligible.length && !eligible.some(player => isPresent(room, room.byId.get(player.id), time))) return;

    transition(room, { type: 'resume-betting' });
    skipAbsentTurns(room, time);
  }

  function advanceClock(room) {
    const time = now();
    if (room.host.lastSeen + hostGrace <= time) {
      retire(room);
      return;
    }

    if (room.game.phase === 'lobby') {
      for (const seat of room.seats.values()) {
        if (seat !== room.host && seat.lastSeen + guestGrace <= time) removeSeat(room, seat);
      }
      return;
    }

    if (room.phaseDeadline <= time) {
      if (room.game.phase === 'dealing') transition(room, { type: 'deal' });
      else if (room.game.phase === 'dealer-turn') transition(room, { type: 'dealer' });
    }

    skipAbsentTurns(room, time);
    resumeBetting(room, time);
  }

  function schedule(room) {
    clearTimeout(room.timer);
    if (!rooms.has(room.game.roomId)) return;
    let deadline = room.host.lastSeen + hostGrace;
    if (room.game.phase in phaseDelays) deadline = Math.min(deadline, room.phaseDeadline);
    if (room.game.phase === 'lobby') {
      for (const seat of room.seats.values()) {
        if (seat !== room.host) deadline = Math.min(deadline, seat.lastSeen + guestGrace);
      }
    } else {
      const due = dueSeat(room);
      if (due && due.seat !== room.host) deadline = Math.min(deadline, due.seat ? due.seat.lastSeen + guestGrace : now());
    }

    room.timer = setTimeout(() => {
      try {
        advanceClock(room);
        schedule(room);
      } catch (error) {
        retire(room);
        console.error('Scheduled room transition failed:', error);
      }
    }, Math.max(1, deadline - now()));
    room.timer.unref();
  }

  function addSeat(room, player) {
    const seat = { token: randomBytes(32).toString('base64url'), id: player.id, lastSeen: now() };
    room.seats.set(seat.token, seat);
    room.byId.set(seat.id, seat);
    return seat;
  }

  function connectedView(room, token) {
    const seat = member(room, token);
    resumeBetting(room, seat.lastSeen);
    schedule(room);
    return roomView(room, seat);
  }

  function replayAdmission(key, fingerprint) {
    const admission = admissions.get(key);
    if (!admission) return;

    const expired = admission.expiresAt <= now();
    if (admission.ended && expired) {
      clearTimeout(admission.timer);
      admissions.delete(key);
      return;
    }
    if (admission.fingerprint !== fingerprint) {
      throw new RoomError(409, 'This retry key belongs to a different room request.');
    }
    if (admission.ended) throw new RoomError(410, ADMISSION_ENDED);
    if (expired) {
      throw new RoomError(410, 'This admission retry has expired. Submit again to start a new request.');
    }

    const room = findRoom(admission.roomId);
    // Advancing the clock in findRoom can expire a lobby seat during this retry.
    if (!room.seats.has(admission.token)) throw new RoomError(410, ADMISSION_ENDED);
    return { token: admission.token, room: connectedView(room, admission.token) };
  }

  function admit(room, seat, key, fingerprint) {
    if (key) {
      seat.admissionKey = key;
      admissions.set(key, {
        fingerprint,
        roomId: room.game.roomId,
        token: seat.token,
        expiresAt: seat.lastSeen + ADMISSION_RETRY_WINDOW,
      });
    }
    schedule(room);
    return { token: seat.token, room: roomView(room, seat) };
  }

  return {
    create(body, key) {
      const roomName = name(body.roomName, 'Room name', 30);
      const playerName = name(body.playerName, 'Player name', 20);
      const maxPlayers = integer(body.maxPlayers, 2, 4, 'Seat count');
      const startingChips = integer(body.startingChips, 100, 10_000, 'Starting chips');
      const minBet = integer(body.minBet, 5, Math.min(100, startingChips), 'Minimum bet');
      const fingerprint = JSON.stringify(['create', roomName, playerName, maxPlayers, startingChips, minBet]);
      const retry = replayAdmission(key, fingerprint);
      if (retry) return retry;
      if (rooms.size >= MAX_ROOMS) throw new RoomError(503, 'The room server is full. Try again shortly.');

      let roomId;
      do {
        roomId = randomBytes(3).toString('hex').toUpperCase();
      } while (rooms.has(roomId) || retired.has(roomId));

      const player = createPlayer(playerName, startingChips);
      const room = {
        name: roomName,
        version: 1,
        game: createTable({ roomId, players: [player], phase: 'lobby', maxPlayers, isOnline: true, startingChips, minBet }),
        seats: new Map(),
        byId: new Map(),
        history: new Map(),
      };
      room.host = addSeat(room, player);
      rooms.set(roomId, room);
      return admit(room, room.host, key, fingerprint);
    },

    join(id, body, key) {
      const playerName = name(body.playerName, 'Player name', 20);
      const fingerprint = JSON.stringify(['join', id, playerName]);
      const retry = replayAdmission(key, fingerprint);
      if (retry) return retry;

      const room = findRoom(id);
      if (room.game.phase !== 'lobby') throw new RoomError(409, 'This game has already started. Resume from the browser that joined.');
      if (room.game.players.length >= room.game.maxPlayers) throw new RoomError(409, 'This room is full.');
      const player = createPlayer(playerName, room.game.startingChips);
      const seat = addSeat(room, player);
      commit(room, { ...room.game, players: [...room.game.players, player] });
      return admit(room, seat, key, fingerprint);
    },

    read(id, token) {
      return connectedView(findRoom(id), token);
    },

    act(id, token, body) {
      const room = findRoom(id);
      const seat = member(room, token);
      try {
        resumeBetting(room, seat.lastSeen);
        const version = integer(body.version, 1, Number.MAX_SAFE_INTEGER, 'Room version');
        if (!ACTIONS.has(body.action)) throw new RoomError(400, 'Unknown game action.');
        if ((body.action === 'start' || body.action === 'next-round') && seat !== room.host) {
          throw new RoomError(403, 'Only the host can advance the room.');
        }
        if (version !== room.version) throw new RoomError(409, 'The room changed. Review the current table and try again.');
        const action = body.action === 'bet'
          ? { type: 'bet', amount: integer(body.amount, 1, Number.MAX_SAFE_INTEGER, 'Wager') }
          : { type: body.action };
        transition(room, action, seat.id);
        advanceClock(room);
        return roomView(room, seat);
      } catch (error) {
        if (error instanceof TableActionError) throw new RoomError(409, error.message);
        throw error;
      } finally {
        schedule(room);
      }
    },

    leave(id, token) {
      const room = findRoom(id);
      const seat = member(room, token);
      if (seat === room.host) retire(room);
      else {
        removeSeat(room, seat);
        advanceClock(room);
        schedule(room);
      }
    },

    close() {
      for (const room of rooms.values()) clearTimeout(room.timer);
      for (const admission of admissions.values()) clearTimeout(admission.timer);
      rooms.clear();
      retired.clear();
      admissions.clear();
    },
  };
}
