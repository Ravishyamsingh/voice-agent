import { addDays, subDays } from "date-fns";
import { formatInTimeZone, fromZonedTime } from "date-fns-tz";
import type { Weekday } from "@rapida/shared";

export function localDateKey(date: Date, timezone: string): string {
  return formatInTimeZone(date, timezone, "yyyy-MM-dd");
}

export function localWeekday(date: Date, timezone: string): Weekday {
  return formatInTimeZone(date, timezone, "EEEE").toLowerCase() as Weekday;
}

export function localTimeOfDay(date: Date, timezone: string): string {
  return formatInTimeZone(date, timezone, "HH:mm");
}

export function startOfLocalDay(timezone: string, now: Date = new Date()): Date {
  return fromZonedTime(`${localDateKey(now, timezone)}T00:00:00`, timezone);
}

export function endOfLocalDay(timezone: string, now: Date = new Date()): Date {
  const nextDay = addDaysToDateKey(localDateKey(now, timezone), 1);
  return new Date(fromZonedTime(`${nextDay}T00:00:00`, timezone).getTime() - 1);
}

export function startOfLocalWeek(timezone: string, now: Date = new Date()): Date {
  return subDays(startOfLocalDay(timezone, now), 6);
}

export function startOfLocalMonth(timezone: string, now: Date = new Date()): Date {
  const key = localDateKey(now, timezone);
  return fromZonedTime(`${key.slice(0, 7)}-01T00:00:00`, timezone);
}

export function addDaysToDateKey(dateKey: string, days: number): string {
  const base = new Date(`${dateKey}T12:00:00Z`);
  return formatInTimeZone(addDays(base, days), "UTC", "yyyy-MM-dd");
}

export function zonedDateTime(dateKey: string, time: string, timezone: string): Date {
  return fromZonedTime(`${dateKey}T${time}:00`, timezone);
}

export function minutesBetween(startIso: string, endIso: string): number {
  return Math.max(0, Math.round((Date.parse(endIso) - Date.parse(startIso)) / 60000));
}

export function intervalsOverlap(startA: Date, endA: Date, startB: Date, endB: Date): boolean {
  return startA.getTime() < endB.getTime() && startB.getTime() < endA.getTime();
}

export function formatSpokenDateTime(iso: string, timezone: string): string {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    weekday: "long",
    month: "long",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  }).format(new Date(iso));
}

export function formatSlot(iso: string, timezone: string): string {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  }).format(new Date(iso));
}

export function addMinutes(date: Date, minutes: number): Date {
  return new Date(date.getTime() + minutes * 60000);
}
