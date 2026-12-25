const minuteMs = 60_000;
const dayMs = 24 * 60 * minuteMs;
const localDateTime = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?$/;

function wallTime(date: Date) {
  return date.getTime() - date.getTimezoneOffset() * minuteMs;
}

export function parseLocalExpiration(value: string) {
  if (!localDateTime.test(value)) return { error: "Enter a valid date and time." };

  const date = new Date(value);
  const wantedTime = Date.parse(`${value}Z`);
  if (!Number.isFinite(wantedTime) || !Number.isFinite(date.getTime())
    || new Date(wantedTime).toISOString().slice(0, 10) !== value.slice(0, 10)) {
    return { error: "Enter a valid date and time." };
  }

  // Compare the entered wall time before and after the local clock change.
  if (wallTime(date) !== wantedTime) {
    return { error: "That time is skipped when the clocks change. Choose another time." };
  }

  for (const neighbor of [new Date(date.getTime() - dayMs), new Date(date.getTime() + dayMs)]) {
    const otherTime = wantedTime + neighbor.getTimezoneOffset() * minuteMs;
    if (otherTime !== date.getTime() && wallTime(new Date(otherTime)) === wantedTime) {
      return { error: "That time occurs twice when the clocks change. Choose another time." };
    }
  }

  return { date };
}
