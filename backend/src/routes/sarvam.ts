import { Hono, type Context } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import type { AppConfig } from "../config";
import { resolvePublicApiUrl } from "../public-url";
import type { AppEnv } from "../context";
import { forbidden } from "../errors";
import type { RouteDependencies } from "./context";
import {
  canonicalToolName,
  mergeSarvamLayers,
  parseSarvamRequestBody,
  SARVAM_TOOL_HEADER,
  SARVAM_TOOL_MANIFEST,
  SARVAM_WEBHOOK_TOLERANCE_SECONDS,
  SarvamService,
  secretsMatch,
  verifySarvamSignature,
} from "../voice/sarvam";

function queryRecord(c: Context<AppEnv>): Record<string, string> {
  const result: Record<string, string> = {};
  new URL(c.req.url).searchParams.forEach((value, key) => {
    if (result[key] === undefined) result[key] = value;
  });
  return result;
}

function firstString(...values: unknown[]): string | null {
  for (const value of values) {
    if (typeof value === "string" && value.trim()) return value.trim();
    if (typeof value === "number" && Number.isFinite(value)) return String(value);
  }
  return null;
}

function toolSecretCandidates(config: AppConfig, tenantId: string | null): string[] {
  const candidates: string[] = [];
  if (tenantId) {
    const tenantSecret = config.sarvamToolSecrets[tenantId];
    if (tenantSecret) candidates.push(tenantSecret);
  }
  if (config.sarvamToolSecret) candidates.push(config.sarvamToolSecret);
  return candidates;
}

function providedToolSecret(headers: Headers): string | null {
  const direct = headers.get(SARVAM_TOOL_HEADER)?.trim();
  if (direct) return direct;
  const apiKey = headers.get("x-api-key")?.trim();
  if (apiKey) return apiKey;
  const authorization = headers.get("authorization")?.trim();
  if (authorization && /^bearer\s+/i.test(authorization)) {
    const token = authorization.replace(/^bearer\s+/i, "").trim();
    if (token) return token;
  }
  return null;
}

type ToolAuthorization = "ok" | "unauthorized" | "unconfigured";

function authorizeToolRequest(
  config: AppConfig,
  tenantId: string | null,
  headers: Headers,
): ToolAuthorization {
  const candidates = toolSecretCandidates(config, tenantId);
  const provided = providedToolSecret(headers);
  if (!provided) return candidates.length === 0 ? "unconfigured" : "unauthorized";
  if (candidates.some((secret) => secretsMatch(secret, provided))) return "ok";
  return "unauthorized";
}

function authorizationFailure(c: Context<AppEnv>, result: ToolAuthorization) {
  if (result === "unconfigured") {
    return c.json(
      {
        success: false,
        content: "Sarvam integration is not configured on the server.",
      },
      503,
    );
  }
  return c.json(
    {
      success: false,
      content: "Invalid Sarvam tool credentials.",
    },
    401,
  );
}

export function sarvamWebhookRoutes(deps: RouteDependencies): Hono<AppEnv> {
  const app = new Hono<AppEnv>();
  const service = new SarvamService({
    store: deps.store,
    logger: deps.logger,
    now: deps.now,
  });

  async function handleToolCall(c: Context<AppEnv>, tenantId: string, toolName: string) {
    const rawBody = await c.req.text();
    const layers = parseSarvamRequestBody(
      rawBody,
      c.req.header("content-type") ?? "",
      queryRecord(c),
    );
    const result = await service.executeTool({
      tenantId,
      toolName: canonicalToolName(toolName),
      layers,
    });
    return c.json(result.body, result.status as ContentfulStatusCode);
  }

  // Generic tool URL. Tenant can be supplied with ?tenantId=... or X-Tenant-Id.
  app.post("/tools/:toolName", async (c) => {
    const rawBody = await c.req.text();
    const query = queryRecord(c);
    const layers = parseSarvamRequestBody(rawBody, c.req.header("content-type") ?? "", query);
    const merged = mergeSarvamLayers(layers);
    const tenantId = firstString(
      c.req.header("x-tenant-id"),
      merged.tenantId,
      merged.workspaceId,
      merged.tenant,
      query.tenantId,
      query.tenant_id,
      query.tenant,
    );
    if (!tenantId) {
      return c.json(
        {
          success: false,
          content:
            "Missing workspace identifier. Configure the tool URL with ?tenantId=<workspace id>.",
        },
        400,
      );
    }

    const authorization = authorizeToolRequest(deps.config, tenantId, c.req.raw.headers);
    if (authorization !== "ok") return authorizationFailure(c, authorization);

    const result = await service.executeTool({
      tenantId,
      toolName: canonicalToolName(c.req.param("toolName")),
      layers,
    });
    return c.json(result.body, result.status as ContentfulStatusCode);
  });

  // Per-tenant tool URL: /webhooks/sarvam/:tenantId/tools/:toolName
  app.post("/:tenantId/tools/:toolName", async (c) => {
    const tenantId = c.req.param("tenantId");
    const authorization = authorizeToolRequest(deps.config, tenantId, c.req.raw.headers);
    if (authorization !== "ok") return authorizationFailure(c, authorization);

    return handleToolCall(c, tenantId, c.req.param("toolName"));
  });

  const handlePostCall = async (c: Context<AppEnv>) => {
    const tenantId = c.req.param("tenantId") ?? "";
    const rawBody = await c.req.text();
    const skipValidation =
      deps.config.sarvamSkipSignatureValidation && deps.config.nodeEnv !== "production";
    const secret = deps.config.sarvamWebhookSecrets[tenantId] ?? deps.config.sarvamWebhookSecret;

    if (!skipValidation) {
      if (!secret) {
        return c.json({ ok: false, error: "Sarvam webhook is not configured" }, 503);
      }
      const verification = verifySarvamSignature({
        secret,
        signature: c.req.header("sarvam-signature"),
        timestamp: c.req.header("sarvam-timestamp"),
        rawBody,
        nowMs: deps.now().getTime(),
        toleranceSeconds: SARVAM_WEBHOOK_TOLERANCE_SECONDS,
      });
      if (!verification.valid) {
        deps.logger.warn("sarvam.webhook.invalid_signature", {
          tenantId,
          reason: verification.reason,
        });
        return c.json({ ok: false, error: "Invalid signature" }, 403);
      }
    }

    let payload: unknown;
    try {
      payload = JSON.parse(rawBody) as unknown;
    } catch {
      return c.json({ ok: false, error: "Invalid JSON body" }, 400);
    }

    const result = await service.finalizeCall(tenantId, payload);
    return c.json(result.body, result.status as ContentfulStatusCode);
  };

  // Post-call webhook URL: /webhooks/sarvam/:tenantId/call-completed (alias: /webhook)
  app.post("/:tenantId/call-completed", handlePostCall);
  app.post("/:tenantId/webhook", handlePostCall);

  return app;
}

