function escapeXml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

export function sanitizeSpokenText(value: string, maxLength = 600): string {
  const cleaned = value
    .replace(/[*_#`~]/g, "")
    .replace(/\[(.*?)\]\(.*?\)/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
  if (cleaned.length <= maxLength) return cleaned;
  const cut = cleaned.slice(0, maxLength);
  const lastSentence = Math.max(
    cut.lastIndexOf(". "),
    cut.lastIndexOf("? "),
    cut.lastIndexOf("! "),
  );
  return lastSentence > 80 ? cut.slice(0, lastSentence + 1) : `${cut.trim()}...`;
}

interface VoiceOptions {
  voice: string;
  language: string;
}

export function gatherResponse(message: string, actionUrl: string, options: VoiceOptions): string {
  const text = escapeXml(sanitizeSpokenText(message));
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    "<Response>",
    `<Gather input="speech" action="${escapeXml(actionUrl)}" method="POST" speechTimeout="auto" timeout="7" language="${escapeXml(options.language)}" actionOnEmptyResult="true">`,
    `<Say voice="${escapeXml(options.voice)}" language="${escapeXml(options.language)}">${text}</Say>`,
    "</Gather>",
    "</Response>",
  ].join("");
}

export function hangupResponse(message: string, options: VoiceOptions): string {
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    "<Response>",
    `<Say voice="${escapeXml(options.voice)}" language="${escapeXml(options.language)}">${escapeXml(sanitizeSpokenText(message))}</Say>`,
    "<Hangup/>",
    "</Response>",
  ].join("");
}

export function transferResponse(
  message: string,
  transferNumber: string,
  callerId: string | null,
  options: VoiceOptions,
): string {
  const callerIdAttribute = callerId ? ` callerId="${escapeXml(callerId)}"` : "";
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    "<Response>",
    `<Say voice="${escapeXml(options.voice)}" language="${escapeXml(options.language)}">${escapeXml(sanitizeSpokenText(message))}</Say>`,
    `<Dial timeout="25"${callerIdAttribute}><Number>${escapeXml(transferNumber)}</Number></Dial>`,
    "</Response>",
  ].join("");
}

export function unavailableResponse(
  message: string,
  options: VoiceOptions = { voice: "Polly.Joanna", language: "en-US" },
): string {
  return hangupResponse(message, options);
}
