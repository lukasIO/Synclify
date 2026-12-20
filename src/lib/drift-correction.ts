export const MAX_RATE_DEVIATION = 0.05
export const DRIFT_DEADBAND_SECONDS = 0.25
export const FULL_CORRECTION_DRIFT_SECONDS = 2
export const HARD_RESYNC_DRIFT_SECONDS = 5
export const DRIFT_CHECK_INTERVAL_MS = 10_000
export const DRIFT_CORRECTION_DEBOUNCE_MS = 5000
export const RATE_EPSILON = 0.001

export type TimelineReference = {
  anchoredAtLocalMs: number
  currentTime: number
  playbackRate: number
  playing: boolean
}

export type DriftAdjustment = {
  multiplier: number
  resyncTo: number | null
}

export function projectReferenceTime(
  ref: TimelineReference,
  nowMs: number
): number {
  if (!ref.playing) return ref.currentTime
  const elapsedSeconds = (nowMs - ref.anchoredAtLocalMs) / 1000
  return ref.currentTime + elapsedSeconds * ref.playbackRate
}

export function computeDriftAdjustment(
  localTime: number,
  ref: TimelineReference,
  nowMs: number,
  lastControlChangeAtMs: number
): DriftAdjustment {
  if (!ref.playing) {
    return { multiplier: 1, resyncTo: null }
  }

  if (nowMs - lastControlChangeAtMs < DRIFT_CORRECTION_DEBOUNCE_MS) {
    return { multiplier: 1, resyncTo: null }
  }

  const projected = projectReferenceTime(ref, nowMs)
  const drift = localTime - projected
  const absDrift = Math.abs(drift)

  if (absDrift > HARD_RESYNC_DRIFT_SECONDS) {
    return { multiplier: 1, resyncTo: projected }
  }

  if (absDrift <= DRIFT_DEADBAND_SECONDS) {
    return { multiplier: 1, resyncTo: null }
  }

  const correction =
    Math.min(absDrift / FULL_CORRECTION_DRIFT_SECONDS, 1) * MAX_RATE_DEVIATION
  const multiplier = drift > 0 ? 1 - correction : 1 + correction

  return { multiplier, resyncTo: null }
}
