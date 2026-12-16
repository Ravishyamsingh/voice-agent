import type {
  Agent,
  BusinessHours,
  DaySchedule,
  MessageRoute,
  ServiceMode,
  Vertical,
  Weekday,
} from "./types";
import { WEEKDAYS } from "./types";

export const VERTICAL_LABELS: Record<Vertical, string> = {
  clinic: "Clinic",
  restaurant: "Restaurant or food business",
};

export const SERVICE_MODE_LABELS: Record<ServiceMode, string> = {
  appointments: "Appointments",
  reservations: "Table reservations",
  orders: "Food orders",
  hybrid: "Reservations and orders",
};

export const MESSAGE_ROUTE_LABELS: Record<MessageRoute, string> = {
  admin: "Admin",
  handover: "Handover coordinator",
  supplier: "Supplier",
  general: "Front desk",
};

export function defaultServiceMode(vertical: Vertical): ServiceMode {
  return vertical === "clinic" ? "appointments" : "hybrid";
}

export const EMPTY_ROUTING_CONTACTS = {
  admin: null,
  handover: null,
  supplier: null,
} as const;

export const CURRENCY_OPTIONS = [
  { value: "USD", label: "US dollar (USD)" },
  { value: "CAD", label: "Canadian dollar (CAD)" },
  { value: "GBP", label: "British pound (GBP)" },
  { value: "EUR", label: "Euro (EUR)" },
  { value: "INR", label: "Indian rupee (INR)" },
  { value: "AUD", label: "Australian dollar (AUD)" },
  { value: "SGD", label: "Singapore dollar (SGD)" },
  { value: "AED", label: "UAE dirham (AED)" },
] as const;

export function formatMoney(cents: number | null, currency: string): string | null {
  if (cents === null) return null;
  try {
    return new Intl.NumberFormat("en-US", {
      style: "currency",
      currency,
      maximumFractionDigits: 2,
    }).format(cents / 100);
  } catch {
    return `${currency} ${(cents / 100).toFixed(2)}`;
  }
}

export const VERTICAL_BOOKING_LABELS: Record<
  Vertical,
  { singular: string; plural: string; customer: string }
> = {
  clinic: { singular: "Appointment", plural: "Appointments", customer: "Patient" },
  restaurant: {
    singular: "Reservation",
    plural: "Reservations",
    customer: "Guest",
  },
};

const WEEKDAY_SCHEDULE: DaySchedule = { closed: false, open: "09:00", close: "17:00" };
const CLOSED: DaySchedule = { closed: true, open: "09:00", close: "17:00" };

export const DEFAULT_BUSINESS_HOURS: BusinessHours = {
  monday: { ...WEEKDAY_SCHEDULE },
  tuesday: { ...WEEKDAY_SCHEDULE },
  wednesday: { ...WEEKDAY_SCHEDULE },
  thursday: { ...WEEKDAY_SCHEDULE },
  friday: { ...WEEKDAY_SCHEDULE },
  saturday: { ...CLOSED },
  sunday: { ...CLOSED },
};

export const VOICE_OPTIONS = [
  { value: "Polly.Joanna", label: "Joanna (US, warm)" },
  { value: "Polly.Matthew", label: "Matthew (US, calm)" },
  { value: "Polly.Amy", label: "Amy (UK, professional)" },
  { value: "Polly.Brian", label: "Brian (UK, friendly)" },
  { value: "Polly.Emma", label: "Emma (UK, clear)" },
  { value: "Polly.Olivia", label: "Olivia (AU, upbeat)" },
] as const;

export const LANGUAGE_OPTIONS = [
  { value: "en-US", label: "English (US)" },
  { value: "en-GB", label: "English (UK)" },
  { value: "en-AU", label: "English (Australia)" },
  { value: "es-US", label: "Spanish (US)" },
] as const;

export const COMMON_TIMEZONES = [
  "America/New_York",
  "America/Chicago",
  "America/Denver",
  "America/Los_Angeles",
  "America/Phoenix",
  "America/Anchorage",
  "Pacific/Honolulu",
  "America/Toronto",
  "America/Vancouver",
  "America/Mexico_City",
  "America/Sao_Paulo",
  "Europe/London",
  "Europe/Dublin",
  "Europe/Paris",
  "Europe/Berlin",
  "Europe/Madrid",
  "Europe/Rome",
  "Europe/Amsterdam",
  "Europe/Lisbon",
  "Europe/Warsaw",
  "Africa/Johannesburg",
  "Asia/Dubai",
  "Asia/Kolkata",
  "Asia/Singapore",
  "Asia/Hong_Kong",
  "Asia/Tokyo",
  "Australia/Sydney",
  "Australia/Melbourne",
  "Pacific/Auckland",
  "UTC",
] as const;

export function defaultAgentConfig(
  vertical: Vertical,
): Pick<Agent, "name" | "greeting" | "persona" | "voice" | "language" | "afterHoursMessage"> {
  if (vertical === "restaurant") {
    return {
      name: "Ava",
      greeting:
        "Thanks for calling. This is Ava, the virtual host. I can help with the menu, an order, a reservation, or take a message. How can I help?",
      persona:
        "You are a warm, efficient host for a food business. Help callers check the live menu and stock, place a pickup or delivery order, make or change a reservation when the business offers them, and answer questions about hours and location. Never quote a price or availability that a tool has not confirmed. For special orders, dietary or ingredient questions, payment problems, or delivery exceptions, take a message and route it to the right team. Never promise a callback time.",
      voice: "Polly.Joanna",
      language: "en-US",
      afterHoursMessage:
        "Thanks for calling. We are currently closed, but I can still check the menu, take an order, or take a message for the team.",
    };
  }

  return {
    name: "Ava",
    greeting:
      "Thank you for calling. This is Ava, the virtual receptionist. I can help you book an appointment or take a message. How may I help?",
    persona:
      "You are a calm, compassionate receptionist for a medical clinic. Help callers schedule, reschedule, or cancel appointments and take messages for the care team. Never give medical advice, diagnoses, or medication guidance. For anything urgent, tell the caller to hang up and dial 911 or go to the nearest emergency room. Keep patient details brief and confirm spelling when needed.",
    voice: "Polly.Joanna",
    language: "en-US",
    afterHoursMessage:
      "Thank you for calling. Our office is currently closed, but I can help you book an appointment or take a message for the care team.",
  };
}

export function scheduleForDay(hours: BusinessHours, day: Weekday): DaySchedule {
  return hours[day];
}

export function isOpenAt(hours: BusinessHours, day: Weekday, time: string): boolean {
  const schedule = scheduleForDay(hours, day);
  if (schedule.closed) return false;
  return time >= schedule.open && time < schedule.close;
}

export function describeBusinessHours(hours: BusinessHours): string {
  return WEEKDAYS.map((day) => {
    const schedule = hours[day];
    const label = day.charAt(0).toUpperCase() + day.slice(1);
    return schedule.closed ? `${label}: closed` : `${label}: ${schedule.open} to ${schedule.close}`;
  }).join("; ");
}
