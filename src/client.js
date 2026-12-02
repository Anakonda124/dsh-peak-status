/**
 * dsh-peak-status — browser half, Russian / Moscow-time fork.
 *
 * A compact status chip in the session header's right-aligned utilities strip
 * (conversation.session.header.utilities) — the very top of the conversation —
 * themed with the web UI's native --dsw-alias-* variables so it blends into the
 * interface.
 *
 * DeepSeek's peak/valley pricing is defined on BEIJING time:
 *   weekdays peak:   09:00–12:00 and 14:00–18:00 (Beijing)
 *   weekends:        Saturday & Sunday all day at the valley price
 *   off-peak:        everything else (half of the peak price)
 * That policy does not move for us, so the pricing logic stays anchored to
 * Asia/Shanghai — only the CLOCK and the window labels are rendered in the
 * reader's zone, Europe/Moscow (UTC+3, no DST):
 *   Beijing 09:00–12:00 → Moscow 04:00–07:00
 *   Beijing 14:00–18:00 → Moscow 09:00–13:00
 * Both zones keep a fixed whole-hour offset, so a boundary converts by adding
 * one constant number of minutes; that constant is read from Intl on every
 * tick instead of being hardcoded, and the display clock comes straight from
 * Intl as well, so the two can never disagree.
 *
 * The Chinese official work calendar still decides which days may peak at all:
 * 中国法定节假日 and 调休上班的周末 are valley for the whole day — only ordinary
 * Monday–Friday working days can peak. It is fetched over the network (the
 * host half serves it same-origin, a CORS-capable public source and finally the
 * plain weekend rule are the fallbacks) and cached in localStorage.
 *
 * Red = peak (bold), green = off-peak; live Moscow clock, countdown to the next
 * transition, click to expand a small popover with the full detail. Mounted
 * persistently through the profile's bundle patch, so it survives restarts.
 */