export function sarvamApiRoutes(deps: RouteDependencies): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  app.use(
    "*",
    deps.auth.verifyToken,
    deps.auth.loadProfile,
    deps.auth.requireProfile,
    deps.auth.requirePermission("agent:read"),
  );

  app.get("/manifest", async (c) => {
    const tenant = c.get("auth").tenant;
    if (!tenant) throw forbidden("This account does not have a workspace");

    const base = resolvePublicApiUrl(c.req.url, deps.config.publicApiUrl);
    const agents = await deps.store.listAgents(tenant.id);
    const toolSecretConfigured = Boolean(
      deps.config.sarvamToolSecret || deps.config.sarvamToolSecrets[tenant.id],
    );
    const webhookSecretConfigured = Boolean(
      deps.config.sarvamWebhookSecret || deps.config.sarvamWebhookSecrets[tenant.id],
    );

    return c.json({
      provider: "sarvam",
      tenantId: tenant.id,
      businessName: tenant.name,
      agents: agents.map((agent) => ({
        id: agent.id,
        name: agent.name,
        enabled: agent.enabled,
      })),
      configured: {
        toolSecret: toolSecretConfigured,
        webhookSigningSecret: webhookSecretConfigured,
        skipWebhookSignatureValidation:
          deps.config.sarvamSkipSignatureValidation && deps.config.nodeEnv !== "production",
      },
      endpoints: {
        toolUrlTemplate: `${base}/webhooks/sarvam/${tenant.id}/tools/{toolName}`,
        toolUrlGenericTemplate: `${base}/webhooks/sarvam/tools/{toolName}?tenantId=${tenant.id}`,
        postCallWebhookUrl: `${base}/webhooks/sarvam/${tenant.id}/call-completed`,
        postCallWebhookAliasUrl: `${base}/webhooks/sarvam/${tenant.id}/webhook`,
        manifest: `${base}/api/sarvam/manifest`,
      },
      authentication: {
        tool: {
          header: "X-Sarvam-Tool-Secret",
          alsoAccepted: [
            "Authorization: Bearer <tool secret>",
            "X-API-Key: <tool secret>",
          ],
          serverEnv: ["SARVAM_TOOL_SECRET", "SARVAM_TOOL_SECRETS"],
        },
        webhook: {
          headers: ["Sarvam-Signature", "Sarvam-Timestamp"],
          algorithm: "HMAC-SHA256",
          signedPayload: "<Sarvam-Timestamp>.<raw request body>",
          signaturePrefix: "sha256=",
          toleranceSeconds: SARVAM_WEBHOOK_TOLERANCE_SECONDS,
          serverEnv: ["SARVAM_WEBHOOK_SECRET", "SARVAM_WEBHOOK_SECRETS"],
        },
      },
      requestFormat: {
        headers: {
          "Content-Type": "application/json",
          "X-Sarvam-Tool-Secret": "<tool secret>",
        },
        body: {
          interaction_id: "<Sarvam Interaction ID>",
          user_phone_number: "<caller phone, optional>",
          agent_phone_number: "<agent phone, optional>",
          arguments: "<object containing the tool fields below>",
        },
        acceptedAliases: [
          "snake_case and camelCase field names",
          "arguments may be nested under arguments/args/parameters/input or sent as top-level fields",
          "interaction_id aliases: interaction_id, interactionId, call_id, callId, conversation_id",
          "caller phone aliases: user_phone_number, user_identifier, caller_phone, caller_phone_number, from_number, from",
          "request bodies may be JSON or application/x-www-form-urlencoded",
        ],
        responseTemplateSuggestion: "{{content}}",
      },
      tools: SARVAM_TOOL_MANIFEST,
      postCallWebhookExample: {
        interaction_id: "sarvam-interaction-id",
        user_phone_number: "+919876543210",
        agent_phone_number: "+911234567890",
        duration: 62,
        start_datetime: "2026-06-01T10:00:00.000Z",
        end_datetime: "2026-06-01T10:01:02.000Z",
        interaction_transcript: [
          { role: "agent", en_text: "Hello, how can I help?" },
          { role: "user", en_text: "I need an appointment tomorrow." },
        ],
        final_agent_variables: {},
        metadata: {},
      },
    });
  });

  return app;
}
