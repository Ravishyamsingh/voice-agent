import { Hono, type Context } from "hono";
import type { AppEnv } from "../context";
import type { VoiceService } from "../voice/service";
import { validateTwilioSignature } from "../voice/signature";
import { unavailableResponse } from "../voice/twiml";
import { resolvePublicApiUrl } from "../public-url";
import type { RouteDependencies } from "./context";

export interface WebhookDependencies extends RouteDependencies {
  voice: VoiceService;
}

async function formParams(c: Context<AppEnv>): Promise<Record<string, string>> {
  const body = await c.req.parseBody();
  const params: Record<string, string> = {};
  for (const [key, value] of Object.entries(body)) {
    if (typeof value === "string") params[key] = value;
  }
  return params;
}

function twiml(c: Context<AppEnv>, xml: string) {
  c.header("content-type", "text/xml; charset=utf-8");
  c.header("cache-control", "no-store");
  return c.body(xml, 200);
}

function checkSignature(
  deps: WebhookDependencies,
  c: Context<AppEnv>,
  params: Record<string, string>,
) {
  if (deps.config.twilioSkipSignatureValidation && deps.config.nodeEnv !== "production") {
    return null;
  }
  if (!deps.config.twilioAuthToken) {
    return c.text("Twilio is not configured", 503);
  }
  const valid = validateTwilioSignature({
    authToken: deps.config.twilioAuthToken,
    signature: c.req.header("x-twilio-signature"),
    url: c.req.url,
    params,
  });
  if (!valid) {
    deps.logger.warn("twilio.signature.invalid", { path: new URL(c.req.url).pathname });
    return c.text("Invalid signature", 403);
  }
  return null;
}

export function webhookRoutes(deps: WebhookDependencies): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  app.post("/twilio/voice", async (c) => {
    let params: Record<string, string>;
    try {
      params = await formParams(c);
    } catch {
      return c.text("Expected form data", 400);
    }
    const rejected = checkSignature(deps, c, params);
    if (rejected) return rejected;

    const callSid = params.CallSid;
    const from = params.From;
    const to = params.To;
    if (!callSid || !from || !to) {
      return c.text("Missing call fields", 400);
    }

    try {
      const xml = await deps.voice.handleIncoming({
        callSid,
        from,
        to,
        publicApiUrl: resolvePublicApiUrl(c.req.url, deps.config.publicApiUrl),
      });
      return twiml(c, xml);
    } catch (error) {
      deps.logger.error("twilio.voice.failed", { callSid, error });
      return twiml(
        c,
        unavailableResponse(
          "I'm sorry, this line is having trouble right now. Please try again in a few minutes.",
        ),
      );
    }
  });

  app.post("/twilio/turn", async (c) => {
    let params: Record<string, string>;
    try {
      params = await formParams(c);
    } catch {
      return c.text("Expected form data", 400);
    }
    const rejected = checkSignature(deps, c, params);
    if (rejected) return rejected;

    const callSid = params.CallSid;
    if (!callSid) return c.text("Missing CallSid", 400);

    try {
      const xml = await deps.voice.handleTurn({
        callSid,
        speech: params.SpeechResult ?? "",
        publicApiUrl: resolvePublicApiUrl(c.req.url, deps.config.publicApiUrl),
      });
      return twiml(c, xml);
    } catch (error) {
      deps.logger.error("twilio.turn.failed", { callSid, error });
      return twiml(
        c,
        unavailableResponse(
          "I'm sorry, something went wrong. Please call back and we'll help you.",
        ),
      );
    }
  });

  app.post("/twilio/status", async (c) => {
    let params: Record<string, string>;
    try {
      params = await formParams(c);
    } catch {
      return c.text("Expected form data", 400);
    }
    const rejected = checkSignature(deps, c, params);
    if (rejected) return rejected;

    const callSid = params.CallSid;
    if (!callSid || !params.CallStatus) return c.text("Missing call fields", 400);

    try {
      await deps.voice.handleStatus({
        callSid,
        status: params.CallStatus,
        durationSeconds: Number(params.CallDuration ?? "0"),
      });
    } catch (error) {
      deps.logger.error("twilio.status.failed", { callSid, error });
    }
    return c.body(null, 204);
  });

  return app;
}
