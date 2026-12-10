import { useEffect, useRef } from 'react'
import { api, SESSION_TIMEOUT_EVENT } from '@/api/client'

const ACTIVITY_EVENTS = ['mousemove', 'keydown', 'click', 'scroll', 'touchstart'] as const

/** Ignore activity events closer together than this (mousemove/scroll fire constantly). */
const ACTIVITY_THROTTLE_MS = 1_000
/** Minimum gap between "activity burst" touches. */
const TOUCH_BURST_MIN_MS = 30_000
/** Periodic touch cadence (only sent when there was activity since the last touch). */
const TOUCH_INTERVAL_MS = 60_000
/** How often we compare idle time against the limit. */
const IDLE_CHECK_MS = 15_000
/** How often we re-read the configured timeout from the server. */
const TIMEOUT_POLL_MS = 5 * 60_000

const STORAGE_KEY = 'tri:lastActivityAt'

export const DEFAULT_SESSION_TIMEOUT_MINUTES = 15

function readSharedActivity(): number {
  try {
    const n = Number(window.localStorage.getItem(STORAGE_KEY))
    return Number.isFinite(n) ? n : 0
  } catch {
    return 0
  }
}

function writeSharedActivity(ts: number) {
  try {
    window.localStorage.setItem(STORAGE_KEY, String(ts))
  } catch {
    /* storage unavailable */
  }
}

type Options = {
  /** Only track while the user is signed in. */
  enabled: boolean
  /** Inactivity limit; falls back to 15 when missing/invalid. */
  timeoutMinutes?: number | null
  /** Called once when the session is considered expired (inactivity or server 401 SESSION_TIMEOUT). */
  onExpire: () => void | Promise<void>
}

/**
 * Client-side idle tracking that mirrors the server's inactivity timeout.
 *  - records user activity (throttled) and keeps the server session alive via POST /api/session/touch
 *  - expires the session locally once the user has been idle for `timeoutMinutes`
 *  - expires it when any API call reports 401 SESSION_TIMEOUT
 *  - re-reads the configured timeout from GET /api/session/timeout (which does not extend the session)
 */
export function useSessionTimeout({ enabled, timeoutMinutes, onExpire }: Options) {
  const onExpireRef = useRef(onExpire)
  onExpireRef.current = onExpire

  const minutes =
    typeof timeoutMinutes === 'number' && Number.isFinite(timeoutMinutes) && timeoutMinutes > 0
      ? timeoutMinutes
      : DEFAULT_SESSION_TIMEOUT_MINUTES
  const timeoutMsRef = useRef(minutes * 60_000)
  timeoutMsRef.current = minutes * 60_000

  useEffect(() => {
    if (!enabled) return

    const now = Date.now()
    let lastActivity = now
    let lastRecorded = 0
    let lastTouch = now
    let expired = false
    let touching = false

    writeSharedActivity(now)

    const expire = () => {
      if (expired) return
      expired = true
      void Promise.resolve(onExpireRef.current()).catch(() => {
        /* redirect happens regardless */
      })
    }

    const idleSince = () => Math.max(lastActivity, readSharedActivity())

    const checkIdle = () => {
      if (expired) return
      if (Date.now() - idleSince() >= timeoutMsRef.current) expire()
    }

    const touch = async () => {
      if (expired || touching) return
      touching = true
      lastTouch = Date.now()
      try {
        await api('/api/session/touch', { method: 'POST' })
      } catch {
        /* 401 SESSION_TIMEOUT is surfaced through SESSION_TIMEOUT_EVENT by the api client */
      } finally {
        touching = false
      }
    }

    const onActivity = () => {
      if (expired) return
      const t = Date.now()
      // If the tab slept past the limit, don't let a stray mouse move resurrect the session.
      if (t - idleSince() >= timeoutMsRef.current) {
        expire()
        return
      }
      if (t - lastRecorded < ACTIVITY_THROTTLE_MS) return
      lastRecorded = t
      lastActivity = t
      writeSharedActivity(t)
      if (t - lastTouch >= TOUCH_BURST_MIN_MS) void touch()
    }

    const onVisible = () => {
      if (document.visibilityState === 'visible') checkIdle()
    }

    const onServerTimeout = () => expire()

    for (const ev of ACTIVITY_EVENTS) {
      window.addEventListener(ev, onActivity, { passive: true, capture: ev === 'scroll' })
    }
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('focus', checkIdle)
    window.addEventListener(SESSION_TIMEOUT_EVENT, onServerTimeout)

    const idleTimer = window.setInterval(checkIdle, IDLE_CHECK_MS)
    const touchTimer = window.setInterval(() => {
      if (lastActivity > lastTouch) void touch()
    }, TOUCH_INTERVAL_MS)

    // Pick up admin changes to the timeout setting. This endpoint is exempt from activity tracking.
    const pollTimeout = async () => {
      try {
        const res = await api<{ timeoutMinutes?: number; timeoutMs?: number }>('/api/session/timeout')
        const ms = Number(res?.timeoutMs) || Number(res?.timeoutMinutes) * 60_000
        if (Number.isFinite(ms) && ms > 0) timeoutMsRef.current = ms
      } catch {
        /* keep current value */
      }
    }
    void pollTimeout()
    const pollTimer = window.setInterval(() => void pollTimeout(), TIMEOUT_POLL_MS)

    return () => {
      for (const ev of ACTIVITY_EVENTS) {
        window.removeEventListener(ev, onActivity, { capture: ev === 'scroll' })
      }
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('focus', checkIdle)
      window.removeEventListener(SESSION_TIMEOUT_EVENT, onServerTimeout)
      window.clearInterval(idleTimer)
      window.clearInterval(touchTimer)
      window.clearInterval(pollTimer)
    }
  }, [enabled])
}
