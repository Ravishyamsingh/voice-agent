import { strFromU8, unzipSync } from "fflate";
import { z } from "zod";
import type {
  BusinessHours,
  KnowledgeAnalysis,
  KnowledgeMenuDraft,
  KnowledgeProfile,
  ServiceMode,
  Vertical,
  Weekday,
} from "@rapida/shared";
import {
  DEFAULT_BUSINESS_HOURS,
  KNOWLEDGE_MAX_CHARACTERS,
  KNOWLEDGE_MAX_CHARACTERS_MESSAGE,
  WEEKDAYS,
  businessHoursSchema,
  defaultServiceMode,
} from "@rapida/shared";
import type { LlmClient } from "./llm";

const MAX_CHARACTERS = KNOWLEDGE_MAX_CHARACTERS;

export class KnowledgeDocumentError extends Error {
  constructor(
    message: string,
    readonly code: "UNSUPPORTED" | "EMPTY" | "TOO_LARGE",
  ) {
    super(message);
    this.name = "KnowledgeDocumentError";
  }
}

function decodeEntities(value: string): string {
  return value
    .replaceAll("&amp;", "&")
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"')
    .replaceAll("&apos;", "'")
    .replaceAll("&#39;", "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) =>
      String.fromCodePoint(Number.parseInt(hex, 16)),
    )
    .replace(/&#(\d+);/g, (_, code: string) => String.fromCodePoint(Number.parseInt(code, 10)));
}

function documentXmlToText(xml: string): string {
  return decodeEntities(
    xml
      .replace(/<w:tab\/>/g, "\t")
      .replace(/<w:br\/>/g, "\n")
      .replace(/<\/w:p>/g, "\n")
      .replace(/<[^>]+>/g, ""),
  )
    .replace(/\r\n/g, "\n")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function extractDocumentText(input: { fileName: string; bytes: Uint8Array }): string {
  const name = input.fileName.toLowerCase();
  let text: string;

  if (name.endsWith(".docx")) {
    let archive: Record<string, Uint8Array>;
    try {
      archive = unzipSync(input.bytes);
    } catch {
      throw new KnowledgeDocumentError(
        "That Word file could not be opened. Save it as .docx and try again.",
        "UNSUPPORTED",
      );
    }
    const document = archive["word/document.xml"];
    if (!document) {
      throw new KnowledgeDocumentError(
        "That Word file does not contain readable document text.",
        "UNSUPPORTED",
      );
    }
    text = documentXmlToText(strFromU8(document));
  } else if (
    name.endsWith(".txt") ||
    name.endsWith(".md") ||
    name.endsWith(".markdown") ||
    name.endsWith(".csv")
  ) {
    text = new TextDecoder("utf-8").decode(input.bytes);
  } else if (name.endsWith(".doc")) {
    throw new KnowledgeDocumentError(
      "Older .doc files are not supported. Open the file in Word and save it as .docx.",
      "UNSUPPORTED",
    );
  } else {
    throw new KnowledgeDocumentError(
      "Upload a .txt, .md, .csv, or .docx knowledge base.",
      "UNSUPPORTED",
    );
  }

  text = text.replace(/\u0000/g, "").trim();
  if (text.length < 20) {
    throw new KnowledgeDocumentError(
      "The document did not contain enough text to set up the workspace.",
      "EMPTY",
    );
  }
  if (text.length > MAX_CHARACTERS) {
    throw new KnowledgeDocumentError(KNOWLEDGE_MAX_CHARACTERS_MESSAGE, "TOO_LARGE");
  }
  return text;
}

function firstMatch(text: string, patterns: RegExp[]): string | null {
  for (const pattern of patterns) {
    const match = pattern.exec(text);
    if (match?.[1]) return match[1].trim();
  }
  return null;
}

function extractPhone(text: string, vertical: Vertical, timezone: string): string | null {
  const contextual = firstMatch(text, [
    /(?:contact us number is|call us (?:on|at)|phone(?: number)?(?: is|:))\s*([+\d][\d\s().-]{7,18})/i,
    /(?:^|\n)\s*([+]\d{1,3}[\d\s-]{7,15})(?:\s|$)/m,
  ]);
  const raw =
    contextual ??
    firstMatch(text, [/((?:\+91[\s-]?)?[6-9]\d{9})\b/]) ??
    firstMatch(text, [/\+\d{1,3}[\d\s-]{7,15}/]);
  if (!raw) return null;

  const digits = raw.replace(/\D/g, "");
  if (digits.length < 8 || digits.length > 15) return null;
  if (raw.trim().startsWith("+")) return `+${digits}`;
  if (digits.length === 10) {
    if (timezone === "Asia/Kolkata" || vertical === "restaurant") return `+91${digits}`;
    return `+1${digits}`;
  }
  if (digits.length === 11 && digits.startsWith("1")) return `+${digits}`;
  if (digits.length === 12 && digits.startsWith("91")) return `+${digits}`;
  return `+${digits}`;
}

function inferTimezone(text: string): string | null {
  const lower = text.toLowerCase();
  const cities: Array<[string, string]> = [
    ["bengaluru", "Asia/Kolkata"],
    ["bangalore", "Asia/Kolkata"],
    ["mumbai", "Asia/Kolkata"],
    ["delhi", "Asia/Kolkata"],
    ["hyderabad", "Asia/Kolkata"],
    ["chennai", "Asia/Kolkata"],
    ["new york", "America/New_York"],
    ["chicago", "America/Chicago"],
    ["denver", "America/Denver"],
    ["los angeles", "America/Los_Angeles"],
    ["seattle", "America/Los_Angeles"],
    ["toronto", "America/Toronto"],
    ["london", "Europe/London"],
    ["dublin", "Europe/Dublin"],
    ["paris", "Europe/Paris"],
    ["dubai", "Asia/Dubai"],
    ["singapore", "Asia/Singapore"],
    ["sydney", "Australia/Sydney"],
    ["melbourne", "Australia/Melbourne"],
    ["auckland", "Pacific/Auckland"],
  ];
  const city = cities.find(([keyword]) => lower.includes(keyword));
  if (city) return city[1];
  if (lower.includes("india")) return "Asia/Kolkata";
  if (lower.includes("uk") || lower.includes("united kingdom")) return "Europe/London";
  return null;
}

function inferVertical(text: string): Vertical | null {
  const lower = text.toLowerCase();
  const foodScore = [
    "menu",
    "dish",
    "food",
    "order",
    "pickup",
    "delivery",
    "ingredient",
    "allergen",
    "restaurant",
    "kitchen",
  ].filter((word) => lower.includes(word)).length;
  const clinicScore = [
    "patient",
    "doctor",
    "clinic",
    "appointment",
    "medical",
    "dentist",
    "prescription",
    "physician",
  ].filter((word) => lower.includes(word)).length;
  if (foodScore === 0 && clinicScore === 0) return null;
  return foodScore >= clinicScore ? "restaurant" : "clinic";
}

function inferBusinessName(text: string): string | null {
  const name = firstMatch(text, [
    /\*\*([A-Z][A-Z0-9 &'’.-]{2,50})\s*\//,
    /(?:thank you for calling|welcome to|you(?:'re| are) (?:calling|through to))\s+([A-Z][A-Za-z0-9 &'’.-]{2,60}?)(?:[.,!?\n]|$)/i,
    /^#\s+([A-Za-z0-9 &'’.-]{3,60})$/m,
  ]);
  if (!name) return null;
  const cleaned = name
    .replace(/^receptionist\s+/i, "")
    .replace(/\s+knowledge base$/i, "")
    .replace(/[.,;:]+$/, "")
    .trim();
  return cleaned.length >= 2 ? cleaned : null;
}

function inferDescription(text: string): string | null {
  const match = /\b([A-Z][A-Za-z0-9 &'’.-]{2,60})\s+is\s+([^.\n]{20,300}\.)/i.exec(text);
  if (!match) return null;
  return `${match[1]} is ${match[2].trim()}`.slice(0, 800);
}

function inferGreeting(text: string): string | null {
  const match = /(?:thank you for calling|thanks for calling|welcome to)[^.\n]{2,180}\./i.exec(
    text,
  );
  return match ? match[0].trim() : null;
}

function inferWebsite(text: string): string | null {
  const match =
    /(?:https?:\/\/)?(?:www\.)?([a-z0-9-]+\.(?:com|in|co|org|net|io|ai|shop|food))(?:\/\S*)?/i.exec(
      text,
    );
  return match ? match[0].replace(/[.,;)]+$/, "") : null;
}

function inferAddress(text: string): string | null {
  const match =
    /([A-Z][A-Za-z .'-]{2,40},\s*(?:[A-Z][A-Za-z .'-]{2,40},\s*)?(?:India|USA|United States|UK|United Kingdom|Canada|Australia|Singapore|UAE)\b[^\n.]{0,60})/i.exec(
      text,
    );
  if (match) return match[1].trim().slice(0, 240);
  if (/\bbengaluru\b/i.test(text)) return "Bengaluru, India";
  return null;
}

const DAY_ALIASES: Record<string, Weekday> = {
  mon: "monday",
  monday: "monday",
  tue: "tuesday",
  tues: "tuesday",
  tuesday: "tuesday",
  wed: "wednesday",
  weds: "wednesday",
  wednesday: "wednesday",
  thu: "thursday",
  thur: "thursday",
  thurs: "thursday",
  thursday: "thursday",
  fri: "friday",
  friday: "friday",
  sat: "saturday",
  saturday: "saturday",
  sun: "sunday",
  sunday: "sunday",
};

function parseClock(value: string): string | null {
  const match = /^(\d{1,2})(?::(\d{2}))?\s*(a\.?m\.?|p\.?m\.?)?$/i.exec(value.trim());
  if (!match) return null;
  let hour = Number.parseInt(match[1] ?? "", 10);
  const minute = Number.parseInt(match[2] ?? "0", 10);
  const meridiem = match[3]?.replaceAll(".", "").toLowerCase();
  if (!Number.isInteger(hour) || !Number.isInteger(minute) || minute > 59) {
    return null;
  }
  if (meridiem) {
    if (hour < 1 || hour > 12) return null;
    if (meridiem === "pm" && hour < 12) hour += 12;
    if (meridiem === "am" && hour === 12) hour = 0;
  } else if (hour > 23) {
    return null;
  }
  return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}

function inferHours(text: string): BusinessHours | null {
  const hours = {} as BusinessHours;
  for (const day of WEEKDAYS) {
    hours[day] = { ...DEFAULT_BUSINESS_HOURS[day], closed: true };
  }

  const aliases = Object.keys(DAY_ALIASES).join("|");
  const dayPattern = new RegExp(`\\b(${aliases})\\b`, "gi");
  const rangePattern = new RegExp(
    `\\b(${aliases})\\s*(?:-|–|—|\\bto\\b|\\bthrough\\b)\\s*(${aliases})\\b`,
    "i",
  );
  const timeRangePattern = new RegExp(
    String.raw`(\d{1,2}(?::\d{2})?\s*(?:a\.?m\.?|p\.?m\.?)?)\s*(?:-|–|—|\bto\b|\buntil\b)\s*(\d{1,2}(?::\d{2})?\s*(?:a\.?m\.?|p\.?m\.?)?)`,
    "i",
  );

  let found = false;
  for (const line of text.split(/\r?\n/)) {
    const lower = line.toLowerCase();
    const dayMatches = [...line.matchAll(dayPattern)]
      .map((match) => DAY_ALIASES[match[1]?.toLowerCase() ?? ""])
      .filter((day): day is Weekday => Boolean(day));
    const targetDays = new Set<Weekday>();

    if (/\b(?:daily|every day|all days)\b/i.test(line)) {
      for (const day of WEEKDAYS) targetDays.add(day);
    }

    const dayRange = rangePattern.exec(line);
    if (dayRange) {
      const start = DAY_ALIASES[dayRange[1]?.toLowerCase() ?? ""];
      const end = DAY_ALIASES[dayRange[2]?.toLowerCase() ?? ""];
      const startIndex = WEEKDAYS.indexOf(start);
      const endIndex = WEEKDAYS.indexOf(end);
      if (startIndex >= 0 && endIndex >= startIndex) {
        for (let index = startIndex; index <= endIndex; index += 1) {
          targetDays.add(WEEKDAYS[index] as Weekday);
        }
      }
    } else {
      for (const day of dayMatches) targetDays.add(day);
    }

    if (targetDays.size === 0) continue;
    if (/\bclosed\b/i.test(lower)) {
      for (const day of targetDays) hours[day].closed = true;
      found = true;
      continue;
    }

    const timeRange = timeRangePattern.exec(line);
    if (!timeRange) continue;
    const open = parseClock(timeRange[1] ?? "");
    const close = parseClock(timeRange[2] ?? "");
    if (!open || !close || open >= close) continue;
    for (const day of targetDays) {
      hours[day] = { closed: false, open, close };
    }
    found = true;
  }

  return found ? hours : null;
}

function splitCsvRow(line: string): string[] {
  const cells: string[] = [];
  let cell = "";
  let quoted = false;

  for (let index = 0; index < line.length; index += 1) {
    const character = line[index];
    if (character === '"') {
      if (quoted && line[index + 1] === '"') {
        cell += '"';
        index += 1;
      } else {
        quoted = !quoted;
      }
    } else if (character === "," && !quoted) {
      cells.push(cell.trim());
      cell = "";
    } else {
      cell += character;
    }
  }
  cells.push(cell.trim());
  return cells;
}

function compactHeader(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]/g, "");
}

function csvColumnIndex(headers: string[], aliases: string[]): number {
  return headers.findIndex((header) => aliases.includes(header));
}

function parseCsvAmount(value: string | undefined, cents: boolean): number | null {
  if (!value?.trim()) return null;
  const amount = Number(value.replace(/[₹$€£,\s]/g, ""));
  if (!Number.isFinite(amount) || amount < 0) return null;
  return cents ? Math.round(amount) : Math.round(amount * 100);
}

function parseCsvQuantity(value: string | undefined): number | null {
  if (!value?.trim()) return null;
  const quantity = Number(value.replace(/[,\s]/g, ""));
  if (!Number.isInteger(quantity) || quantity < 0) return null;
  return quantity;
}

function singularUnit(value: string): string {
  const normalized = value.trim().slice(0, 20);
  return normalized.replace(/s$/i, "") || "piece";
}

function inferCsvMenuItems(text: string): KnowledgeMenuDraft[] {
  const rows = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map(splitCsvRow)
    .filter((row) => row.length >= 2);
  if (rows.length < 2) return [];

  const headers = rows[0]?.map(compactHeader) ?? [];
  const nameIndex = csvColumnIndex(headers, [
    "name",
    "item",
    "dish",
    "menuitem",
    "itemname",
    "dishname",
  ]);
  const descriptionIndex = csvColumnIndex(headers, ["description", "details"]);
  const priceCentsIndex = csvColumnIndex(headers, ["pricecents", "cents"]);
  const priceIndex = csvColumnIndex(headers, ["price", "amount", "cost", "rate"]);
  const quantityIndex = csvColumnIndex(headers, [
    "availablequantity",
    "quantity",
    "stock",
    "instock",
  ]);
  const unitIndex = csvColumnIndex(headers, ["unit", "uom"]);
  const categoryIndex = csvColumnIndex(headers, ["category", "type"]);
  const hasHeader =
    nameIndex >= 0 && (priceIndex >= 0 || priceCentsIndex >= 0 || quantityIndex >= 0);

  const dataRows = hasHeader
    ? rows.slice(1)
    : rows.filter((row) => {
        const amount = parseCsvAmount(row[1], false);
        return Boolean(row[0]?.trim()) && amount !== null;
      });
  if (dataRows.length === 0) return [];

  const items: KnowledgeMenuDraft[] = [];
  for (const row of dataRows) {
    const name = (hasHeader ? row[nameIndex] : row[0])?.trim() ?? "";
    if (name.length < 2 || /^(name|item|dish|menu item|description|price|amount)$/i.test(name)) {
      continue;
    }

    const priceCents = hasHeader
      ? parseCsvAmount(
          row[priceCentsIndex >= 0 ? priceCentsIndex : priceIndex],
          priceCentsIndex >= 0,
        )
      : parseCsvAmount(row[1], false);
    const availableQuantity = hasHeader ? parseCsvQuantity(row[quantityIndex]) : null;
    if (priceCents === null && availableQuantity === null) continue;

    items.push({
      name: name.slice(0, 100),
      description: (hasHeader ? (row[descriptionIndex] ?? "") : (row[2] ?? "")).slice(0, 400),
      priceCents,
      availableQuantity,
      unit: singularUnit(hasHeader ? (row[unitIndex] ?? "") : (row[3] ?? "")),
      category:
        (hasHeader ? (row[categoryIndex] ?? "Menu") : (row[4] ?? "Menu")).slice(0, 60) || "Menu",
    });
    if (items.length >= 100) break;
  }
  return items;
}

function inferMenuItems(text: string): KnowledgeMenuDraft[] {
  const csvItems = inferCsvMenuItems(text);
  if (csvItems.length > 0) return csvItems;

  const items: KnowledgeMenuDraft[] = [];
  const lines = text.split("\n");
  for (const line of lines) {
    const match =
      /^\s*[-*•]?\s*([A-Za-z][A-Za-z0-9 &'()./-]{2,60})\s*[-–—:|]\s*(?:₹|rs\.?|inr|\$|usd)?\s*(\d{1,6})(?:\s*(?:₹|rs\.?|inr|usd))?\s*(?:for|per)?\s*(piece|pieces|plate|plates|portion|portions|kg|gram|g|pack|packet|box|dozen)?\s*(?:[-–—:|]\s*(.+))?$/i.exec(
        line,
      );
    if (!match) continue;
    const [, name, amount, unit, description] = match;
    if (!name || !amount) continue;
    if (/^(date|time|phone|contact|order|coupon|member|payment|amount)/i.test(name)) {
      continue;
    }
    items.push({
      name: name.trim(),
      description: (description ?? "").trim().slice(0, 400),
      priceCents: Number.parseInt(amount, 10) * 100,
      availableQuantity: null,
      unit: unit?.replace(/s$/, "") ?? "piece",
      category: "Menu",
    });
    if (items.length >= 100) break;
  }
  return items;
}

function fallbackProfile(text: string): KnowledgeProfile {
  const inferredVertical = inferVertical(text);
  const detectedMenuItems = inferMenuItems(text);
  const vertical = inferredVertical ?? (detectedMenuItems.length > 0 ? "restaurant" : null);
  const menuItems = vertical === "restaurant" ? detectedMenuItems : [];
  const timezone = inferTimezone(text);
  const description = inferDescription(text);

  return finalizeProfile({
    businessName: inferBusinessName(text),
    vertical,
    serviceMode: vertical ? defaultServiceMode(vertical) : null,
    timezone,
    phone: extractPhone(text, vertical ?? "clinic", timezone ?? "UTC"),
    website: inferWebsite(text),
    address: inferAddress(text),
    description:
      description ??
      text
        .split("\n")
        .map((line) => line.trim())
        .find((line) => line.length > 60 && !line.startsWith("#")) ??
      null,
    greeting: inferGreeting(text),
    afterHoursMessage: null,
    persona: null,
    businessHours: inferHours(text),
    menuItems,
  });
}

const geminiResultSchema = z.object({
  businessName: z.string().nullable().optional(),
  vertical: z.enum(["clinic", "restaurant"]).nullable().optional(),
  serviceMode: z.enum(["appointments", "reservations", "orders", "hybrid"]).nullable().optional(),
  timezone: z.string().nullable().optional(),
  phone: z.string().nullable().optional(),
  website: z.string().nullable().optional(),
  address: z.string().nullable().optional(),
  description: z.string().nullable().optional(),
  greeting: z.string().nullable().optional(),
  afterHoursMessage: z.string().nullable().optional(),
  persona: z.string().nullable().optional(),
  businessHours: businessHoursSchema.nullable().optional(),
  menuItems: z
    .array(
      z.object({
        name: z.string(),
        description: z.string().nullable().optional(),
        priceCents: z.number().int().nonnegative().nullable().optional(),
        price: z.number().nonnegative().nullable().optional(),
        availableQuantity: z.number().int().nonnegative().optional(),
        unit: z.string().nullable().optional(),
        category: z.string().nullable().optional(),
      }),
    )
    .max(200)
    .optional(),
});

function buildGeminiPrompt(text: string): string {
  return [
    "You extract setup data for an AI phone receptionist from a business knowledge-base document.",
    "Return ONLY a JSON object. Do not invent facts. Use null for anything the document does not state.",
    "Required keys:",
    'businessName (string|null), vertical ("clinic"|"restaurant"|null), serviceMode ("appointments"|"reservations"|"orders"|"hybrid"|null), timezone (IANA string|null), phone (E.164|null), website, address, description, greeting, afterHoursMessage, persona, businessHours, menuItems.',
    "greeting must be the exact opening line the document tells the receptionist to say.",
    "persona must summarize how the receptionist should answer and what it must not do, in 2 to 6 sentences.",
    'businessHours must have monday..sunday keys, each {closed:boolean, open:"HH:MM", close:"HH:MM"}; null when the document does not give opening hours.',
    "menuItems must only include dishes explicitly listed with a price or stock in the document; each item is {name, description, priceCents, availableQuantity, unit, category}. priceCents is the integer price in the smallest currency unit. Use [] when the document has no dish list.",
    'For a food marketplace or restaurant use vertical "restaurant" and serviceMode "orders" or "hybrid".',
    "Call the callback rules out in persona: never promise a callback time; never ask for UPI PIN, OTP, password, or full bank/card numbers.",
    "",
    "DOCUMENT:",
    text,
  ].join("\n");
}

function finalizeProfile(input: Omit<KnowledgeProfile, "missingFields">): KnowledgeProfile {
  const missing: string[] = [];
  if (!input.businessName) missing.push("businessName");
  if (!input.vertical) missing.push("vertical");
  if (!input.timezone) missing.push("timezone");
  if (!input.description) missing.push("description");
  if (!input.greeting) missing.push("greeting");
  if (!input.businessHours) missing.push("businessHours");
  if (!input.phone) missing.push("phone");
  if (input.vertical === "restaurant" && input.menuItems.length === 0) {
    missing.push("menuItems");
  }
  return { ...input, missingFields: missing };
}

async function analyzeWithGemini(llm: LlmClient, text: string): Promise<KnowledgeProfile | null> {
  if (!llm.generateJson) return null;
  try {
    const raw = await llm.generateJson(buildGeminiPrompt(text));
    const parsed = geminiResultSchema.safeParse(
      JSON.parse(raw.replace(/^```json\s*/i, "").replace(/```\s*$/, "")),
    );
    if (!parsed.success) return null;
    const data = parsed.data;

    const menuItems: KnowledgeMenuDraft[] = (data.menuItems ?? []).map((item) => ({
      name: item.name.trim().slice(0, 100),
      description: (item.description ?? "").trim().slice(0, 400),
      priceCents:
        item.priceCents ?? (typeof item.price === "number" ? Math.round(item.price * 100) : null),
      availableQuantity: item.availableQuantity ?? null,
      unit: (item.unit ?? "piece").trim().slice(0, 20),
      category: (item.category ?? "Menu").trim().slice(0, 60),
    }));

    return finalizeProfile({
      businessName: data.businessName?.trim() || null,
      vertical: data.vertical ?? null,
      serviceMode: data.serviceMode ?? (data.vertical ? defaultServiceMode(data.vertical) : null),
      timezone: data.timezone?.trim() || null,
      phone: data.phone?.trim() || null,
      website: data.website?.trim() || null,
      address: data.address?.trim() || null,
      description: data.description?.trim() || null,
      greeting: data.greeting?.trim() || null,
      afterHoursMessage: data.afterHoursMessage?.trim() || null,
      persona: data.persona?.trim() || null,
      businessHours: data.businessHours ?? null,
      menuItems,
    });
  } catch {
    return null;
  }
}

export async function analyzeKnowledgeDocument(input: {
  text: string;
  fileName: string;
  llm: LlmClient | null;
}): Promise<KnowledgeAnalysis> {
  if (input.text.length > MAX_CHARACTERS) {
    throw new KnowledgeDocumentError(KNOWLEDGE_MAX_CHARACTERS_MESSAGE, "TOO_LARGE");
  }
  const geminiProfile = input.llm ? await analyzeWithGemini(input.llm, input.text) : null;
  const profile = geminiProfile ?? fallbackProfile(input.text);

  return {
    profile,
    documentName: input.fileName.slice(0, 200),
    characterCount: input.text.length,
    source: geminiProfile ? "gemini" : "document",
    text: input.text,
  };
}

export function defaultHoursTemplate(): BusinessHours {
  return structuredClone(DEFAULT_BUSINESS_HOURS);
}

export function normalizeHours(value: BusinessHours | null): BusinessHours | null {
  if (!value) return null;
  const hours = {} as BusinessHours;
  for (const day of WEEKDAYS) {
    const entry = value[day as Weekday];
    hours[day] = entry ?? DEFAULT_BUSINESS_HOURS[day];
  }
  return hours;
}

export function defaultServiceModeFor(vertical: Vertical): ServiceMode {
  return defaultServiceMode(vertical);
}
