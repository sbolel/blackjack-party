import { useEffect, useRef, useState } from 'react'
import { readStored, writeStored } from '@/lib/browserStorage'
import type {
  CreateRoomRequest,
  JoinRoomRequest,
  RoomActionType,
  RoomSession,
  RoomSessionResponse,
  RoomView,
} from '@/lib/roomProtocol'

export interface RoomConnection extends RoomSession {
  initialRoom?: RoomView
}

export class RoomRequestError extends Error {
  readonly status: number

  constructor(message: string, status: number) {
    super(message)
    this.status = status
  }
}

async function request<T>(path: string, options: {
  body?: object
  token?: string
  signal?: AbortSignal
  admissionKey?: string
} = {}): Promise<T> {
  const headers = new Headers({ Accept: 'application/json' })
  if (options.token) headers.set('Authorization', `Bearer ${options.token}`)
  if (options.body) headers.set('Content-Type', 'application/json')
  if (options.admissionKey) headers.set('Idempotency-Key', options.admissionKey)
  const timeout = AbortSignal.timeout(10_000)

  const response = await fetch(path, {
    method: options.body ? 'POST' : 'GET',
    headers,
    body: options.body ? JSON.stringify(options.body) : undefined,
    signal: options.signal ? AbortSignal.any([options.signal, timeout]) : timeout,
    cache: 'no-store',
  })

  if (!response.ok) {
    const details = await response.json().catch(() => null)
    const message = typeof details?.error === 'string' ? details.error : 'The room service did not complete your request.'
    throw new RoomRequestError(message, response.status)
  }

  return response.status === 204 ? undefined as T : await response.json() as T
}

const roomPath = (roomId: string) => `/api/rooms/${encodeURIComponent(roomId)}`

type AdmissionKind = 'create' | 'join'
type AdmissionRequest = { fingerprint: string; key: string }
type AdmissionAttempt = AdmissionRequest & { expiresAt: number }
const pendingAdmissions = new Map<AdmissionKind, AdmissionAttempt[]>()
const MAX_PENDING_ADMISSIONS = 16
// Leave time for the server to receive the first request and enforce its own retry window.
const ADMISSION_ATTEMPT_TTL = 5 * 60_000

function loadPendingAdmissions(storageKey: string, now: number): AdmissionAttempt[] {
  const stored = readStored<AdmissionAttempt[] | AdmissionRequest>('sessionStorage', storageKey)
  if (Array.isArray(stored)) return stored
  return stored ? [{ ...stored, expiresAt: now + ADMISSION_ATTEMPT_TTL }] : []
}

async function admit(kind: AdmissionKind, path: string, body: CreateRoomRequest | JoinRoomRequest) {
  const storageKey = `blackjack:pending-room-${kind}:v1`
  const fingerprint = JSON.stringify([path, body])
  const now = Date.now()
  const pending = (pendingAdmissions.get(kind) ?? loadPendingAdmissions(storageKey, now)).filter(entry =>
    entry && typeof entry.fingerprint === 'string' && typeof entry.key === 'string' &&
    /^[a-f0-9]{32}$/.test(entry.key) && Number.isSafeInteger(entry.expiresAt) && entry.expiresAt > now
  )
  const previous = pending.find(entry => entry.fingerprint === fingerprint)
  const attempt: AdmissionAttempt = {
    fingerprint,
    key: previous?.key ??
      Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join(''),
    // Any submission can be the first one the server accepts.
    expiresAt: now + ADMISSION_ATTEMPT_TTL,
  }

  function saveAttempts(attempts: AdmissionAttempt[]) {
    pendingAdmissions.set(kind, attempts)
    writeStored('sessionStorage', storageKey, attempts.length ? attempts : null)
  }

  function clearAttempt() {
    const current = pendingAdmissions.get(kind) ?? []
    saveAttempts(current.filter(entry => entry !== attempt))
  }

  saveAttempts([...pending.filter(entry => entry.fingerprint !== fingerprint).slice(1 - MAX_PENDING_ADMISSIONS), attempt])

  try {
    const result = await request<RoomSessionResponse>(path, { body, admissionKey: attempt.key })
    clearAttempt()
    return result
  } catch (error) {
    if (error instanceof RoomRequestError && (error.status === 404 || error.status === 410)) clearAttempt()
    throw error
  }
}