(function () {
  // The host client-modules expects a bundle to register the id of the entry
  // it is mounted as — the package name ("@local/dsh-peak-status" for a
  // profile @local install, "dsh-peak-status" when installed from npm).
  //
  // Single-file loads use /plugins/<id>/client.js, so the id is derivable
  // from document.currentScript.src. Since dsh 0.1.2-alpha.3 the web shell
  // may serve plugin bundles as one shared combo script
  // (/plugins/??<id>/client.js,<id2>/client.js&rev=...) — currentScript.src
  // then names every bundle in the batch, not this one. Fall back to
  // scanning the combo URL for our own package leaf, which is present in
  // both install shapes.
  var MODULE_ID = (function () {
    var OWN = 'dsh-peak-status'
    try {
      var el = document.currentScript
      if (el && el.src) {
        var src = el.src
        var single = /\/plugins\/([^/]+)\/client\.js(?:\?|$)/.exec(src)
        if (single) return decodeURIComponent(single[1])
        var combo = /\/plugins\/\?\?([^&]+)/.exec(src)
        if (combo) {
          var parts = combo[1].split(',')
          for (var i = 0; i < parts.length; i++) {
            var m = /^(.+?)\/client\.js$/.exec(parts[i])
            if (m && decodeURIComponent(m[1]).split('/').pop() === OWN) {
              return decodeURIComponent(m[1])
            }
          }
        }
      }
    } catch (error) { /* ignore */ }
    return null
  })()

  var MODULE_FACTORY = (require) => {
    var module = { exports: {} }
    var exports = module.exports
    Object.defineProperty(exports, Symbol.toStringTag, { value: 'Module' })

    var react = require('react')

    // The tariff is published in Beijing time; the reader lives in Moscow time.
    var PRICING_TZ = 'Asia/Shanghai'
    var DISPLAY_TZ = 'Europe/Moscow'
    // Weekday peak window boundaries in minutes of the PRICING day:
    // 09:00, 12:00, 14:00, 18:00 Beijing.
    var BOUNDS = [540, 720, 840, 1080]
    // Short Russian weekday names, ISO weekday 1..7.
    var WEEKDAY_LABELS = ['пн', 'вт', 'ср', 'чт', 'пт', 'сб', 'вс']

    // The calendar upstream returns Chinese festival names; these are the ones
    // that actually appear, so a Russian reader gets a readable label.
    var HOLIDAY_NAMES = {
      '元旦': 'Новый год',
      '春节': 'Китайский Новый год',
      '清明节': 'Цинмин',
      '劳动节': 'День труда',
      '端午节': 'Праздник драконьих лодок',
      '中秋节': 'Праздник середины осени',
      '国庆节': 'День образования КНР',
      '中秋节、国庆节': 'Праздник середины осени и День образования КНР',
    }

    var FONT = 'var(--dsw-font-family, system-ui, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif)'
    var DIM = 'var(--dsw-alias-label-secondary, var(--dsh-text-dim, #8a8f98))'
    var PEAK_COLOR = 'var(--dsw-alias-state-error-primary, #e5484d)'
    var OFF_COLOR = 'var(--dsw-alias-state-success-primary, #30a46c)'

    var FORMATTER_CACHE = {}

    /** One cached Intl formatter per zone; the chip reads the clock every second. */
    function formatterFor(tz) {
      var found = FORMATTER_CACHE[tz]
      if (found === undefined) {
        found = new Intl.DateTimeFormat('en-GB', {
          timeZone: tz, hour12: false, weekday: 'short',
          year: 'numeric', month: '2-digit', day: '2-digit',
          hour: '2-digit', minute: '2-digit', second: '2-digit',
        })
        FORMATTER_CACHE[tz] = found
      }
      return found
    }

    /**
     * Wall-clock parts of one zone at the current instant.
     * `mo` is the month, `weekday` is ISO 1=Mon … 7=Sun.
     */
    function zoneParts(tz) {
      var parts = formatterFor(tz).formatToParts(new Date())
      var get = function (type) {
        for (var i = 0; i < parts.length; i++) {
          if (parts[i].type === type) return parts[i].value
        }
        return ''
      }
      var wdMap = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 }
      return {
        y: Number(get('year')),
        mo: Number(get('month')),
        d: Number(get('day')),
        // h23 keeps midnight at 00; the modulo also survives engines that
        // answer 24 for midnight despite hour12: false.
        h: Number(get('hour')) % 24,
        m: Number(get('minute')),
        s: Number(get('second')),
        weekday: wdMap[get('weekday')] || 1,
      }
    }

    /** Wall clock of a parts object as minutes since 1970-01-01 in its own zone. */
    function wallMinutes(t) {
      return dayOrdinal(t.y, t.mo, t.d) * 1440 + t.h * 60 + t.m
    }

    /**
     * Both clock reads for one tick. `pricing` drives the tariff logic (day
     * classification, window boundaries), `display` is what the reader sees,
     * and `offsetMin` is the constant shift from the pricing day to the
     * display day — read from Intl, not hardcoded.
     */
    function readClocks() {
      var pricing = zoneParts(PRICING_TZ)
      var display = zoneParts(DISPLAY_TZ)
      return {
        pricing: pricing,
        display: display,
        offsetMin: wallMinutes(display) - wallMinutes(pricing),
      }
    }

    // ── Holiday calendar (network + local cache) ─────────────────────────
    // Source priority: host half's same-origin route → browser-reachable CORS
    // source → plain weekend rule. When everything fails the chip still works
    // and the detail panel only marks the calendar as not synced.
    var CAL_ROUTE = '/dsh-peak-status/holiday/'
    var CAL_CORS_URL = function (year) { return 'https://api.apihubs.cn/holiday/get?year=' + year + '&size=400' }
    var CAL_TTL_MS = 24 * 60 * 60 * 1000
    var CAL_TIMEOUT_MS = 8000
    var CAL_KEY = 'dsh-peak-status:holiday:'
    var CAL_SCAN_LIMIT = 40

    /** year → { days, source, fetchedAt }；pending[year] blocks duplicate fetches. */
    var cal = { years: {}, pending: {}, listeners: [] }

    /** Subscribe to calendar changes; returns an unsubscribe function. */
    function calSubscribe(listener) {
      cal.listeners.push(listener)
      return function () {
        var index = cal.listeners.indexOf(listener)
        if (index >= 0) cal.listeners.splice(index, 1)
      }
    }

    function calNotify() {
      for (var i = 0; i < cal.listeners.length; i++) {
        try { cal.listeners[i]() } catch (error) { /* one bad subscriber must not break the rest */ }
      }
    }

    /** 'YYYY-MM-DD' — the calendar key. */
    function dayKey(y, mo, d) { return y + '-' + pad(mo) + '-' + pad(d) }

    /** Days since 1970-01-01; UTC arithmetic dodges local zones and DST. */
    function dayOrdinal(y, mo, d) { return Math.round(Date.UTC(y, mo - 1, d) / 86400000) }
    function ordinalToParts(ordinal) {
      var at = new Date(ordinal * 86400000)
      return { y: at.getUTCFullYear(), mo: at.getUTCMonth() + 1, d: at.getUTCDate() }
    }
    /** 1970-01-01 was a Thursday → ISO 1=Mon … 7=Sun. */
    function weekdayOf(ordinal) { return ((ordinal + 3) % 7 + 7) % 7 + 1 }

    function storageGet(key) {
      try { return window.localStorage.getItem(key) } catch (error) { return null }
    }
    function storageSet(key, value) {
      try { window.localStorage.setItem(key, value) } catch (error) { /* private mode / quota: ignore */ }
    }

    /** `20261001` or `2026-10-01` → `2026-10-01`; anything else → null. */
    function toIsoDate(value) {
      if (typeof value === 'string') return /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : null
      if (typeof value !== 'number' || !isFinite(value)) return null
      var text = String(Math.trunc(value))
      return /^\d{8}$/.test(text) ? text.slice(0, 4) + '-' + text.slice(4, 6) + '-' + text.slice(6, 8) : null
    }

    /** Keep only well-formed rows so a dirty cache cannot break the UI. */
    function sanitizeDays(days) {
      if (days === null || typeof days !== 'object') return null
      var out = {}
      var count = 0
      for (var key in days) {
        if (!Object.prototype.hasOwnProperty.call(days, key)) continue
        var row = days[key]
        if (row === null || typeof row !== 'object' || typeof row.off !== 'boolean') continue
        out[key] = { name: typeof row.name === 'string' ? row.name : '', off: row.off }
        count++
      }
      return count > 0 ? out : null
    }

    /** jiejiariapi: { 'YYYY-MM-DD': { date, name, isOffDay } }, special days only. */
    function fromJiejiariapi(payload) {
      if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) return null
      var days = {}
      var count = 0
      for (var key in payload) {
        if (!Object.prototype.hasOwnProperty.call(payload, key)) continue
        var row = payload[key]
        if (row === null || typeof row !== 'object' || typeof row.isOffDay !== 'boolean') continue
        var date = toIsoDate(row.date === undefined ? key : row.date)
        if (date === null) continue
        days[date] = { name: typeof row.name === 'string' ? row.name : '', off: row.isOffDay }
        count++
      }
      return count > 0 ? days : null
    }

    /**
     * apihubs: { data: { list: [ { date: 20261001, holiday_recess, holiday_overtime } ] } }.
     * Festival-coded numbers: holiday_recess=1 is a day off, holiday_overtime
     * other than 10 marks a 调休 makeup workday. These rows carry no name.
     */
    function fromApihubs(payload) {
      if (payload === null || typeof payload !== 'object') return null
      var data = payload.data !== null && typeof payload.data === 'object' ? payload.data : payload
      var list = Array.isArray(data.list) ? data.list : (Array.isArray(data) ? data : null)
      if (list === null) return null
      var days = {}
      var count = 0
      for (var i = 0; i < list.length; i++) {
        var row = list[i]
        if (row === null || typeof row !== 'object') continue
        var date = toIsoDate(row.date)
        if (date === null) continue
        var off = row.holiday_recess === 1
        var overtime = typeof row.holiday_overtime === 'number' && row.holiday_overtime !== 10
        if (!off && !overtime) continue
        days[date] = { name: '', off: off }
        count++
      }
      return count > 0 ? days : null
    }

    /** Normalize any supported payload (host route / jiejiariapi / apihubs). */
    function normalizeCalendar(payload) {
      if (payload === null || typeof payload !== 'object') return null
      if (payload.days !== undefined) return sanitizeDays(payload.days)
      return fromJiejiariapi(payload) || fromApihubs(payload)
    }

    /** JSON fetch with a timeout; without fetch support fail into the next fallback. */
    function fetchJson(url) {
      return new Promise(function (resolve, reject) {
        if (typeof fetch !== 'function') { reject(new Error('fetch unavailable')); return }
        var controller = typeof AbortController === 'function' ? new AbortController() : null
        var timer = setTimeout(function () {
          if (controller !== null) controller.abort()
          reject(new Error('timeout'))
        }, CAL_TIMEOUT_MS)
        var options = { headers: { accept: 'application/json' } }
        if (controller !== null) options.signal = controller.signal
        fetch(url, options).then(function (response) {
          if (!response.ok) throw new Error('HTTP ' + response.status)
          return response.json()
        }).then(function (json) {
          clearTimeout(timer)
          resolve(json)
        }, function (error) {
          clearTimeout(timer)
          reject(error)
        })
      })
    }

    /** Read the cache: memory → localStorage. */
    function cachedYear(year) {
      var entry = cal.years[year]
      if (entry !== undefined) return entry
      var raw = storageGet(CAL_KEY + year)
      if (raw === null) return null
      var parsed = null
      try { parsed = JSON.parse(raw) } catch (error) { return null }
      if (parsed === null || typeof parsed !== 'object') return null
      var days = sanitizeDays(parsed.days)
      if (days === null) return null
      entry = { days: days, source: String(parsed.source || 'cache'), fetchedAt: Number(parsed.fetchedAt) || 0 }
      cal.years[year] = entry
      return entry
    }

    /** Fetch one year: same-origin route first (carries festival names), then CORS. */
    function loadYear(year) {
      return fetchJson(CAL_ROUTE + year).then(function (payload) {
        var days = normalizeCalendar(payload)
        if (days === null) return null
        return {
          days: days,
          source: String(payload === null || payload === undefined || payload.source === undefined ? 'host' : payload.source),
          fetchedAt: Date.now(),
        }
      }, function () { return null }).then(function (entry) {
        if (entry !== null) return entry
        return fetchJson(CAL_CORS_URL(year)).then(function (payload) {
          var days = normalizeCalendar(payload)
          return days === null ? null : { days: days, source: 'apihubs', fetchedAt: Date.now() }
        }, function () { return null })
      })
    }

    /** Top a year up in the background when needed; fresh cache or in-flight → return. */
    function ensureYear(year) {
      var entry = cachedYear(year)
      if (entry !== null && Date.now() - entry.fetchedAt < CAL_TTL_MS) return
      if (cal.pending[year] === true) return
      cal.pending[year] = true
      loadYear(year).then(function (loaded) {
        cal.pending[year] = false
        if (loaded === null) { calNotify(); return }
        cal.years[year] = loaded
        storageSet(CAL_KEY + year, JSON.stringify({ source: loaded.source, fetchedAt: loaded.fetchedAt, days: loaded.days }))
        calNotify()
      }, function () {
        cal.pending[year] = false
        calNotify()
      })
    }

    /** The calendar for a year; not synced/not cached → null, caller falls back. */
    function daysOfYear(year) {
      var entry = cachedYear(year)
      return entry === null ? null : entry.days
    }

    /** Calendar sync line in the detail card. */
    function calStatusText(year) {
      if (cal.years[year] !== undefined) return 'синхронизирован · ' + cal.years[year].source
      if (cal.pending[year] === true) return 'синхронизация…'
      return 'нет данных · по правилу выходных'
    }

    /**
     * "Can this day have peak windows at all, and what kind of day is it".
     *
     * Official wording (DeepSeek API peak/valley note): 中国法定节假日 and
     * 调休上班的周末 are billed at the valley price for the whole day. So only
     * ordinary Monday–Friday working days can peak:
     *   statutory holiday        → valley all day (even on a Monday)
     *   Saturday/Sunday (incl. 调休 makeup) → valley all day
     *   other Monday–Friday      → peak 09:00–12:00 / 14:00–18:00 Beijing
     * Without a calendar it degrades to the plain weekend rule — identical for
     * ordinary weeks, the only difference being a holiday on a weekday.
     *
     * @param key - 'YYYY-MM-DD'.
     * @param weekday - ISO 1=Mon … 7=Sun.
     * @param days - that year's normalized calendar, or null.
     * @returns {rest, kind, name}, kind ∈ holiday | makeup | weekend | weekday.
     */
    function classifyDay(key, weekday, days) {
      var row = days === null || days === undefined ? null : days[key]
      var weekend = weekday === 6 || weekday === 7
      var name = row === undefined || row === null ? '' : (row.name || '')
      if (row !== undefined && row !== null && row.off === true) {
        return { rest: true, kind: 'holiday', name: name }
      }
      if (weekend) {
        // A 调休 makeup weekend is still valley all day — only the label changes.
        return { rest: true, kind: row === undefined || row === null ? 'weekend' : 'makeup', name: name }
      }
      return { rest: false, kind: 'weekday', name: name }
    }

    function classifyOrdinal(ordinal, daysOf) {
      var parts = ordinalToParts(ordinal)
      return classifyDay(dayKey(parts.y, parts.mo, parts.d), weekdayOf(ordinal), daysOf(parts.y))
    }

    /** Next turn: a remaining boundary today, or 09:00 on the next working day. */
    function nextTransition(ordinal, nowMin, daysOf) {
      if (!classifyOrdinal(ordinal, daysOf).rest) {
        for (var i = 0; i < BOUNDS.length; i++) {
          if (BOUNDS[i] > nowMin) return { ordinal: ordinal, min: BOUNDS[i] }
        }
      }
      for (var step = 1; step <= CAL_SCAN_LIMIT; step++) {
        var ahead = ordinal + step
        if (!classifyOrdinal(ahead, daysOf).rest) return { ordinal: ahead, min: BOUNDS[0] }
      }
      return { ordinal: ordinal + 1, min: BOUNDS[0] } // no working day within 40: unreachable
    }

    /** Previous turn: the last passed boundary today, or 18:00 on the previous working day. */
    function prevTransition(ordinal, nowMin, daysOf) {
      if (!classifyOrdinal(ordinal, daysOf).rest) {
        for (var i = BOUNDS.length - 1; i >= 0; i--) {
          if (BOUNDS[i] <= nowMin) return { ordinal: ordinal, min: BOUNDS[i] }
        }
      }
      for (var step = 1; step <= CAL_SCAN_LIMIT; step++) {
        var behind = ordinal - step
        if (!classifyOrdinal(behind, daysOf).rest) return { ordinal: behind, min: BOUNDS[3] }
      }
      return { ordinal: ordinal - 1, min: BOUNDS[3] } // no working day within 40: unreachable
    }

    /**
     * Pricing-domain absolute minutes → display-zone day + minute of day.
     * The shift is one constant because both zones have whole-hour offsets and
     * neither observes DST, so seconds and minutes-of-hour carry over unchanged.
     */
    function toDisplay(absMin, offsetMin) {
      var shifted = absMin + offsetMin
      var ordinal = Math.floor(shifted / 1440)
      return { ordinal: ordinal, min: shifted - ordinal * 1440 }
    }

    /** A wall-clock minute moved into the display zone, wrapped into one day. */
    function shiftMin(min, offsetMin) { return ((min + offsetMin) % 1440 + 1440) % 1440 }

    /**
     * Peak/off-peak state at the current instant.
     * The pricing calendar decides which days may peak at all; the reader sees
     * every time expressed in Moscow time.
     * @param clocks - readClocks() result.
     * @param daysOf - year → normalized days; defaults to the loaded cache.
     */
    function compute(clocks, daysOf) {
      var lookup = daysOf === undefined ? daysOfYear : daysOf
      var pricing = clocks.pricing
      var ordinal = dayOrdinal(pricing.y, pricing.mo, pricing.d)
      var nowMin = pricing.h * 60 + pricing.m
      var day = classifyDay(dayKey(pricing.y, pricing.mo, pricing.d), pricing.weekday, lookup(pricing.y))
      var peak = !day.rest &&
        ((nowMin >= BOUNDS[0] && nowMin < BOUNDS[1]) || (nowMin >= BOUNDS[2] && nowMin < BOUNDS[3]))
      var next = nextTransition(ordinal, nowMin, lookup)
      var prev = prevTransition(ordinal, nowMin, lookup)
      var nowAbs = ordinal * 1440 + nowMin
      var nextAbs = next.ordinal * 1440 + next.min
      var prevAbs = prev.ordinal * 1440 + prev.min
      var phaseLen = nextAbs - prevAbs
      var offsetMin = clocks.offsetMin
      // Transition times as the reader's clock shows them: an hour countdown
      // must point at a local clock reading, not at a Beijing one.
      var nextDisplay = toDisplay(nextAbs, offsetMin)
      var nowDisplay = toDisplay(nowAbs, offsetMin)
      return {
        peak: peak,
        secsToNext: (nextAbs - nowAbs) * 60 - pricing.s,
        progress: phaseLen > 0 ? Math.min(100, Math.max(0, ((nowAbs - prevAbs) / phaseLen) * 100)) : 0,
        day: day,
        clock: fmtClock(clocks.display),
        nextMin: nextDisplay.min,
        nextOrdinal: nextDisplay.ordinal,
        nextWeekday: weekdayOf(nextDisplay.ordinal),
        daysAhead: nextDisplay.ordinal - nowDisplay.ordinal,
      }
    }

    function pad(n) { return (n < 10 ? '0' : '') + n }
    function fmtClock(t) { return pad(t.h) + ':' + pad(t.m) + ':' + pad(t.s) }
    function fmtBoundary(min) { return pad(Math.floor(min / 60)) + ':' + pad(min % 60) }
    function fmtDur(totalSecs) {
      var s = Math.max(0, Math.round(totalSecs))
      var d = Math.floor(s / 86400)
      var h = Math.floor((s % 86400) / 3600)
      var m = Math.floor((s % 3600) / 60)
      // Drop a zero trailing part: "2ч" reads better than "2ч 0мин".
      if (d > 0) return h > 0 ? d + 'д ' + h + 'ч' : d + 'д'
      if (h > 0) return m > 0 ? h + 'ч ' + m + 'мин' : h + 'ч'
      return m + 'мин'
    }
    function fmtDurFull(totalSecs) {
      var s = Math.max(0, Math.round(totalSecs))
      var h = Math.floor(s / 3600)
      var m = Math.floor((s % 3600) / 60)
      var sec = s % 60
      return pad(h) + ':' + pad(m) + ':' + pad(sec)
    }
    /** Russian name of a festival, or the upstream Chinese name unchanged. */
    function holidayName(raw) {
      if (raw === '') return ''
      return HOLIDAY_NAMES[raw] === undefined ? raw : HOLIDAY_NAMES[raw]
    }

    /**
     * Human label for the next boundary: "13:00" / "завтра 04:00" /
     * "пн 04:00", and an explicit date once the jump passes a week — a long
     * holiday easily spans six days and a weekday name would read as next week.
     */
    function fmtBoundaryLabel(s) {
      if (s.daysAhead === 0) return fmtBoundary(s.nextMin)
      if (s.daysAhead === 1) return 'завтра ' + fmtBoundary(s.nextMin)
      if (s.daysAhead <= 6) return WEEKDAY_LABELS[s.nextWeekday - 1] + ' ' + fmtBoundary(s.nextMin)
      var parts = ordinalToParts(s.nextOrdinal)
      return pad(parts.d) + '.' + pad(parts.mo) + ' ' + fmtBoundary(s.nextMin)
    }

    function PeakChip() {
      var tickState = react.useState(readClocks())
      var tick = tickState[0]
      var setTick = tickState[1]
      var open = react.useState(false)
      var setOpen = open[1]
      var setBump = react.useState(0)[1]

      react.useEffect(function () {
        var id = setInterval(function () {
          var next = readClocks()
          setTick(next)
          ensureYear(next.pricing.y)
          if (next.pricing.mo === 12) ensureYear(next.pricing.y + 1) // cross-year: fetch next year early
        }, 1000)
        return function () { clearInterval(id) }
      }, [])

      // The calendar arrives asynchronously — re-render when it lands. Until
      // then compute() degrades to the plain weekend rule on its own.
      react.useEffect(function () {
        return calSubscribe(function () { setBump(function (n) { return n + 1 }) })
      }, [])

      var s = compute(tick)
      var day = s.day
      var color = s.peak ? PEAK_COLOR : OFF_COLOR
      var clock = s.clock
      var boundaryLabel = fmtBoundaryLabel(s)
      var festName = day.kind === 'holiday' ? holidayName(day.name) : ''
      // The chip keeps short words — Russian festival names are far longer than
      // the Chinese ones the original layout had room for. The full name goes
      // to the tooltip and the popover.
      var stateWord = s.peak
        ? 'Час пик'
        : (day.kind === 'holiday'
          ? 'Праздник'
          : (day.kind === 'weekend' ? 'Выходной' : (day.kind === 'makeup' ? 'Раб. суббота' : 'Вне пика')))
      // "Сегодня" here means the pricing day in Beijing, which is what the
      // tariff follows — say so, because the reader's calendar may differ.
      var dayNote = day.kind === 'holiday'
        ? ('По пекинскому календарю сегодня ' + (festName === '' ? 'государственный праздник' : festName) + ' — скидка весь день.')
        : (day.kind === 'makeup'
          ? ('По пекинскому календарю сегодня рабочая суббота (перенос выходного в КНР) — скидка всё равно весь день.')
          : '')
      var offNote = day.kind === 'holiday'
        ? (' (' + (festName === '' ? 'праздник в КНР' : festName) + ' — весь день скидка)')
        : (day.kind === 'makeup' ? ' (рабочая суббота в КНР, но скидка весь день)'
          : (day.kind === 'weekend' ? ' (выходной в КНР — весь день скидка)' : ''))
      var tooltip = (s.peak
        ? 'Час пик DeepSeek (будни, МСК: ' + bandRange(0, tick.offsetMin) + ', ' + bandRange(2, tick.offsetMin) + '): цена ×2. Пик закончится в ' + boundaryLabel + '.'
        : 'Вне пика: цена вдвое ниже' + offNote + '. Следующий пик — ' + boundaryLabel + '.') +
        (dayNote === '' ? '' : ' ' + dayNote) + ' Нажмите, чтобы раскрыть подробности.'

      var chip = react.createElement(
        'div',
        {
          onClick: function () { setOpen(!open[0]) },
          title: tooltip,
          style: {
            display: 'inline-flex', alignItems: 'center', gap: 6,
            fontFamily: FONT, fontSize: 12, lineHeight: '20px',
            padding: '1px 10px', borderRadius: 999,
            background: 'var(--dsw-alias-bg-layer-1, #f7f8fa)',
            border: '1px solid var(--dsw-alias-border-l1, #e4e7ec)',
            color: DIM, cursor: 'pointer', userSelect: 'none', whiteSpace: 'nowrap',
          },
        },
        [
          react.createElement('span', { key: 'dot', style: { width: 7, height: 7, borderRadius: '50%', background: color, flexShrink: 0 } }),
          react.createElement('span', { key: 'state', style: { fontWeight: s.peak ? 700 : 500, color: color } }, stateWord),
          react.createElement('span', { key: 'clock', style: { fontVariantNumeric: 'tabular-nums', color: DIM } }, clock),
          react.createElement('span', { key: 'count', style: { fontVariantNumeric: 'tabular-nums' } },
            s.peak
              ? ('осталось ' + fmtDur(s.secsToNext) + ' · ×2')
              : ('до пика ' + fmtDur(s.secsToNext) + ' · −50%')),
          react.createElement('span', { key: 'caret', style: { fontSize: 9, opacity: 0.7 } }, open[0] ? '▾' : '▸'),
        ],
      )

      if (!open[0]) return chip

      var popover = react.createElement(
        'div',
        {
          style: {
            position: 'absolute', top: 'calc(100% + 6px)', right: 0, width: 300,
            zIndex: 60, display: 'flex', flexDirection: 'column', gap: 5,
            fontFamily: FONT, fontSize: 11.5, lineHeight: 1.6,
            color: DIM,
            background: 'var(--dsw-alias-bg-overlay, var(--dsw-alias-bg-base, #ffffff))',
            border: '1px solid var(--dsw-alias-border-l1, #e4e7ec)',
            borderRadius: 10, padding: '8px 11px',
            boxShadow: 'var(--dsw-shadow-lv2, 0 8px 24px rgba(15,23,42,.14))',
          },
        },
        [
          react.createElement('div', { key: 'l1', style: { display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' } }, [
            react.createElement('span', { key: 'st', style: { fontWeight: 700, color: color } },
              s.peak ? 'Час пик' : (festName === '' ? stateWord : 'Праздник · ' + festName)),
            react.createElement('span', { key: 'tm', style: { fontVariantNumeric: 'tabular-nums' } },
              clock + ' МСК'),
            react.createElement('span', { key: 'price', style: { color: color, fontWeight: 500 } },
              s.peak ? 'цена ×2' : 'цена −50%'),
          ]),
          react.createElement('div', { key: 'l2' },
            'Окна пика по будням (МСК): ' + bandRange(0, tick.offsetMin) + ' и ' + bandRange(2, tick.offsetMin)),
          react.createElement('div', { key: 'l2p', style: { opacity: 0.8 } },
            'Это пекинское время DeepSeek: ' + beijingBandRange(0) + ' и ' + beijingBandRange(2)),
          react.createElement('div', { key: 'l2b', style: { color: day.rest ? OFF_COLOR : DIM, fontWeight: day.rest ? 600 : 400 } },
            'Гос. праздники КНР и выходные (сб, вс) — скидка весь день'),
          react.createElement('div', { key: 'l2c', style: { color: day.kind === 'makeup' ? OFF_COLOR : DIM, fontWeight: day.kind === 'makeup' ? 600 : 400 } },
            'Рабочие субботы (перенос выходного в КНР) — скидка весь день'),
          dayNote === '' ? null : react.createElement('div', { key: 'daynote', style: { color: color, fontWeight: 600 } }, dayNote),
          react.createElement('div', { key: 'l3', style: { fontVariantNumeric: 'tabular-nums' } },
            'Ближайшее изменение: ' + boundaryLabel + ' · через ' + fmtDurFull(s.secsToNext)),
          react.createElement('div', { key: 'bar', style: { display: 'flex', alignItems: 'center', gap: 8 } }, [
            react.createElement('div', { key: 'track', style: { flex: 1, height: 4, borderRadius: 2, background: 'var(--dsw-alias-border-l1, #e4e7ec)', overflow: 'hidden' } },
              react.createElement('div', { key: 'fill', style: {
                height: '100%', width: s.progress.toFixed(1) + '%',
                background: color, borderRadius: 2, transition: 'width .4s ease',
              } }),
            ),
            react.createElement('span', { key: 'pct', style: { fontSize: 10.5, fontVariantNumeric: 'tabular-nums' } },
              s.progress.toFixed(0) + '%'),
          ]),
          react.createElement('div', { key: 'cal', style: { fontSize: 10.5, opacity: 0.85 } },
            'Календарь праздников КНР (' + tick.pricing.y + '): ' + calStatusText(tick.pricing.y)),
          react.createElement('div', { key: 'foot', style: { fontSize: 10.5, lineHeight: 1.5, opacity: 0.85 } },
            'Часы — московские (МСК); тарифный день DeepSeek считается по Пекину. В пик цена ×2, вне пика — половина.'),
        ],
      )

      return react.createElement(
        'div',
        { style: { position: 'relative', display: 'inline-block' } },
        [chip, popover],
      )
    }

    /** One peak window in the reader's zone, e.g. "04:00–07:00". */
    function bandRange(first, offsetMin) {
      return fmtBoundary(shiftMin(BOUNDS[first], offsetMin)) + '–' + fmtBoundary(shiftMin(BOUNDS[first + 1], offsetMin))
    }

    /** One peak window in Beijing time, e.g. "09:00–12:00". */
    function beijingBandRange(first) {
      return fmtBoundary(BOUNDS[first]) + '–' + fmtBoundary(BOUNDS[first + 1])
    }

    function apply(ctx) {
      try {
        var slots = ctx.get('slots')
        if (slots === undefined) return
        slots.inject('conversation.session.header.utilities', function () {
          return slots.register(
            { name: 'conversation.session.header.utilities', id: 'dsh-peak-status', order: 1 },
            PeakChip,
          )
        })
      } catch (error) {
        console.warn('[dsh-peak-status] apply failed:', error)
      }
    }

    var inject = ['slots']

    exports.apply = apply
    exports.inject = inject
    // Test seam: the harness drives these pure functions directly instead of
    // mirroring them, so the shipped algorithm is the one under test.
    exports.__test = {
      compute: compute,
      classifyDay: classifyDay,
      dayKey: dayKey,
      dayOrdinal: dayOrdinal,
      ordinalToParts: ordinalToParts,
      weekdayOf: weekdayOf,
      normalizeCalendar: normalizeCalendar,
      calRoute: CAL_ROUTE,
      calCorsUrl: CAL_CORS_URL,
      calStatusText: calStatusText,
      ensureYear: ensureYear,
      daysOfYear: daysOfYear,
      readClocks: readClocks,
      toDisplay: toDisplay,
      shiftMin: shiftMin,
      fmtBoundaryLabel: fmtBoundaryLabel,
      BOUNDS: BOUNDS,
    }
    return module.exports
  }

  function registerModule(id) {
    window.__ModuleLoader__.load({ id: id, factory: MODULE_FACTORY })
  }

  if (MODULE_ID !== null) {
    registerModule(MODULE_ID)
  } else {
    // Script URL unavailable — cover both install shapes so neither mount
    // fails the "loaded without registering" check.
    registerModule('@local/dsh-peak-status')
    registerModule('dsh-peak-status')
  }
})()
