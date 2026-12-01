import { useSyncExternalStore } from "react";
import { calendarDayOf } from "../lib/villagers/birthdays.ts";
import { subscribeClock } from "./useNow.ts";

// One Date per day, so subscribers re-render once when the day rolls over, not
// on every tick.

let posed = false;
let today = new Date();

// Set before the app mounts, so a birthday can be posed without touching the
// clock.
export function poseToday(date: Date): void {
  posed = true;
  today = date;
}

function getSnapshot(): Date {
  if (!posed) {
    const now = new Date();
    if (calendarDayOf(now) !== calendarDayOf(today)) today = now;
  }
  return today;
}

export function useToday(): Date {
  return useSyncExternalStore(subscribeClock, getSnapshot, getSnapshot);
}
