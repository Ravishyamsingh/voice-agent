import { Hono } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import { cors } from "hono/cors";
import { secureHeaders } from "hono/secure-headers";
import type { AppConfig } from "./config";
import type { AppEnv } from "./context";
import { createAuthMiddleware } from "./auth/middleware";
import type { AccountProvisioner } from "./auth/accounts";
import { createCognitoAccountProvisioner } from "./auth/cognito-accounts";
import { createDevAccountProvisioner } from "./auth/dev-accounts";
import type { TokenVerifier } from "./auth/types";
import type { Store } from "./data/store";
import { ApiError } from "./errors";
import { createLogger, type Logger } from "./logger";
import type { LlmClient } from "./services/llm";
import { createLlmClient } from "./services/llm";
import { VoiceService } from "./voice/service";
import { webhookRoutes } from "./routes/webhooks";
import { sarvamApiRoutes, sarvamWebhookRoutes } from "./routes/sarvam";
import { authRoutes } from "./routes/auth";
import { onboardingRoutes } from "./routes/onboarding";
import { tenantRoutes } from "./routes/tenants";
import { agentRoutes } from "./routes/agents";
import { phoneNumberRoutes } from "./routes/phone-numbers";
import { callRoutes } from "./routes/calls";
import { appointmentRoutes } from "./routes/appointments";
import { reservationRoutes } from "./routes/reservations";
import { messageRoutes } from "./routes/messages";
import { dashboardRoutes } from "./routes/dashboard";
import { adminRoutes } from "./routes/admin";
import { knowledgeRoutes } from "./routes/knowledge";
import { menuRoutes } from "./routes/menu";
import { orderRoutes } from "./routes/orders";
import { providerRoutes } from "./routes/providers";
import { devRoutes } from "./routes/dev";
import type { RouteDependencies } from "./routes/context";

export interface CreateAppOptions {
  config: AppConfig;
  store: Store;
  verifyToken: TokenVerifier;
  accounts?: AccountProvisioner;
  llm?: LlmClient | null;
  logger?: Logger;
  now?: () => Date;
}

const PROTECTED_RESOURCES = [
  "tenants",
  "agents",
  "phone-numbers",
  "calls",
  "appointments",
  "reservations",
  "messages",
  "menu",
  "orders",
  "providers",
  "knowledge",
  "dashboard",
  "admin",
];

export function createApp(options: CreateAppOptions): Hono<AppEnv> {
  const logger = options.logger ?? createLogger(options.config.logLevel);
  const now = options.now ?? (() => new Date());
  const llm = options.llm === undefined ? createLlmClient(options.config) : options.llm;
  const auth = createAuthMiddleware({
    store: options.store,
    verifyToken: options.verifyToken,
    platformAdminEmails: options.config.platformAdminEmails,
    now,
  });
  const accounts =
    options.accounts ??
    (options.config.authMode === "cognito"
      ? createCognitoAccountProvisioner(options.config)
      : createDevAccountProvisioner({
          superAdminEmail: options.config.superAdminEmail,
          superAdminPassword: options.config.superAdminPassword,
        }));

  const deps: RouteDependencies = {
    config: options.config,
    store: options.store,
    now,
    logger,
    auth,
    accounts,
    llm,
  };

  const voice = new VoiceService({
    store: options.store,
    llm,
    logger,
    now,
    publicApiUrl: options.config.publicApiUrl,
  });

  const app = new Hono<AppEnv>();

  app.use("*", async (c, next) => {
    const requestId = crypto.randomUUID();
    c.set("requestId", requestId);
    c.header("x-request-id", requestId);
    const started = Date.now();
    await next();
    logger.info("http.request", {
      requestId,
      method: c.req.method,
      path: new URL(c.req.url).pathname,
      status: c.res.status,
      durationMs: Date.now() - started,
    });
  });

  app.use("*", secureHeaders());
  app.use(
    "*",
    cors({
      origin: (origin) => {
        if (options.config.allowedOrigins.includes("*")) return origin;
        return options.config.allowedOrigins.includes(origin) ? origin : null;
      },
      allowHeaders: ["authorization", "content-type", "x-request-id"],
      allowMethods: ["GET", "POST", "PATCH", "DELETE", "OPTIONS"],
      exposeHeaders: ["x-request-id"],
      maxAge: 600,
    }),
  );

  app.get("/health", (c) =>
    c.json({
      status: "ok",
      service: "rapida-frontdesk",
      time: now().toISOString(),
    }),
  );

  const api = new Hono<AppEnv>();
  api.route("/auth", authRoutes(deps));
  api.route("/onboarding", onboardingRoutes(deps));
  if (options.config.authMode === "dev" && options.config.nodeEnv !== "production") {
    api.route("/dev", devRoutes(deps));
  }

  for (const resource of PROTECTED_RESOURCES) {
    api.use(`/${resource}`, auth.verifyToken, auth.loadProfile, auth.requireProfile);
    api.use(`/${resource}/*`, auth.verifyToken, auth.loadProfile, auth.requireProfile);
  }

  api.route("/tenants", tenantRoutes(deps));
  api.route("/agents", agentRoutes(deps));
  api.route("/phone-numbers", phoneNumberRoutes(deps));
  api.route("/calls", callRoutes(deps));
  api.route("/appointments", appointmentRoutes(deps));
  api.route("/reservations", reservationRoutes(deps));
  api.route("/messages", messageRoutes(deps));
  api.route("/menu", menuRoutes(deps));
  api.route("/orders", orderRoutes(deps));
  api.route("/providers", providerRoutes(deps));
  api.route("/knowledge", knowledgeRoutes(deps));
  api.route("/dashboard", dashboardRoutes(deps));
  api.route("/admin", adminRoutes(deps));
  api.route("/sarvam", sarvamApiRoutes(deps));

  app.route("/api", api);
  app.route("/webhooks/sarvam", sarvamWebhookRoutes(deps));
  app.route("/webhooks", webhookRoutes({ ...deps, voice }));

  app.notFound((c) =>
    c.json(
      {
        error: {
          code: "NOT_FOUND",
          message: "Route not found",
        },
      },
      404,
    ),
  );

  app.onError((error, c) => {
    const requestId = c.get("requestId");
    if (error instanceof ApiError) {
      return c.json(
        {
          error: {
            code: error.code,
            message: error.message,
            ...(error.details !== undefined ? { details: error.details } : {}),
          },
        },
        error.status as ContentfulStatusCode,
      );
    }

    logger.error("http.unhandled_error", {
      requestId,
      method: c.req.method,
      path: new URL(c.req.url).pathname,
      error,
    });

    return c.json(
      {
        error: {
          code: "INTERNAL_ERROR",
          message: "Something went wrong. Please try again.",
        },
      },
      500,
    );
  });

  return app;
}
