// Offline check of the Moscow-time conversion and the tariff rules. Loads the
// shipped src/client.js in a stubbed DOM, then drives its pure functions — so
// the code under test is the code the browser gets. No network, no react.
import { readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'

const source = await readFile(new URL('../src/client.js', import.meta.url), 'utf8')

let factory = null
globalThis.window = { __ModuleLoader__: { load: (entry) => { factory = entry.factory } } }
globalThis.document = {}
// eslint-disable-next-line no-new-func
new Function(source)()
assert.notEqual(factory, null, 'client.js registered a module')

const fakeReact = { createElement: () => null, useState: () => [null, () => {}], useEffect: () => {} }
const mod = factory(() => fakeReact)
const T = mod.__test

const OFFSET = -300 // Moscow is 5 hours behind Beijing, both zones fixed.
const BANDS_MSK = [240, 420, 540, 780] // 04:00, 07:00, 09:00, 13:00

// ── zone shift ──────────────────────────────────────────────────────────────
const live = T.readClocks()
assert.equal(live.offsetMin, OFFSET, 'Moscow offset read from Intl')
for (let i = 0; i < T.BOUNDS.length; i++) {
  assert.equal(T.shiftMin(T.BOUNDS[i], OFFSET), BANDS_MSK[i], 'peak boundary ' + i + ' in MSK')
}

// ── helper: build both clock reads for a Beijing wall time ──────────────────
function clocksAt(y, mo, d, h, m) {
  const ordinal = T.dayOrdinal(y, mo, d) * 1440 + h * 60 + m + OFFSET
  const localOrdinal = Math.floor(ordinal / 1440)
  const localMin = ordinal - localOrdinal * 1440
  const localDate = T.ordinalToParts(localOrdinal)
  return {
    pricing: { y: y, mo: mo, d: d, h: h, m: m, s: 0, weekday: T.weekdayOf(T.dayOrdinal(y, mo, d)) },
    display: {
      y: localDate.y, mo: localDate.mo, d: localDate.d,
      h: Math.floor(localMin / 60), m: localMin % 60, s: 0,
      weekday: T.weekdayOf(localOrdinal),
    },
    offsetMin: OFFSET,
  }
}

const noCalendar = () => null
const MON = { y: 2026, mo: 12, d: 7 } // Monday
assert.equal(T.weekdayOf(T.dayOrdinal(MON.y, MON.mo, MON.d)), 1, '2026-12-07 is a Monday')

// ── weekday peak windows, read in Moscow time ───────────────────────────────
const peakMorning = T.compute(clocksAt(2026, 12, 7, 10, 0), noCalendar)
assert.equal(peakMorning.peak, true, 'Beijing 10:00 is peak')
assert.equal(peakMorning.clock, '05:00:00', 'clock is Moscow time')
assert.equal(peakMorning.nextMin, 420, 'next boundary 07:00 MSK')
assert.equal(peakMorning.daysAhead, 0)
assert.equal(T.fmtBoundaryLabel(peakMorning), '07:00')

const betweenWindows = T.compute(clocksAt(2026, 12, 7, 13, 0), noCalendar)
assert.equal(betweenWindows.peak, false, 'Beijing 13:00 is off-peak')
assert.equal(betweenWindows.nextMin, 540, 'next window 09:00 MSK')
assert.equal(T.fmtBoundaryLabel(betweenWindows), '09:00')

// Beijing Monday 02:00 is 21:00 on Sunday in Moscow, so the next window is
// already "tomorrow" for the reader even though it is the same Beijing day.
const night = T.compute(clocksAt(2026, 12, 7, 2, 0), noCalendar)
assert.equal(night.peak, false)
assert.equal(night.clock, '21:00:00')
assert.equal(night.nextMin, 240, 'next window 04:00 MSK')
assert.equal(night.daysAhead, 1)
assert.equal(T.fmtBoundaryLabel(night), 'завтра 04:00')

// ── weekend: valley all day, next peak is Monday 04:00 Moscow ───────────────
const saturday = T.compute(clocksAt(2026, 12, 5, 10, 0), noCalendar)
assert.equal(saturday.day.kind, 'weekend')
assert.equal(saturday.peak, false, 'weekend is never peak')
assert.equal(saturday.nextMin, 240)
assert.equal(saturday.daysAhead, 2, 'Saturday → Monday')
assert.equal(T.fmtBoundaryLabel(saturday), 'пн 04:00')

// ── statutory holiday on a weekday is valley all day ────────────────────────
const calendar = (year) => (year === 2026
  ? { '2026-12-07': { name: '国庆节', off: true } }
  : null)
const holiday = T.compute(clocksAt(2026, 12, 7, 10, 0), calendar)
assert.equal(holiday.day.kind, 'holiday')
assert.equal(holiday.peak, false, 'holiday on a Monday is valley all day')
assert.equal(holiday.daysAhead, 1, 'next peak is the next working day')

// ── the display clock and the countdown agree ───────────────────────────────
// Beijing 11:00 → 06:00 MSK, one hour before the 07:00 boundary.
const lastHour = T.compute(clocksAt(2026, 12, 7, 11, 0), noCalendar)
assert.equal(lastHour.clock, '06:00:00')
assert.equal(lastHour.secsToNext, 3600, 'one hour until the boundary in MSK')

console.log('ok — Moscow conversion and tariff rules verified')
console.log('  2026-12-07 10:00 Beijing →', peakMorning.clock, 'MSK, peak:', peakMorning.peak, ', until', T.fmtBoundaryLabel(peakMorning))
console.log('  2026-12-05 10:00 Beijing → weekend, next peak', T.fmtBoundaryLabel(saturday))

// ── what the chip says right now ────────────────────────────────────────────
const nowClocks = T.readClocks()
const liveState = T.compute(nowClocks)
const stateWord = liveState.peak
  ? 'Час пик'
  : (liveState.day.kind === 'weekend' ? 'Выходной' : (liveState.day.kind === 'holiday' ? 'Праздник' : 'Вне пика'))
console.log('  сейчас:', stateWord, liveState.clock, 'МСК ·', T.fmtBoundaryLabel(liveState),
  '· peak:', liveState.peak, '· offset', nowClocks.offsetMin, 'мин')

