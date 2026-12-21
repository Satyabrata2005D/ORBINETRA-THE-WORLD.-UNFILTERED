export function resolveTimeZone(tz) {
  if (!tz || typeof tz !== 'string') return 'UTC';
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz }).format(new Date());
    return tz;
  } catch {
    return 'UTC';
  }
}

export function formatDateInTimeZone(date, timeZone = 'UTC') {
  const tz = resolveTimeZone(timeZone);
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).formatToParts(date);

  const map = Object.fromEntries(parts.map((p) => [p.type, p.value]));
  return `${map.year}-${map.month}-${map.day}`;
}

export function shiftIsoDate(isoDate, deltaDays) {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  return dt.toISOString().slice(0, 10);
}

function getTimeZoneOffsetMs(utcMs, timeZone) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false
  }).formatToParts(new Date(utcMs));

  const map = Object.fromEntries(parts.map((p) => [p.type, p.value]));
  const hour = Number(map.hour) === 24 ? 0 : Number(map.hour);
  const observed = Date.UTC(
    Number(map.year),
    Number(map.month) - 1,
    Number(map.day),
    hour,
    Number(map.minute),
    Number(map.second)
  );
  return observed - utcMs;
}

export function startOfDayInTimeZone(isoDate, timeZone = 'UTC') {
  const tz = resolveTimeZone(timeZone);
  const [y, m, d] = isoDate.split('-').map(Number);
  const targetUtc = Date.UTC(y, m - 1, d, 0, 0, 0, 0);
  const offset1 = getTimeZoneOffsetMs(targetUtc, tz);
  const approx = targetUtc - offset1;
  const offset2 = getTimeZoneOffsetMs(approx, tz);
  return new Date(targetUtc - offset2);
}

export function dateRangeToUtcBounds({ date, from, to, timeZone = 'UTC' }) {
  const tz = resolveTimeZone(timeZone);
  const startIso = from || date;
  const endIso = to || date;
  if (!startIso || !endIso) return null;

  const start = startOfDayInTimeZone(startIso, tz);
  const nextDayIso = shiftIsoDate(endIso, 1);
  const endExclusive = startOfDayInTimeZone(nextDayIso, tz);
  const end = new Date(endExclusive.getTime() - 1);

  return { start, end, startIso, endIso, timeZone: tz };
}
