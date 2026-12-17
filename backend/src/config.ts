import { z } from "zod";

const booleanString = z
  .enum(["true", "false"])
  .default("false")
  .transform((value) => value === "true");

const rawConfigSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  AUTH_MODE: z.enum(["cognito", "dev"]).default("cognito"),
  STORE_MODE: z.enum(["dynamo", "memory"]).default("dynamo"),
  PORT: z.coerce.number().int().min(1).max(65535).default(3001),
  LOG_LEVEL: z.enum(["debug", "info", "warn", "error"]).default("info"),
  AWS_REGION: z.string().min(1).default("us-east-1"),
  // Optional region for the Cognito user pool when it differs from AWS_REGION.
  // Defaults to AWS_REGION. The backend Lambda and the Cognito user pool can
  // live in different regions (for example Lambda in ap-south-1 and Cognito in
  // us-east-1). DynamoDB always uses AWS_REGION.
  COGNITO_REGION: z.string().optional(),
  TABLE_NAME: z.string().min(1).default("rapida-frontdesk"),
  COGNITO_USER_POOL_ID: z.string().optional(),
  COGNITO_CLIENT_ID: z.string().optional(),
  DEV_JWT_SECRET: z.string().optional(),
  SUPER_ADMIN_EMAIL: z.string().optional(),
  SUPER_ADMIN_PASSWORD: z.string().optional(),
  PLATFORM_ADMIN_EMAILS: z.string().default(""),
  PUBLIC_API_URL: z.string().default(""),
  ALLOWED_ORIGINS: z.string().default("http://localhost:5173"),
  GEMINI_API_KEY: z.string().optional(),
  GEMINI_MODEL: z.string().min(1).default("gemini-2.5-flash"),
  TWILIO_AUTH_TOKEN: z.string().optional(),
  TWILIO_SKIP_SIGNATURE_VALIDATION: booleanString,
  SARVAM_TOOL_SECRET: z.string().optional(),
  SARVAM_TOOL_SECRETS: z.string().default(""),
  SARVAM_WEBHOOK_SECRET: z.string().optional(),
  SARVAM_WEBHOOK_SECRETS: z.string().default(""),
  SARVAM_SKIP_SIGNATURE_VALIDATION: booleanString,
  SEED_DEMO_DATA: booleanString,
});

export type AuthMode = "cognito" | "dev";
export type StoreMode = "dynamo" | "memory";

export interface AppConfig {
  nodeEnv: "development" | "test" | "production";
  authMode: AuthMode;
  storeMode: StoreMode;
  port: number;
  logLevel: "debug" | "info" | "warn" | "error";
  region: string;
  cognitoRegion: string;
  tableName: string;
  cognitoUserPoolId: string | null;
  cognitoClientId: string | null;
  devJwtSecret: string | null;
  superAdminEmail: string | null;
  superAdminPassword: string | null;
  platformAdminEmails: string[];
  publicApiUrl: string;
  allowedOrigins: string[];
  geminiApiKey: string | null;
  geminiModel: string;
  twilioAuthToken: string | null;
  twilioSkipSignatureValidation: boolean;
  sarvamToolSecret: string | null;
  sarvamToolSecrets: Record<string, string>;
  sarvamWebhookSecret: string | null;
  sarvamWebhookSecrets: Record<string, string>;
  sarvamSkipSignatureValidation: boolean;
  seedDemoData: boolean;
}

function splitList(value: string): string[] {
  return value
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
}

