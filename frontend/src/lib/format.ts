import type {
  BookingStatus,
  CallStatus,
  MessageStatus,
  OrderStatus,
  PaymentStatus,
  Role,
  TenantStatus,
} from "@rapida/shared";

const dateTimeFormatter = (timezone: string) =>
  new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZone: timezone,
  });

const dateFormatter = (timezone: string) =>
  new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: timezone,
  });

const timeFormatter = (timezone: string) =>
  new Intl.DateTimeFormat("en-US", {
    hour: "numeric",
    minute: "2-digit",
    timeZone: timezone,
  });

function safeDate(value: string): Date | null {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

export function formatDateTime(value: string, timezone: string): string {
  const date = safeDate(value);
  return date ? dateTimeFormatter(timezone).format(date) : "Unknown time";
}

export function formatDate(value: string, timezone: string): string {
  const date = safeDate(value);
  return date ? dateFormatter(timezone).format(date) : "Unknown date";
}

export function formatTime(value: string, timezone: string): string {
  const date = safeDate(value);
  return date ? timeFormatter(timezone).format(date) : "";
}

function zonedParts(date: Date, timezone: string): Record<string, string> {
  return Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone: timezone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    })
      .formatToParts(date)
      .filter((part) => part.type !== "literal")
      .map((part) => [part.type, part.value]),
  );
}

export function dateTimeLocalInZone(date: Date, timezone: string): string {
  const parts = zonedParts(date, timezone);
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`;
}

function timezoneOffsetMs(date: Date, timezone: string): number {
  const parts = zonedParts(date, timezone);
  const localAsUtc = Date.UTC(
    Number(parts.year),
    Number(parts.month) - 1,
    Number(parts.day),
    Number(parts.hour),
    Number(parts.minute),
  );
  return localAsUtc - date.getTime();
}

export function localDateTimeToIso(value: string, timezone: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return null;
  const wallClockAsUtc = new Date(`${value}:00.000Z`);
  if (Number.isNaN(wallClockAsUtc.getTime())) return null;

  let instant = new Date(wallClockAsUtc.getTime() - timezoneOffsetMs(wallClockAsUtc, timezone));
  const correctedOffset = timezoneOffsetMs(instant, timezone);
  if (correctedOffset !== timezoneOffsetMs(wallClockAsUtc, timezone)) {
    instant = new Date(wallClockAsUtc.getTime() - correctedOffset);
  }
  // Reject normalized calendar values and nonexistent DST wall-clock times
  // instead of silently sending a different appointment time.
  if (dateTimeLocalInZone(instant, timezone) !== value) return null;
  return instant.toISOString();
}

export function formatDuration(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const seconds = safe % 60;
  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
  }
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

export function formatPhone(value: string): string {
  if (!value.startsWith("+1") || value.length !== 12) return value;
  return `(${value.slice(2, 5)}) ${value.slice(5, 8)}-${value.slice(8)}`;
}

export function relativeTime(value: string, now: number = Date.now()): string {
  const date = safeDate(value);
  if (!date) return "";
  const seconds = Math.round((now - date.getTime()) / 1000);
  if (seconds < 45) return "just now";
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.round(hours / 24);
  if (days < 7) return `${days}d ago`;
  return new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" }).format(date);
}

export function statusLabel(
  value: CallStatus | BookingStatus | MessageStatus | TenantStatus | OrderStatus | PaymentStatus,
): string {
  return value
    .split("_")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

export function roleLabel(role: Role): string {
  if (role === "platform_admin") return "Super admin";
  return "User";
}

export function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part.charAt(0).toUpperCase())
    .join("");
}

export function dayLabel(dateKey: string): string {
  const date = new Date(`${dateKey}T12:00:00Z`);
  if (Number.isNaN(date.getTime())) return dateKey;
  return new Intl.DateTimeFormat("en-US", { weekday: "short" }).format(date);
}

export function dateKeyLabel(dateKey: string): string {
  const date = new Date(`${dateKey}T12:00:00Z`);
  if (Number.isNaN(date.getTime())) return dateKey;
  return new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" }).format(date);
}
