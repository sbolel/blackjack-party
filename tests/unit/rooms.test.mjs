import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { test } from 'node:test';
import { createRoomApi } from '../../server/api.mjs';
import { createRoomStore } from '../../server/rooms.mjs';
import { useSeededRNG, useWebCryptoRNG } from '../../src/lib/gameLogic.ts';

const config = {
  roomName: 'Test table',
  playerName: 'Ava',
  maxPlayers: 3,
  startingChips: 500,
  minBet: 10,
};

function fixture(t) {
  let now = 0;
  useSeededRNG(5);
  const store = createRoomStore({
    now: () => now,
    phaseDelays: { dealing: 1, 'dealer-turn': 1 },
    guestGrace: 60,
    hostGrace: 120,
  });
  t.after(() => {
    store.close();
    useWebCryptoRNG();
  });
  const host = store.create(config);
  const id = host.room.game.roomId;
  return { store, host, id, tick: (delay) => { now += delay; } };
}

function roomAction(store, id, session, action, amount) {
  const current = store.read(id, session.token);
  return store.act(id, session.token, { version: current.version, action, amount });
}

test('admissions preserve seats and a stale start cannot overwrite the roster', (t) => {
  const { store, host, id } = fixture(t);
  const first = store.join(id, { playerName: 'Ben' });
  const second = store.join(id, { playerName: 'Cam' });
  assert.notEqual(first.room.playerId, second.room.playerId);
  assert.throws(() => store.join(id, { playerName: 'Dee' }), { status: 409 });
  assert.throws(() => store.act(id, host.token, { version: first.room.version, action: 'start' }), { status: 409 });
  assert.equal(store.read(id, host.token).game.players.length, 3);
  assert.throws(() => roomAction(store, id, first, 'start'), { status: 403 });
  assert.equal(roomAction(store, id, host, 'start').game.phase, 'betting');
  assert.equal(store.read(id, second.token).game.phase, 'betting');
});

test('validated commands redact cards and history and settle one time', (t) => {
  const { store, host, id, tick } = fixture(t);
  const guest = store.join(id, { playerName: 'Ben' });
  assert.throws(() => store.read(id), { status: 401 });
  const initial = roomAction(store, id, host, 'start');
  assert.throws(() => roomAction(store, id, guest, 'bet', 10), { status: 409 });
  assert.throws(() => roomAction(store, id, host, 'bet', 5), { status: 409 });
  roomAction(store, id, host, 'bet', 10);
  assert.throws(() => store.act(id, host.token, { version: initial.version, action: 'bet', amount: 10 }), { status: 409 });
  assert.equal(roomAction(store, id, guest, 'bet', 10).game.phase, 'dealing');
  tick(1);
  let view = store.read(id, guest.token);
  assert.ok(!Object.hasOwn(view.game, 'deck'));
  assert.equal(view.game.dealerHand.length, 1);
  assert.equal(view.game.dealerRevealed, false);

  const sessions = new Map([[host.room.playerId, host], [guest.room.playerId, guest]]);
  while (view.game.phase === 'playing') {
    const player = view.game.players[view.game.currentPlayerIndex];
    view = roomAction(store, id, sessions.get(player.id), 'stand');
  }
  assert.equal(view.game.phase, 'dealer-turn');
  tick(1);
  const result = store.read(id, host.token);
  const guestResult = store.read(id, guest.token);
  assert.equal(result.game.phase, 'results');
  assert.equal(result.game.dealerRevealed, true);
  assert.ok(result.game.dealerHand.length >= 2);
  assert.deepEqual(result.history.map(entry => entry.playerId), [host.room.playerId]);
  assert.deepEqual(guestResult.history.map(entry => entry.playerId), [guest.room.playerId]);
  assert.equal(result.game.players[0].chips, 490 + result.history[0].payout);
  assert.equal(store.read(id, host.token).history.length, 1);
  assert.throws(() => roomAction(store, id, guest, 'next-round'), { status: 403 });
  assert.equal(roomAction(store, id, host, 'next-round').game.roundNumber, 2);
});

test('guest departure advances the table and host departure closes the room', (t) => {
  const { store, host, id } = fixture(t);
  const departed = store.join(id, { playerName: 'Ben' });
  store.leave(id, departed.token);
  assert.equal(store.read(id, host.token).game.players.length, 1);
  assert.throws(() => store.read(id, departed.token), { status: 401 });

  const guest = store.join(id, { playerName: 'Cam' });
  roomAction(store, id, host, 'start');
  const betting = roomAction(store, id, host, 'bet', 10);
  assert.equal(betting.game.players[betting.game.currentPlayerIndex].id, guest.room.playerId);
  store.leave(id, guest.token);
  const next = store.read(id, host.token);
  assert.equal(next.game.phase, 'dealing');
  assert.equal(next.game.players[1].inactive, true);
  store.leave(id, host.token);
  assert.throws(() => store.read(id, host.token), { status: 410 });
});

test('an absent guest sits out after the grace period and can resume on the same token', (t) => {
  const { store, host, id, tick } = fixture(t);
  const guest = store.join(id, { playerName: 'Ben' });
  roomAction(store, id, host, 'start');
  roomAction(store, id, host, 'bet', 10);
  tick(59);
  assert.equal(store.read(id, host.token).game.phase, 'betting');
  tick(1);
  assert.equal(store.read(id, host.token).game.phase, 'dealing');
  assert.equal(store.read(id, guest.token).playerId, guest.room.playerId);
  tick(120);
  assert.throws(() => store.read(id, guest.token), { status: 410 });
});

function request(api, method, url, body, headers = {}) {
  return new Promise((resolve) => {
    const data = Buffer.from(body === undefined ? '' : JSON.stringify(body));
    const input = Readable.from(data.length ? [data] : []);
    Object.assign(input, { method, url, headers: { host: 'localhost', 'content-type': 'application/json', ...headers } });
    const response = {
      writeHead(status, headers) {
        this.status = status;
        this.headers = headers;
      },
      end(data) {
        resolve({ status: this.status, headers: this.headers, body: data && JSON.parse(data) });
      },
    };
    api.middleware(input, response, () => resolve({ status: 404 }));
  });
}

test('HTTP admission handles concurrent requests and denies invalid requests', async (t) => {
  const api = createRoomApi();
  t.after(api.close);
  assert.equal((await request(api, 'POST', '/api/rooms', config, { origin: 'https://other.example' })).status, 403);
  assert.equal((await request(api, 'POST', '/api/rooms', { ...config, roomName: 'a'.repeat(4100) })).status, 413);
  assert.equal((await request(api, 'POST', '/api/rooms', { ...config, minBet: 1000 })).status, 400);
  const { body: host } = await request(api, 'POST', '/api/rooms', config);
  const url = '/api/rooms/' + host.room.game.roomId;
  assert.equal((await request(api, 'GET', url)).status, 401);
  const [first, second] = await Promise.all(['Ben', 'Cam'].map(playerName => request(api, 'POST', url + '/join', { playerName })));
  assert.equal(first.status, 201);
  assert.equal(second.status, 201);
  const view = await request(api, 'GET', url, undefined, { authorization: 'Bearer ' + host.token });
  assert.equal(view.status, 200);
  assert.equal(view.headers['Cache-Control'], 'no-store');
  assert.equal(view.body.game.players.length, 3);
});
