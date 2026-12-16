import type {
  Agent,
  Appointment,
  BusinessHours,
  Call,
  CallbackMessage,
  MenuItem,
  Order,
  PhoneNumber,
  Provider,
  Tenant,
  TranscriptMessage,
  UserProfile,
} from "@rapida/shared";
import {
  DEFAULT_BUSINESS_HOURS,
  EMPTY_ROUTING_CONTACTS,
  defaultAgentConfig,
  defaultServiceMode,
} from "@rapida/shared";
import type { MemoryStore } from "./memory";
import { addDaysToDateKey, localDateKey, zonedDateTime } from "../time";

function isoHoursAgo(now: Date, hours: number): string {
  return new Date(now.getTime() - hours * 3600000).toISOString();
}

function isoDaysAgo(now: Date, days: number): string {
  return new Date(now.getTime() - days * 86400000).toISOString();
}

function localAt(now: Date, timezone: string, dayOffset: number, time: string): string {
  const dateKey = addDaysToDateKey(localDateKey(now, timezone), dayOffset);
  return zonedDateTime(dateKey, time, timezone).toISOString();
}

const clinicHours: BusinessHours = {
  ...DEFAULT_BUSINESS_HOURS,
  monday: { closed: false, open: "08:30", close: "17:30" },
  tuesday: { closed: false, open: "08:30", close: "17:30" },
  wednesday: { closed: false, open: "08:30", close: "17:30" },
  thursday: { closed: false, open: "08:30", close: "17:30" },
  friday: { closed: false, open: "08:30", close: "16:00" },
  saturday: { closed: false, open: "09:00", close: "13:00" },
  sunday: { closed: true, open: "09:00", close: "13:00" },
};

const restaurantHours: BusinessHours = {
  ...DEFAULT_BUSINESS_HOURS,
  monday: { closed: false, open: "08:00", close: "20:00" },
  tuesday: { closed: false, open: "08:00", close: "20:00" },
  wednesday: { closed: false, open: "08:00", close: "20:00" },
  thursday: { closed: false, open: "08:00", close: "20:00" },
  friday: { closed: false, open: "08:00", close: "20:00" },
  saturday: { closed: false, open: "08:00", close: "20:00" },
  sunday: { closed: false, open: "08:00", close: "20:00" },
};

function tenant(
  input: Pick<Tenant, "id" | "name" | "slug" | "vertical" | "timezone" | "status"> & {
    phone: string;
    address: string;
    website: string | null;
    usage: Tenant["usage"];
    createdAt: string;
  },
): Tenant {
  return {
    ...input,
    plan: "free",
    serviceMode: defaultServiceMode(input.vertical),
    currency: input.timezone === "Asia/Kolkata" ? "INR" : "USD",
    description: "",
    routing: { ...EMPTY_ROUTING_CONTACTS },
    pendingOwnerEmail: null,
    knowledgeDocumentName: null,
    knowledgeBaseText: null,
    updatedAt: input.createdAt,
  };
}

function agent(
  input: Pick<Agent, "id" | "tenantId" | "voice" | "businessHours" | "transferNumber"> & {
    createdAt: string;
    greeting?: string;
    persona?: string;
    afterHoursMessage?: string;
  },
): Agent {
  const defaults = defaultAgentConfig(
    input.tenantId.includes("restaurant") ? "restaurant" : "clinic",
  );
  return {
    id: input.id,
    tenantId: input.tenantId,
    name: defaults.name,
    greeting: input.greeting ?? defaults.greeting,
    persona: input.persona ?? defaults.persona,
    voice: input.voice,
    language: defaults.language,
    transferNumber: input.transferNumber,
    businessHours: input.businessHours,
    afterHoursMessage: input.afterHoursMessage ?? defaults.afterHoursMessage,
    enabled: true,
    createdAt: input.createdAt,
    updatedAt: input.createdAt,
  };
}

function user(input: UserProfile): UserProfile {
  return input;
}

