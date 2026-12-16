const REDACTION = "[sensitive information omitted]";

export function redactSensitiveText(value: string): string {
  let result = value;

  // These patterns require the secret to be introduced as a PIN, OTP, password,
  // card number, or bank-account number so ordinary phone/order references stay
  // usable by the receptionist.
  result = result.replace(
    /\b(?:upi\s+)?(?:pin|otp|cvv|cvc)\b\s*(?:(?:is|:|=)\s*)?\d[\d\s-]{2,}/gi,
    REDACTION,
  );
  result = result.replace(
    /\b(?:password|passcode)\b\s*(?:(?:is|:|=)\s*)[^\s,.;!?]{3,}/gi,
    REDACTION,
  );
  result = result.replace(
    /\b(?:full\s+)?(?:credit|debit)\s+card(?:\s+number)?\b\s*(?:(?:is|:|=)\s*)?\d[\d -]{11,}/gi,
    REDACTION,
  );
  result = result.replace(
    /\b(?:bank\s+)?account\s+number\b\s*(?:(?:is|:|=)\s*)?\d[\d -]{7,}/gi,
    REDACTION,
  );
  result = result.replace(/(?<!\d)(?:\d[ -]?){13,19}(?!\d)/g, REDACTION);

  return result;
}