function parseSecretMap(name: string, value: string): Record<string, string> {
  const trimmed = value.trim();
  if (!trimmed) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    throw new Error(`${name} must be a JSON object mapping tenant IDs to secrets`);
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error(`${name} must be a JSON object mapping tenant IDs to secrets`);
  }
  const result: Record<string, string> = {};
  for (const [key, secret] of Object.entries(parsed)) {
    if (typeof secret !== "string" || !secret.trim() || !key.trim()) {
      throw new Error(`${name} entries must be non-empty strings`);
    }
    result[key.trim()] = secret.trim();
  }
  return result;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const parsed = rawConfigSchema.safeParse(env);
  if (!parsed.success) {
    const fields = parsed.error.issues
      .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
      .join("; ");
    throw new Error(`Invalid environment configuration: ${fields}`);
  }

  const raw = parsed.data;
  const configuredPublicApiUrl = raw.PUBLIC_API_URL.trim().replace(/\/+$/, "");
  const publicApiUrl = configuredPublicApiUrl || "http://localhost:3001";

  if (raw.NODE_ENV === "production" && raw.AUTH_MODE === "dev") {
    throw new Error("AUTH_MODE=dev is not allowed when NODE_ENV=production");
  }
  if (raw.NODE_ENV === "production" && raw.STORE_MODE === "memory") {
    throw new Error("STORE_MODE=memory is not allowed when NODE_ENV=production");
  }
  if (raw.NODE_ENV === "production" && raw.TWILIO_SKIP_SIGNATURE_VALIDATION) {
    throw new Error("TWILIO_SKIP_SIGNATURE_VALIDATION is not allowed in production");
  }
  if (raw.NODE_ENV === "production" && raw.SARVAM_SKIP_SIGNATURE_VALIDATION) {
    throw new Error("SARVAM_SKIP_SIGNATURE_VALIDATION is not allowed in production");
  }
  if (raw.AUTH_MODE === "cognito" && (!raw.COGNITO_USER_POOL_ID || !raw.COGNITO_CLIENT_ID)) {
    throw new Error(
      "COGNITO_USER_POOL_ID and COGNITO_CLIENT_ID are required when AUTH_MODE=cognito",
    );
  }
  if (raw.AUTH_MODE === "dev" && (!raw.DEV_JWT_SECRET || raw.DEV_JWT_SECRET.length < 24)) {
    throw new Error("DEV_JWT_SECRET must be at least 24 characters when AUTH_MODE=dev");
  }
  if (configuredPublicApiUrl && !configuredPublicApiUrl.startsWith("http")) {
    throw new Error("PUBLIC_API_URL must be an absolute http(s) URL");
  }

  const allowedOrigins = splitList(raw.ALLOWED_ORIGINS);
  const superAdminEmail = raw.SUPER_ADMIN_EMAIL?.trim().toLowerCase() || null;
  const superAdminPassword = raw.SUPER_ADMIN_PASSWORD?.trim() || null;
  // SUPER_ADMIN_EMAIL is the single platform-level administrator. The older
  // PLATFORM_ADMIN_EMAILS list is only a fallback for existing deployments.
  const platformAdminEmails = superAdminEmail
    ? [superAdminEmail]
    : splitList(raw.PLATFORM_ADMIN_EMAILS).map((email) => email.toLowerCase());

  return {
    nodeEnv: raw.NODE_ENV,
    authMode: raw.AUTH_MODE,
    storeMode: raw.STORE_MODE,
    port: raw.PORT,
    logLevel: raw.LOG_LEVEL,
    region: raw.AWS_REGION,
    cognitoRegion: raw.COGNITO_REGION?.trim() || raw.AWS_REGION,
    tableName: raw.TABLE_NAME,
    cognitoUserPoolId: raw.COGNITO_USER_POOL_ID ?? null,
    cognitoClientId: raw.COGNITO_CLIENT_ID ?? null,
    devJwtSecret: raw.DEV_JWT_SECRET ?? null,
    superAdminEmail,
    superAdminPassword,
    platformAdminEmails,
    publicApiUrl,
    allowedOrigins: allowedOrigins.length > 0 ? allowedOrigins : ["http://localhost:5173"],
    geminiApiKey: raw.GEMINI_API_KEY?.trim() || null,
    geminiModel: raw.GEMINI_MODEL,
    twilioAuthToken: raw.TWILIO_AUTH_TOKEN?.trim() || null,
    twilioSkipSignatureValidation: raw.TWILIO_SKIP_SIGNATURE_VALIDATION,
    sarvamToolSecret: raw.SARVAM_TOOL_SECRET?.trim() || null,
    sarvamToolSecrets: parseSecretMap("SARVAM_TOOL_SECRETS", raw.SARVAM_TOOL_SECRETS),
    sarvamWebhookSecret: raw.SARVAM_WEBHOOK_SECRET?.trim() || null,
    sarvamWebhookSecrets: parseSecretMap("SARVAM_WEBHOOK_SECRETS", raw.SARVAM_WEBHOOK_SECRETS),
    sarvamSkipSignatureValidation: raw.SARVAM_SKIP_SIGNATURE_VALIDATION,
    seedDemoData: raw.SEED_DEMO_DATA,
  };
}
