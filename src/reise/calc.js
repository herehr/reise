// src/reise/calc.js

const MS_HOUR = 60 * 60 * 1000;
const MS_24H = 24 * MS_HOUR;

function round2(n) {
  return Math.round(n * 100) / 100;
}

function ceilHours(hours) {
  return Math.ceil(hours); // "angefangene Stunde"
}

/**
 * Aliquot per diem:
 * - only if hours > 3
 * - 1/12 per started hour
 * - max dailyRate within a 24h block
 */
export function calcAliquotPerDiem(hours, dailyRate) {
  if (hours <= 3) return 0;

  const startedHours = ceilHours(hours);
  const amount = (startedHours * dailyRate) / 12;

  return round2(Math.min(dailyRate, amount));
}

export function splitInto24hChunks(startISO, endISO) {
  const start = new Date(startISO);
  const end = new Date(endISO);

  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
    throw new Error("Invalid date/time input");
  }
  if (end <= start) {
    throw new Error("End must be after start");
  }

  const chunks = [];
  let cursor = start;

  while (cursor < end) {
    const next = new Date(Math.min(cursor.getTime() + MS_24H, end.getTime()));
    const hours = (next.getTime() - cursor.getTime()) / MS_HOUR;
    chunks.push({ start: cursor, end: next, hours: round2(hours) });
    cursor = next;
  }

  return chunks;
}

/**
 * Zaehlt die ueberschrittenen Mitternachte als Vorschlag fuer die Zahl der
 * Naechtigungen. Nur ein Vorschlag: ob tatsaechlich genaechtigt wurde, sagt
 * die Uhrzeit nicht. Wer im Formular eine Zahl eintraegt, hat Vorrang.
 *
 * 2026-01-05 22:00 -> 2026-01-06 06:00  => 1
 * 2026-01-05 22:00 -> 2026-01-07 06:00  => 2
 * 2026-01-05 20:00 -> 2026-01-06 00:00  => 0 (niemand hat geschlafen)
 */
export function countNights(startISO, endISO) {
  const start = new Date(startISO);
  const end = new Date(endISO);

  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
    throw new Error("Invalid date/time input");
  }
  if (end <= start) {
    throw new Error("End must be after start");
  }

  // Next local midnight after start
  const nextMidnight = new Date(start);
  nextMidnight.setHours(24, 0, 0, 0); // start's next day 00:00 (local)

  let nights = 0;
  let cursor = nextMidnight;

  // Jede Mitternacht, die echt innerhalb der Reise liegt, zaehlt.
  // Endet die Reise genau um Mitternacht, wurde nicht genaechtigt.
  while (cursor.getTime() < end.getTime()) {
    nights += 1;
    cursor = new Date(cursor.getTime() + MS_24H);
  }

  return nights;
}

/**
 * Trip calculation:
 * - per diem split into 24h chunks with aliquot logic
 * - nights counted by midnights crossed (local date change)
 *
 * @param {string} startISO
 * @param {string} endISO
 * @param {number} dailyRate
 * @param {number} [nightRate=0]
 */
export function calcTripPerDiem(startISO, endISO, dailyRate, nightRate = 0) {
  const chunksRaw = splitInto24hChunks(startISO, endISO);

  const chunks = chunksRaw.map((c) => ({
    startISO: c.start.toISOString(),
    endISO: c.end.toISOString(),
    hours: c.hours,
    perDiem: calcAliquotPerDiem(c.hours, dailyRate),
  }));

  const total = round2(chunks.reduce((sum, c) => sum + c.perDiem, 0));
  const totalHours = round2(chunks.reduce((sum, c) => sum + c.hours, 0));

  const nights = countNights(startISO, endISO);
  const nightTotal = round2(nights * (Number(nightRate) || 0));

  return {
    total,              // per diem total (without night)
    totalHours,
    chunks,

    nights,             // number of nights
    nightRate: Number(nightRate) || 0,
    nightTotal,

    totalWithNight: round2(total + nightTotal),
  };
}