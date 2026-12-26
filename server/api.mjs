import { Buffer } from 'node:buffer';
import { createRoomStore, RoomError } from './rooms.mjs';

const MAX_BODY_BYTES = 4096;
const ROOM_PATH = /^\/api\/rooms\/([A-F0-9]{6})(?:\/(join|actions|leave))?$/;

function reply(response, status, payload) {
  response.writeHead(status, {
    'Cache-Control': 'no-store',
    'Content-Type': 'application/json; charset=utf-8',
    'X-Content-Type-Options': 'nosniff',
  });
  response.end(payload === undefined ? undefined : JSON.stringify(payload));
}

function validateOrigin(request) {
  const origin = request.headers.origin;
  const fetchSite = request.headers['sec-fetch-site'];
  if (fetchSite && fetchSite !== 'same-origin' && fetchSite !== 'none') {
    throw new RoomError(403, 'The room API only accepts same-origin requests.');
  }
  if (!origin) return;

  let url;
  try {
    url = new URL(origin);
  } catch {
    throw new RoomError(403, 'Invalid request origin.');
  }
  if (!['http:', 'https:'].includes(url.protocol) || url.host !== request.headers.host) {
    throw new RoomError(403, 'The room API only accepts same-origin requests.');
  }
}

async function readObject(request) {
  if (request.headers['content-type']?.split(';')[0].trim() !== 'application/json') {
    throw new RoomError(415, 'Send room requests as JSON.');
  }
  if (Number(request.headers['content-length']) > MAX_BODY_BYTES) {
    request.resume();
    throw new RoomError(413, 'The room request is too large.');
  }

  const chunks = [];
  let length = 0;
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    length += chunk.length;
    if (length > MAX_BODY_BYTES) {
      request.resume();
      throw new RoomError(413, 'The room request is too large.');
    }
    chunks.push(chunk);
  }
  let body;
  try {
    body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new RoomError(400, 'Invalid JSON request.');
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new RoomError(400, 'Expected a JSON object.');
  }
  return body;
}

function token(request) {
  const value = request.headers.authorization?.match(/^Bearer ([A-Za-z0-9_-]{43})$/)?.[1];
  if (!value) throw new RoomError(401, 'A room session is required.');
  return value;
}

function admissionKey(request) {
  const key = request.headers['idempotency-key'];
  if (key !== undefined && (typeof key !== 'string' || !/^[a-f0-9]{32}$/.test(key))) {
    throw new RoomError(400, 'Invalid room admission retry key.');
  }
  return key;
}

export function createRoomApi(store = createRoomStore()) {
  function middleware(request, response, next) {
    const path = request.url?.split('?')[0] ?? '';
    if (path !== '/api/rooms' && !path.startsWith('/api/rooms/')) return next();
    void handle(request, response, path);
  }

  async function handle(request, response, path) {
    try {
      validateOrigin(request);
      if (path === '/api/rooms' && request.method === 'POST') {
        const key = admissionKey(request);
        reply(response, 201, store.create(await readObject(request), key));
        return;
      }
      const match = path.match(ROOM_PATH);
      if (!match) throw new RoomError(404, 'Room endpoint not found.');
      const [, id, action] = match;
      if (request.method === 'GET' && !action) {
        reply(response, 200, store.read(id, token(request)));
      } else if (request.method === 'POST' && action === 'join') {
        const key = admissionKey(request);
        reply(response, 201, store.join(id, await readObject(request), key));
      } else if (request.method === 'POST' && action === 'actions') {
        const credential = token(request);
        reply(response, 200, store.act(id, credential, await readObject(request)));
      } else if (request.method === 'POST' && action === 'leave') {
        store.leave(id, token(request));
        request.resume();
        reply(response, 204);
      } else {
        throw new RoomError(405, 'This room endpoint does not support that method.');
      }
    } catch (error) {
      if (error instanceof RoomError) {
        reply(response, error.status, { error: error.message });
      } else {
        console.error('Room request failed:', error);
        reply(response, 500, { error: 'The room service could not complete the request.' });
      }
    }
  }

  return { middleware, close: () => store.close() };
}
