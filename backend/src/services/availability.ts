import type { Agent, Provider, Tenant } from "@rapida/shared";
import type { Store } from "../data/store";
import {
  addMinutes,
  endOfLocalDay,
  intervalsOverlap,
  localDateKey,
  localTimeOfDay,
  localWeekday,
  startOfLocalDay,
} from "../time";

export interface AppointmentAvailabilityInput {
  store: Store;
  tenant: Tenant;
  agent: Agent;
  provider: Provider | null;
  startsAt: Date;
  durationMinutes: number;
  now: Date;
  maxDays?: number;
}

export interface AppointmentAvailability {
  available: boolean;
  reason: string;
}

export interface BusinessHoursAvailabilityInput {
  tenant: Tenant;
  hours: Agent["businessHours"];
  startsAt: Date;
  durationMinutes: number;
  now: Date;
  maxDays?: number;
}

export function checkBusinessHoursAvailability(
  input: BusinessHoursAvailabilityInput,
): AppointmentAvailability {
  const { tenant, hours, startsAt, durationMinutes, now } = input;

  if (startsAt.getTime() < now.getTime() - 60000) {
    return { available: false, reason: "That time has already passed" };
  }
  if (
    input.maxDays !== undefined &&
    startsAt.getTime() > now.getTime() + input.maxDays * 86400000
  ) {
    return {
      available: false,
      reason: `That date is more than ${input.maxDays} days away`,
    };
  }

  const weekday = localWeekday(startsAt, tenant.timezone);
  const schedule = hours[weekday];
  if (schedule.closed) {
    return { available: false, reason: `The business is closed on ${weekday}` };
  }

  const end = addMinutes(startsAt, durationMinutes);
  if (localDateKey(end, tenant.timezone) !== localDateKey(startsAt, tenant.timezone)) {
    return { available: false, reason: "The requested time runs past closing" };
  }

  const startTime = localTimeOfDay(startsAt, tenant.timezone);
  const endTime = localTimeOfDay(end, tenant.timezone);
  if (startTime < schedule.open || endTime > schedule.close) {
    return {
      available: false,
      reason: `The business is open ${schedule.open} to ${schedule.close} on ${weekday}`,
    };
  }

  return { available: true, reason: "" };
}

export async function checkAppointmentAvailability(
  input: AppointmentAvailabilityInput,
): Promise<AppointmentAvailability> {
  const { store, tenant, agent, provider, startsAt, durationMinutes, now } = input;

  if (provider && !provider.active) {
    return { available: false, reason: `${provider.name} is not accepting appointments` };
  }
  const hours = provider?.workingHours ?? agent.businessHours;
  const hoursAvailability = checkBusinessHoursAvailability({
    tenant,
    hours,
    startsAt,
    durationMinutes,
    now,
    ...(input.maxDays !== undefined ? { maxDays: input.maxDays } : {}),
  });
  if (!hoursAvailability.available) return hoursAvailability;

  const end = addMinutes(startsAt, durationMinutes);
  const appointments = await store.listAppointments(tenant.id, {
    from: startOfLocalDay(tenant.timezone, startsAt).toISOString(),
    to: endOfLocalDay(tenant.timezone, startsAt).toISOString(),
    limit: 250,
  });
  const conflict = appointments.some((appointment) => {
    if (appointment.status === "cancelled" || appointment.status === "no_show") {
      return false;
    }
    if (provider && appointment.providerId !== null && appointment.providerId !== provider.id) {
      return false;
    }
    const existingStart = new Date(appointment.startsAt);
    return intervalsOverlap(
      startsAt,
      end,
      existingStart,
      addMinutes(existingStart, appointment.durationMinutes),
    );
  });

  return conflict
    ? { available: false, reason: "That time is already booked" }
    : { available: true, reason: "" };
}

export function checkReservationAvailability(input: {
  tenant: Tenant;
  agent: Agent;
  startsAt: Date;
  now: Date;
  maxDays?: number;
}): AppointmentAvailability {
  return checkBusinessHoursAvailability({
    tenant: input.tenant,
    hours: input.agent.businessHours,
    startsAt: input.startsAt,
    durationMinutes: 90,
    now: input.now,
    ...(input.maxDays !== undefined ? { maxDays: input.maxDays } : {}),
  });
}