interface CallSeed {
  id: string;
  tenantId: string;
  agentId: string;
  from: string;
  to: string;
  status: Call["status"];
  startedAt: string;
  durationSeconds: number;
  outcome: string;
  transcript: Array<[TranscriptMessage["role"], string]>;
  bookingId?: string;
  messageId?: string;
}

function seedCall(call: CallSeed): Call {
  const started = new Date(call.startedAt).getTime();
  const transcript: TranscriptMessage[] = call.transcript.map(([role, text], index) => ({
    role,
    text,
    at: new Date(started + index * 12000).toISOString(),
  }));

  return {
    id: call.id,
    tenantId: call.tenantId,
    agentId: call.agentId,
    direction: "inbound",
    from: call.from,
    to: call.to,
    status: call.status,
    startedAt: call.startedAt,
    endedAt:
      call.status === "in_progress" || call.status === "ringing"
        ? null
        : new Date(started + call.durationSeconds * 1000).toISOString(),
    durationSeconds: call.durationSeconds,
    transcript,
    outcome: call.outcome,
    bookingId: call.bookingId ?? null,
    messageId: call.messageId ?? null,
  };
}

export async function seedDemoData(store: MemoryStore, now: Date): Promise<void> {
  const clinicTenantId = "ten_demo_clinic";
  const restaurantTenantId = "ten_demo_restaurant";
  const clinicAgentId = "agt_demo_clinic";
  const restaurantAgentId = "agt_demo_restaurant";

  const clinic = tenant({
    id: clinicTenantId,
    name: "Northside Family Clinic",
    slug: "northside-family-clinic",
    vertical: "clinic",
    timezone: "America/New_York",
    status: "active",
    phone: "+15550102030",
    address: "214 Maple Avenue, Suite 300, Portland, ME 04101",
    website: "https://northside.example.com",
    usage: { calls: 128, minutes: 522, bookings: 34 },
    createdAt: isoDaysAgo(now, 140),
  });

  const restaurant = tenant({
    id: restaurantTenantId,
    name: "Brown Girl HUT",
    slug: "brown-girl-hut",
    vertical: "restaurant",
    timezone: "Asia/Kolkata",
    status: "active",
    phone: "+919980916929",
    address: "Ferns and vicinity, Bengaluru, Karnataka, India",
    website: "https://www.browngirlhut.com",
    usage: { calls: 96, minutes: 388, bookings: 61 },
    createdAt: isoDaysAgo(now, 95),
  });
  restaurant.serviceMode = "orders";
  restaurant.description =
    "A Bengaluru neighbourhood marketplace for home-cooked food offered by local partners, with live dishes, online UPI payment, and pickup or delivery handover.";
  restaurant.routing = {
    admin: "+919980916929",
    handover: "+919980916929",
    supplier: "+919980916929",
  };
  restaurant.knowledgeDocumentName = "BrownGirlHut_Receptionist-Knowledge-Base.md";
  restaurant.knowledgeBaseText = [
    "Brown Girl HUT is a Bengaluru neighbourhood marketplace for home-cooked food offered by local partners.",
    "Customers can see today's dishes, check what is left, order online, pay by UPI, and collect or receive their order.",
    "Stock resets at midnight Bengaluru time. Delivery mode is set per listing: home pickup, common pickup, or doorstep delivery.",
    "Payment, refund, payout, and billing questions go to Admin. Pickup, delivery, missing, wrong, or handover issues go to the handover coordinator. Ingredients, allergens, dietary suitability, and preparation questions go to the supplier.",
    "Never promise a callback time and never ask for a UPI PIN, OTP, password, or full bank or card number. If a payment is missing, record the order number, amount, time, and payment reference for Admin.",
  ].join("\n");

  const suspended = tenant({
    id: "ten_demo_harbor",
    name: "Harbor Dental Studio",
    slug: "harbor-dental-studio",
    vertical: "clinic",
    timezone: "America/Chicago",
    status: "suspended",
    phone: "+15550106070",
    address: "19 Harbor Drive, Chicago, IL 60601",
    website: null,
    usage: { calls: 18, minutes: 64, bookings: 3 },
    createdAt: isoDaysAgo(now, 58),
  });

  await store.createTenant(clinic);
  await store.createTenant(restaurant);
  await store.createTenant(suspended);

  await store.createUser(
    user({
      id: "usr_demo_platform",
      email: "admin@demo.local",
      name: "Morgan Lee",
      role: "platform_admin",
      tenantId: null,
      createdAt: isoDaysAgo(now, 200),
      lastSeenAt: isoHoursAgo(now, 3),
    }),
  );

  await store.createUser(
    user({
      id: "usr_demo_clinic_admin",
      email: "owner@northside.demo",
      name: "Dr. Riley Chen",
      role: "user",
      tenantId: clinicTenantId,
      createdAt: isoDaysAgo(now, 130),
      lastSeenAt: isoHoursAgo(now, 2),
    }),
  );

  await store.createUser(
    user({
      id: "usr_demo_clinic_staff",
      email: "desk@northside.demo",
      name: "Jordan Kim",
      role: "user",
      tenantId: clinicTenantId,
      createdAt: isoDaysAgo(now, 90),
      lastSeenAt: isoDaysAgo(now, 1),
    }),
  );

  await store.createUser(
    user({
      id: "usr_demo_restaurant_admin",
      email: "owner@browngirlhut.demo",
      name: "Sofia Alvarez",
      role: "user",
      tenantId: restaurantTenantId,
      createdAt: isoDaysAgo(now, 85),
      lastSeenAt: isoHoursAgo(now, 5),
    }),
  );

  await store.createUser(
    user({
      id: "usr_demo_restaurant_staff",
      email: "host@browngirlhut.demo",
      name: "Theo Martin",
      role: "user",
      tenantId: restaurantTenantId,
      createdAt: isoDaysAgo(now, 60),
      lastSeenAt: isoDaysAgo(now, 2),
    }),
  );

  await store.createAgent(
    agent({
      id: clinicAgentId,
      tenantId: clinicTenantId,
      voice: "Polly.Joanna",
      businessHours: clinicHours,
      transferNumber: "+15550102099",
      createdAt: isoDaysAgo(now, 130),
      persona:
        "You are a calm, compassionate receptionist for Northside Family Clinic. The care team includes family medicine, pediatrics, and women's health. Appointments are 30 minutes by default. Ask for the patient's full name and callback number. Never discuss lab results; take a message and tell the patient the clinical team will call them back. For urgent symptoms, direct the caller to 911 or the nearest emergency room.",
      afterHoursMessage:
        "Thank you for calling Northside Family Clinic. Our office is closed right now, but I can help you book an appointment or take a message for the care team.",
    }),
  );

  await store.createAgent(
    agent({
      id: restaurantAgentId,
      tenantId: restaurantTenantId,
      voice: "Polly.Olivia",
      businessHours: restaurantHours,
      transferNumber: "+919980916929",
      createdAt: isoDaysAgo(now, 85),
      greeting: "Thank you for calling Brown Girl HUT. How can I help you today?",
      persona:
        "You are the virtual receptionist for Brown Girl HUT, a Bengaluru marketplace for home-cooked food. Help callers check the live menu and stock, place a pickup or delivery order, understand payment status, and reach the right team. Payment, refund, and payout issues go to Admin. Pickup, delivery, and order handover issues go to the handover coordinator. Ingredients, allergens, and dietary questions go to the supplier. Never promise a callback time and never ask for a UPI PIN, OTP, password, or full bank or card details.",
    }),
  );

  const providers: Provider[] = [
    {
      id: "prv_demo_chen",
      tenantId: clinicTenantId,
      name: "Dr. Riley Chen",
      specialty: "Family medicine",
      slotMinutes: 30,
      workingHours: clinicHours,
      active: true,
      createdAt: isoDaysAgo(now, 130),
      updatedAt: isoDaysAgo(now, 130),
    },
    {
      id: "prv_demo_nair",
      tenantId: clinicTenantId,
      name: "Dr. Priya Nair",
      specialty: "Pediatrics",
      slotMinutes: 30,
      workingHours: clinicHours,
      active: true,
      createdAt: isoDaysAgo(now, 120),
      updatedAt: isoDaysAgo(now, 120),
    },
  ];
  for (const provider of providers) {
    await store.createProvider(provider);
  }

  const menu: MenuItem[] = [
    {
      id: "itm_demo_biryani",
      tenantId: restaurantTenantId,
      name: "Home-style Chicken Biryani",
      description: "Slow-cooked with home-ground spices and served with raita.",
      priceCents: 28000,
      availableQuantity: 8,
      unit: "plate",
      category: "Mains",
      pickupNote: "Common pickup point at Ferns main gate, 12:30 to 14:00.",
      deliveryNote: "Doorstep delivery within Ferns and nearby layouts.",
      active: true,
      createdAt: isoDaysAgo(now, 30),
      updatedAt: isoHoursAgo(now, 2),
    },
    {
      id: "itm_demo_dosa",
      tenantId: restaurantTenantId,
      name: "Ghee Roast Dosa",
      description: "Crisp dosa roasted in ghee, with coconut chutney.",
      priceCents: 12000,
      availableQuantity: 12,
      unit: "piece",
      category: "Breakfast",
      pickupNote: "Home pickup from the partner kitchen.",
      deliveryNote: null,
      active: true,
      createdAt: isoDaysAgo(now, 30),
      updatedAt: isoHoursAgo(now, 3),
    },
    {
      id: "itm_demo_mysore",
      tenantId: restaurantTenantId,
      name: "Mysore Pak",
      description: "Soft ghee-rich sweet made fresh this morning.",
      priceCents: 9000,
      availableQuantity: 15,
      unit: "box",
      category: "Desserts",
      pickupNote: "Common pickup point at Ferns main gate.",
      deliveryNote: "Doorstep delivery within 4 km.",
      active: true,
      createdAt: isoDaysAgo(now, 20),
      updatedAt: isoHoursAgo(now, 1),
    },
    {
      id: "itm_demo_pulao",
      tenantId: restaurantTenantId,
      name: "Veg Pulao",
      description: "Fragrant rice with seasonal vegetables.",
      priceCents: 18000,
      availableQuantity: 0,
      unit: "plate",
      category: "Mains",
      pickupNote: "Home pickup from the partner kitchen.",
      deliveryNote: null,
      active: true,
      createdAt: isoDaysAgo(now, 18),
      updatedAt: isoHoursAgo(now, 1),
    },
    {
      id: "itm_demo_mudde",
      tenantId: restaurantTenantId,
      name: "Ragi Mudde with Saru",
      description: "Finger millet balls with a light home-style sambar.",
      priceCents: 16000,
      availableQuantity: 6,
      unit: "plate",
      category: "Mains",
      pickupNote: "Home pickup from the partner kitchen.",
      deliveryNote: null,
      active: true,
      createdAt: isoDaysAgo(now, 15),
      updatedAt: isoHoursAgo(now, 4),
    },
  ];
  for (const item of menu) {
    await store.createMenuItem(item);
  }

  const orders: Order[] = [
    {
      id: "ord_demo_001",
      tenantId: restaurantTenantId,
      callId: "CA_demo_rest_001",
      orderNumber: "ORD-BGH-1042",
      customerName: "Nisha Rao",
      customerPhone: "+919845012345",
      items: [
        {
          menuItemId: "itm_demo_biryani",
          name: "Home-style Chicken Biryani",
          quantity: 2,
          unitPriceCents: 28000,
        },
      ],
      totalCents: 56000,
      fulfillment: "pickup",
      address: null,
      notes: "Common pickup point.",
      status: "ready",
      paymentStatus: "paid",
      createdAt: isoHoursAgo(now, 3),
      updatedAt: isoHoursAgo(now, 2),
    },
    {
      id: "ord_demo_002",
      tenantId: restaurantTenantId,
      callId: null,
      orderNumber: "ORD-BGH-1043",
      customerName: "Arjun Mehta",
      customerPhone: "+919845067890",
      items: [
        {
          menuItemId: "itm_demo_dosa",
          name: "Ghee Roast Dosa",
          quantity: 3,
          unitPriceCents: 12000,
        },
        {
          menuItemId: "itm_demo_mysore",
          name: "Mysore Pak",
          quantity: 1,
          unitPriceCents: 9000,
        },
      ],
      totalCents: 45000,
      fulfillment: "delivery",
      address: "Flat 402, Ferns Meadows, Bengaluru",
      notes: "Call on arrival.",
      status: "confirmed",
      paymentStatus: "paid",
      createdAt: isoHoursAgo(now, 1),
      updatedAt: isoHoursAgo(now, 1),
    },
  ];
  for (const order of orders) {
    await store.createOrder(order);
  }

  const clinicPhone: PhoneNumber = {
    e164: "+15550102030",
    tenantId: clinicTenantId,
    agentId: clinicAgentId,
    label: "Main line",
    provider: "twilio",
    createdAt: isoDaysAgo(now, 130),
  };
  const restaurantPhone: PhoneNumber = {
    e164: "+919980916929",
    tenantId: restaurantTenantId,
    agentId: restaurantAgentId,
    label: "Reception line",
    provider: "twilio",
    createdAt: isoDaysAgo(now, 85),
  };
  await store.createPhoneNumber(clinicPhone);
  await store.createPhoneNumber(restaurantPhone);
  await store.createPhoneNumber({
    e164: "+15550106070",
    tenantId: "ten_demo_harbor",
    agentId: "agt_demo_harbor",
    label: "Front desk",
    provider: "twilio",
    createdAt: isoDaysAgo(now, 58),
  });
  await store.createAgent(
    agent({
      id: "agt_demo_harbor",
      tenantId: "ten_demo_harbor",
      voice: "Polly.Matthew",
      businessHours: clinicHours,
      transferNumber: null,
      createdAt: isoDaysAgo(now, 58),
    }),
  );

  const appointmentOneId = "apt_demo_001";
  const appointmentTwoId = "apt_demo_002";
  const appointmentThreeId = "apt_demo_003";
  const appointmentFourId = "apt_demo_004";
  const appointmentFiveId = "apt_demo_005";

  const messageOneId = "msg_demo_001";
  const messageTwoId = "msg_demo_002";

  const appointments: Appointment[] = [
    {
      id: appointmentOneId,
      tenantId: clinicTenantId,
      callId: "CA_demo_clinic_001",
      providerId: "prv_demo_chen",
      providerName: "Dr. Riley Chen",
      patientName: "Maya Patel",
      patientPhone: "+14155550111",
      startsAt: localAt(now, clinic.timezone, 2, "10:00"),
      durationMinutes: 30,
      reason: "Annual physical",
      status: "confirmed",
      source: "phone",
      createdAt: isoHoursAgo(now, 2),
      updatedAt: isoHoursAgo(now, 2),
    },
    {
      id: appointmentTwoId,
      tenantId: clinicTenantId,
      callId: null,
      providerId: "prv_demo_chen",
      providerName: "Dr. Riley Chen",
      patientName: "Liam Johnson",
      patientPhone: "+14155550122",
      startsAt: localAt(now, clinic.timezone, 3, "14:30"),
      durationMinutes: 30,
      reason: "Follow-up visit",
      status: "confirmed",
      source: "dashboard",
      createdAt: isoDaysAgo(now, 2),
      updatedAt: isoDaysAgo(now, 2),
    },
    {
      id: appointmentThreeId,
      tenantId: clinicTenantId,
      callId: null,
      providerId: "prv_demo_nair",
      providerName: "Dr. Priya Nair",
      patientName: "Ava Thompson",
      patientPhone: "+14155550133",
      startsAt: localAt(now, clinic.timezone, 5, "09:00"),
      durationMinutes: 45,
      reason: "New patient consultation",
      status: "confirmed",
      source: "phone",
      createdAt: isoDaysAgo(now, 1),
      updatedAt: isoDaysAgo(now, 1),
    },
    {
      id: appointmentFourId,
      tenantId: clinicTenantId,
      callId: null,
      providerId: "prv_demo_nair",
      providerName: "Dr. Priya Nair",
      patientName: "Noah Williams",
      patientPhone: "+14155550144",
      startsAt: localAt(now, clinic.timezone, -3, "11:00"),
      durationMinutes: 30,
      reason: "Sore throat",
      status: "completed",
      source: "phone",
      createdAt: isoDaysAgo(now, 5),
      updatedAt: isoDaysAgo(now, 3),
    },
    {
      id: appointmentFiveId,
      tenantId: clinicTenantId,
      callId: null,
      providerId: "prv_demo_chen",
      providerName: "Dr. Riley Chen",
      patientName: "Emma Brown",
      patientPhone: "+14155550155",
      startsAt: localAt(now, clinic.timezone, -6, "15:00"),
      durationMinutes: 30,
      reason: "Medication review",
      status: "cancelled",
      source: "phone",
      createdAt: isoDaysAgo(now, 9),
      updatedAt: isoDaysAgo(now, 7),
    },
  ];

  for (const appointment of appointments) {
    await store.createAppointment(appointment);
  }

  const calls: CallSeed[] = [
    {
      id: "CA_demo_clinic_001",
      tenantId: clinicTenantId,
      agentId: clinicAgentId,
      from: "+14155550111",
      to: "+15550102030",
      status: "completed",
      startedAt: isoHoursAgo(now, 2),
      durationSeconds: 184,
      outcome: "Appointment booked for Maya Patel",
      bookingId: appointmentOneId,
      transcript: [
        [
          "assistant",
          "Thank you for calling Northside Family Clinic. This is Ava. How may I help?",
        ],
        ["caller", "Hi, I'd like to book an annual physical with Dr. Chen."],
        ["assistant", "Of course. May I have your full name and date of birth?"],
        ["caller", "Maya Patel. I can give my date of birth if you need it."],
        ["assistant", "Thank you, Maya. Do you have a preferred day this week?"],
        ["caller", "Thursday morning would be great."],
        ["tool", "check_availability: Thursday 10:00 AM is available with Dr. Chen."],
        [
          "assistant",
          "Dr. Chen has ten o'clock Thursday morning available. Would you like me to reserve that?",
        ],
        ["caller", "Yes, please."],
        ["tool", "book_appointment: confirmed for Maya Patel, Thursday at 10:00 AM, 30 minutes."],
        [
          "assistant",
          "You're confirmed for Thursday at ten with Dr. Chen. We'll send a reminder before your visit. Is there anything else?",
        ],
        ["caller", "No, that's all. Thank you."],
      ],
    },
    {
      id: "CA_demo_clinic_002",
      tenantId: clinicTenantId,
      agentId: clinicAgentId,
      from: "+14155550122",
      to: "+15550102030",
      status: "completed",
      startedAt: isoHoursAgo(now, 5),
      durationSeconds: 96,
      outcome: "Answered hours and parking question",
      transcript: [
        ["assistant", "Northside Family Clinic, this is Ava. How can I help?"],
        ["caller", "What time do you close today, and is there parking?"],
        [
          "assistant",
          "We close at five thirty today. There is a parking garage on Maple Avenue, right next to the building.",
        ],
        ["caller", "Perfect, thank you."],
        ["assistant", "You're welcome. Have a good day."],
      ],
    },
    {
      id: "CA_demo_clinic_003",
      tenantId: clinicTenantId,
      agentId: clinicAgentId,
      from: "+14155550166",
      to: "+15550102030",
      status: "no_answer",
      startedAt: isoDaysAgo(now, 1),
      durationSeconds: 0,
      outcome: "Caller hung up before speaking",
      transcript: [],
    },
    {
      id: "CA_demo_clinic_004",
      tenantId: clinicTenantId,
      agentId: clinicAgentId,
      from: "+14155550177",
      to: "+15550102030",
      status: "completed",
      startedAt: isoDaysAgo(now, 2),
      durationSeconds: 143,
      outcome: "Message taken for the clinical team",
      messageId: messageOneId,
      transcript: [
        ["assistant", "Northside Family Clinic, this is Ava. How may I help?"],
        ["caller", "I'm calling about my lab results from last week."],
        [
          "assistant",
          "I can't discuss lab results, but I can have the clinical team call you. May I have your name and the best number?",
        ],
        ["caller", "Grace Miller, and this number is fine."],
        [
          "assistant",
          "Thank you, Grace. I've passed your message to the clinical team. They'll call you back today.",
        ],
      ],
    },
    {
      id: "CA_demo_clinic_005",
      tenantId: clinicTenantId,
      agentId: clinicAgentId,
      from: "+14155550188",
      to: "+15550102030",
      status: "completed",
      startedAt: isoDaysAgo(now, 3),
      durationSeconds: 207,
      outcome: "Appointment rescheduled",
      transcript: [
        ["assistant", "Northside Family Clinic, this is Ava."],
        ["caller", "I need to move my Friday appointment."],
        ["assistant", "I can help with that. May I have your name?"],
        ["caller", "It's Noah Williams."],
        [
          "assistant",
          "Thanks, Noah. Friday is currently your sore throat visit. What day works better?",
        ],
        ["caller", "Could we do Wednesday at eleven?"],
        ["assistant", "Wednesday at eleven is available. I've moved your visit. You're all set."],
      ],
    },
    {
      id: "CA_demo_clinic_006",
      tenantId: clinicTenantId,
      agentId: clinicAgentId,
      from: "+14155550199",
      to: "+15550102030",
      status: "completed",
      startedAt: isoDaysAgo(now, 5),
      durationSeconds: 72,
      outcome: "Caller cancelled an appointment",
      transcript: [
        ["assistant", "Northside Family Clinic, this is Ava."],
        ["caller", "I need to cancel my Monday appointment."],
        ["assistant", "I can take care of that. I've cancelled it. Would you like to rebook?"],
        ["caller", "Not right now, thank you."],
      ],
    },
    {
      id: "CA_demo_rest_001",
      tenantId: restaurantTenantId,
      agentId: restaurantAgentId,
      from: "+919845012345",
      to: "+919980916929",
      status: "completed",
      startedAt: isoHoursAgo(now, 1),
      durationSeconds: 151,
      outcome: "Order placed for Nisha Rao (ORD-BGH-1042)",
      transcript: [
        ["assistant", "Thanks for calling Brown Girl HUT. This is Ava. How can I help?"],
        ["caller", "Do you have chicken biryani today?"],
        [
          "assistant",
          "Yes, eight plates are left. Two plates would be 560 rupees. Would you like pickup or delivery?",
        ],
        ["caller", "Pickup, please. Two plates."],
        [
          "assistant",
          "Pickup is at the Ferns main gate between 12:30 and 2 PM. May I have your name and phone number?",
        ],
        ["caller", "Nisha Rao, 98450 12345."],
        [
          "tool",
          "place_order: ORD-BGH-1042, 2 x Home-style Chicken Biryani, pickup, total INR 560, payment paid.",
        ],
        [
          "assistant",
          "Your order ORD-BGH-1042 is confirmed for two biryani plates at the Ferns main gate between 12:30 and 2 PM. Payment shows as received.",
        ],
        ["caller", "Perfect, thank you."],
      ],
    },
    {
      id: "CA_demo_rest_002",
      tenantId: restaurantTenantId,
      agentId: restaurantAgentId,
      from: "+919845098765",
      to: "+919980916929",
      status: "completed",
      startedAt: isoDaysAgo(now, 1),
      durationSeconds: 88,
      outcome: "Answered menu and stock question",
      transcript: [
        ["assistant", "Brown Girl HUT, this is Ava."],
        ["caller", "Do you still have Mysore Pak?"],
        [
          "assistant",
          "Yes, 15 boxes are left at 90 rupees each. I can arrange common pickup at the Ferns main gate or doorstep delivery within 4 km.",
        ],
        ["caller", "Great, I will order on the website. Thanks."],
      ],
    },
    {
      id: "CA_demo_rest_003",
      tenantId: restaurantTenantId,
      agentId: restaurantAgentId,
      from: "+919845011122",
      to: "+919980916929",
      status: "completed",
      startedAt: isoDaysAgo(now, 3),
      durationSeconds: 132,
      outcome: "Payment issue routed to Admin",
      messageId: messageTwoId,
      transcript: [
        ["assistant", "Thanks for calling Brown Girl HUT. This is Ava."],
        ["caller", "I paid for order ORD-BGH-1029 but I did not get a confirmation."],
        [
          "assistant",
          "I can take the details and ask Admin to check. I cannot confirm the payment on this call. May I have your name, callback number, order number and the payment reference?",
        ],
        ["caller", "Kavya S., this number. Order ORD-BGH-1029, UPI reference 4182 7790 1123."],
        [
          "assistant",
          "Thank you. I have recorded the order number and payment reference for Admin. They will call you back. Please do not share your UPI PIN or any OTP with anyone.",
        ],
      ],
    },
    {
      id: "CA_demo_rest_004",
      tenantId: restaurantTenantId,
      agentId: restaurantAgentId,
      from: "+919845067890",
      to: "+919980916929",
      status: "completed",
      startedAt: isoDaysAgo(now, 4),
      durationSeconds: 174,
      outcome: "Order placed for Arjun Mehta (ORD-BGH-1043)",
      transcript: [
        ["assistant", "Brown Girl HUT, this is Ava."],
        ["caller", "Can you deliver three ghee roast dosas and one box of Mysore Pak?"],
        [
          "assistant",
          "Yes. That comes to 450 rupees. Doorstep delivery is available within Ferns and nearby layouts. May I have your name, number and delivery address?",
        ],
        ["caller", "Arjun Mehta, 98450 67890. Flat 402, Ferns Meadows."],
        [
          "tool",
          "place_order: ORD-BGH-1043, 3 x Ghee Roast Dosa, 1 x Mysore Pak, delivery, total INR 450, payment paid.",
        ],
        [
          "assistant",
          "Order ORD-BGH-1043 is confirmed for doorstep delivery to Flat 402, Ferns Meadows. The team will hand it over at the address.",
        ],
      ],
    },
    {
      id: "CA_demo_rest_005",
      tenantId: restaurantTenantId,
      agentId: restaurantAgentId,
      from: "+919845055566",
      to: "+919980916929",
      status: "no_answer",
      startedAt: isoDaysAgo(now, 6),
      durationSeconds: 0,
      outcome: "No speech detected",
      transcript: [],
    },
  ];

  for (const call of calls) {
    await store.createCall(seedCall(call));
  }

  const messages: CallbackMessage[] = [
    {
      id: messageOneId,
      tenantId: clinicTenantId,
      callId: "CA_demo_clinic_004",
      name: "Grace Miller",
      phone: "+14155550177",
      message:
        "Calling about lab results from last week. Asked the clinical team to return her call today.",
      department: "general",
      reference: null,
      status: "new",
      createdAt: isoDaysAgo(now, 2),
    },
    {
      id: messageTwoId,
      tenantId: restaurantTenantId,
      callId: "CA_demo_rest_003",
      name: "Kavya S.",
      phone: "+919845011122",
      message:
        "Paid for order ORD-BGH-1029 but no confirmation arrived. Asked Admin to verify the payment against UPI reference 4182 7790 1123. Do not promise a callback time.",
      department: "admin",
      reference: "ORD-BGH-1029",
      status: "new",
      createdAt: isoDaysAgo(now, 3),
    },
    {
      id: "msg_demo_004",
      tenantId: restaurantTenantId,
      callId: null,
      name: "Rahul Menon",
      phone: "+919845033344",
      message:
        "Asked whether the ghee roast dosa batter contains gluten and whether it is cooked separately from wheat items. Wants the supplier to confirm before ordering.",
      department: "supplier",
      reference: "Ghee Roast Dosa",
      status: "new",
      createdAt: isoDaysAgo(now, 1),
    },
    {
      id: "msg_demo_003",
      tenantId: clinicTenantId,
      callId: null,
      name: "Ethan Cole",
      phone: "+14155550190",
      message: "Needs a refill request form sent by email. Front desk followed up on Tuesday.",
      department: "general",
      reference: null,
      status: "handled",
      createdAt: isoDaysAgo(now, 8),
    },
  ];

  for (const message of messages) {
    await store.createMessage(message);
  }
}
