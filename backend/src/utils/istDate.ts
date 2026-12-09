const IST_TIMEZONE = 'Asia/Kolkata';

const istDateFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: IST_TIMEZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

const istDateTimeFormatter = new Intl.DateTimeFormat('en-GB', {
  timeZone: IST_TIMEZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: false,
});

/**
 * Returns the operational shift date (00:00–23:59 IST) formatted as YYYY-MM-DD.
 */
export function getIstDateString(date: Date = new Date()): string {
  return istDateFormatter.format(date);
}

/**
 * Returns a deterministic ISO-8601 timestamp in +05:30 (IST) for diagnostics and exports.
 */
export function getIstIsoTimestamp(date: Date = new Date()): string {
  const parts = Object.fromEntries(
    istDateTimeFormatter
      .formatToParts(date)
      .filter((part) => part.type !== 'literal')
      .map((part) => [part.type, part.value])
  );
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}+05:30`;
}
