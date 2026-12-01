const pad = (n: number) => String(n).padStart(2, "0");

function monthDayOf(date: Date): string {
  return `${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

// A key that changes exactly at local midnight.
export function calendarDayOf(date: Date): string {
  return `${date.getFullYear()}-${monthDayOf(date)}`;
}

function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

// Whether a "MM-DD" birthday falls on `date`. A leap-day birthday is
// kept on Feb 28 in the three years without a Feb 29.
export function isBirthdayOn(
  birthday: string | undefined,
  date: Date,
): boolean {
  if (birthday === undefined) return false;
  const today = monthDayOf(date);
  if (birthday === today) return true;
  return (
    birthday === "02-29" && today === "02-28" && !isLeapYear(date.getFullYear())
  );
}

const BIRTHDAY = new Intl.DateTimeFormat(undefined, {
  month: "short",
  day: "numeric",
});

export function birthdayLabel(birthday: string | undefined): string | null {
  const [month, day] = birthday?.split("-").map(Number) ?? [];
  if (month === undefined || day === undefined) return null;
  return BIRTHDAY.format(new Date(2000, month - 1, day));
}
