import test from "node:test"
import assert from "node:assert/strict"
import {
  computeDriftAdjustment,
  projectReferenceTime,
  MAX_RATE_DEVIATION,
  DRIFT_DEADBAND_SECONDS,
  FULL_CORRECTION_DRIFT_SECONDS,
  HARD_RESYNC_DRIFT_SECONDS,
  DRIFT_CORRECTION_DEBOUNCE_MS,
  type TimelineReference
} from "../src/lib/drift-correction"

const makeRef = (
  overrides: Partial<TimelineReference> = {}
): TimelineReference => ({
  anchoredAtLocalMs: 1_000_000,
  currentTime: 60,
  playbackRate: 1,
  playing: true,
  ...overrides
})

const adjust = (localTime: number, ref: TimelineReference, nowMs: number) =>
  computeDriftAdjustment(
    localTime,
    ref,
    nowMs,
    nowMs - DRIFT_CORRECTION_DEBOUNCE_MS
  )

test("projection advances at the reference rate while playing", () => {
  const ref = makeRef({ playbackRate: 1.5 })
  assert.equal(projectReferenceTime(ref, 1_000_000 + 10_000), 60 + 15)
})

test("projection is frozen while the reference is paused", () => {
  const ref = makeRef({ playing: false })
  assert.equal(projectReferenceTime(ref, 1_000_000 + 60_000), 60)
})

test("no correction inside the deadband", () => {
  const ref = makeRef()
  const now = 1_000_000 + 10_000 // projected time = 70
  assert.deepEqual(adjust(70 + DRIFT_DEADBAND_SECONDS, ref, now), {
    multiplier: 1,
    resyncTo: null
  })
  assert.deepEqual(adjust(70 - DRIFT_DEADBAND_SECONDS, ref, now), {
    multiplier: 1,
    resyncTo: null
  })
})

test("local ahead slows down, local behind speeds up", () => {
  const ref = makeRef()
  const now = 1_000_000 + 10_000 // projected time = 70

  const ahead = adjust(71, ref, now)
  assert.ok(ahead.multiplier < 1, "ahead => slow down")
  assert.ok(ahead.multiplier >= 1 - MAX_RATE_DEVIATION)

  const behind = adjust(69, ref, now)
  assert.ok(behind.multiplier > 1, "behind => speed up")
  assert.ok(behind.multiplier <= 1 + MAX_RATE_DEVIATION)
})

test("correction scales with drift and caps at +/-5%", () => {
  const ref = makeRef()
  const now = 1_000_000 // projected time = 60

  const half = adjust(60 + FULL_CORRECTION_DRIFT_SECONDS / 2, ref, now)
  assert.ok(
    Math.abs(half.multiplier - (1 - MAX_RATE_DEVIATION / 2)) < 1e-9,
    `half drift => half correction, got ${half.multiplier}`
  )

  const full = adjust(60 + FULL_CORRECTION_DRIFT_SECONDS, ref, now)
  assert.ok(Math.abs(full.multiplier - (1 - MAX_RATE_DEVIATION)) < 1e-9)

  const beyondFull = adjust(60 + FULL_CORRECTION_DRIFT_SECONDS + 1, ref, now)
  assert.ok(
    Math.abs(beyondFull.multiplier - (1 - MAX_RATE_DEVIATION)) < 1e-9,
    "still capped at 5% below the hard-resync threshold"
  )
})

test("large drift triggers a hard resync instead of rate correction", () => {
  const ref = makeRef()
  const now = 1_000_000 + 10_000 // projected time = 70
  const adjustment = adjust(70 + HARD_RESYNC_DRIFT_SECONDS + 1, ref, now)
  assert.equal(adjustment.multiplier, 1)
  assert.equal(adjustment.resyncTo, 70)
})

test("a paused reference never corrects", () => {
  const ref = makeRef({ playing: false })
  assert.deepEqual(adjust(1000, ref, 1_000_000 + 10_000), {
    multiplier: 1,
    resyncTo: null
  })
})

test("multiplier never exceeds the +/-5% cap", () => {
  const ref = makeRef()
  for (
    let drift = -HARD_RESYNC_DRIFT_SECONDS;
    drift <= HARD_RESYNC_DRIFT_SECONDS;
    drift += 0.05
  ) {
    const adjustment = adjust(60 + drift, ref, 1_000_000)
    if (adjustment.resyncTo !== null) continue
    assert.ok(adjustment.multiplier >= 1 - MAX_RATE_DEVIATION - 1e-9)
    assert.ok(adjustment.multiplier <= 1 + MAX_RATE_DEVIATION + 1e-9)
  }
})

test("no correction within the debounce window after a control change", () => {
  const ref = makeRef()
  const now = 1_000_000 + 10_000 // projected time = 70
  const lastControlChangeAt = now - DRIFT_CORRECTION_DEBOUNCE_MS + 1

  assert.deepEqual(computeDriftAdjustment(71, ref, now, lastControlChangeAt), {
    multiplier: 1,
    resyncTo: null
  })
  // hard resync is debounced as well
  assert.deepEqual(
    computeDriftAdjustment(1000, ref, now, lastControlChangeAt),
    {
      multiplier: 1,
      resyncTo: null
    }
  )
})

test("correction kicks off once the debounce window has passed", () => {
  const ref = makeRef()
  const now = 1_000_000 + 10_000 // projected time = 70
  const lastControlChangeAt = now - DRIFT_CORRECTION_DEBOUNCE_MS

  const adjustment = computeDriftAdjustment(71, ref, now, lastControlChangeAt)
  assert.ok(adjustment.multiplier < 1)
  assert.equal(adjustment.resyncTo, null)
})

test("a control change during correction debounces it again", () => {
  const ref = makeRef()
  const now = 1_000_000 + 10_000
  const before = computeDriftAdjustment(71, ref, now, now - 60_000)
  assert.ok(before.multiplier < 1)

  const after = computeDriftAdjustment(71, ref, now, now - 1000)
  assert.deepEqual(after, { multiplier: 1, resyncTo: null })
})
