export function localDate(value = new Date()) {
  return [
    value.getFullYear(),
    String(value.getMonth() + 1).padStart(2, "0"),
    String(value.getDate()).padStart(2, "0"),
  ].join("-");
}

export function calendarDate(day: string) {
  return new Date(`${day}T12:00:00`);
}

export function addDays(day: string, count: number) {
  const value = calendarDate(day);
  value.setDate(value.getDate() + count);
  return localDate(value);
}

export function kickoffTime(time: string, timezone: string) {
  return new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: timezone }).format(new Date(time));
}

export function dayLabel(day: string, options: Intl.DateTimeFormatOptions) {
  return new Intl.DateTimeFormat("en-GB", options).format(calendarDate(day));
}