export function createRoom(body: CreateRoomRequest) {
  return admit('create', '/api/rooms', body)
}

export function joinRoom(roomId: string, body: JoinRoomRequest) {
  return admit('join', `${roomPath(roomId)}/join`, body)
}

function endedSession(error: unknown): error is RoomRequestError {
  return error instanceof RoomRequestError && [401, 404, 410].includes(error.status)
}

function applyRoom(current: RoomView | undefined, incoming: RoomView) {
  return current && current.version >= incoming.version ? current : incoming
}

export function useGameSync(session: RoomConnection | null, onEnded: (message: string) => void) {
  const [rooms, setRooms] = useState<{ token: string; room: RoomView }>()
  const [pollError, setPollError] = useState<{ token: string; message: string }>()
  const [pendingToken, setPendingToken] = useState<string>()
  const activeRequest = useRef<{ token: string; controller: AbortController } | null>(null)
  const connection = useRef<{ token: string; controller: AbortController } | null>(null)

  const token = session?.token
  const room = rooms && rooms.token === token ? rooms.room : session?.initialRoom
  const connectionError = pollError && pollError.token === token ? pollError.message : undefined
  const pending = !!token && pendingToken === token

  useEffect(() => {
    if (!session) return

    const { token, roomId, initialRoom } = session
    const controller = new AbortController()
    connection.current = { token, controller }
    let timer = 0

    async function poll() {
      try {
        const snapshot = await request<RoomView>(roomPath(roomId), { token, signal: controller.signal })
        if (controller.signal.aborted) return

        setRooms((current) => {
          const previous = current?.token === token ? current.room : initialRoom
          const room = applyRoom(previous, snapshot)
          return current?.token === token && current.room === room ? current : { token, room }
        })
        setPollError(undefined)
        timer = window.setTimeout(() => { void poll() }, 1000)
      } catch (error) {
        if (controller.signal.aborted) return

        if (endedSession(error)) {
          onEnded(error.message)
          return
        }

        setPollError({ token, message: 'Connection interrupted. Reconnecting…' })
        timer = window.setTimeout(() => { void poll() }, 2500)
      }
    }

    void poll()

    return () => {
      controller.abort()
      if (connection.current?.controller === controller) connection.current = null
      if (activeRequest.current?.token === token) {
        activeRequest.current.controller.abort()
        activeRequest.current = null
      }
      window.clearTimeout(timer)
    }
  }, [session, onEnded])

  async function withSession<T>(operation: (session: RoomSession, signal: AbortSignal) => Promise<T>) {
    if (!session || connection.current?.token !== session.token || activeRequest.current?.token === session.token) {
      return undefined
    }

    const { token } = session
    const controller = new AbortController()
    activeRequest.current = { token, controller }
    setPendingToken(token)

    try {
      const result = await operation(session, controller.signal)
      return controller.signal.aborted ? undefined : result
    } catch (error) {
      if (controller.signal.aborted) return undefined

      if (endedSession(error)) {
        onEnded(error.message)
        return undefined
      }

      throw error
    } finally {
      if (activeRequest.current?.controller === controller) {
        activeRequest.current = null
        setPendingToken(undefined)
      }
    }
  }

  async function sendAction(action: RoomActionType, amount?: number) {
    if (!room) return

    await withSession(async ({ roomId, token }, signal) => {
      const snapshot = await request<RoomView>(`${roomPath(roomId)}/actions`, {
        token,
        signal,
        body: { version: room.version, action, amount },
      })
      if (signal.aborted) return

      setRooms((current) => {
        const previous = current?.token === token ? current.room : room
        return { token, room: applyRoom(previous, snapshot) }
      })
    })
  }

  async function leave() {
    return await withSession(async ({ roomId, token }, signal) => {
      await request(`${roomPath(roomId)}/leave`, { token, signal, body: {} })
      return true
    })
  }

  return { room, connectionError, pending, sendAction, leave }
}
