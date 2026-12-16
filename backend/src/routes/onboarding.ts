import { Hono } from "hono";
import { z } from "zod";
import type { MeResponse, UserProfile } from "@rapida/shared";
import {
  KNOWLEDGE_MAX_CHARACTERS,
  KNOWLEDGE_MAX_CHARACTERS_MESSAGE,
  onboardingSchema,
} from "@rapida/shared";
import type { AppEnv } from "../context";
import { StoreConflictError } from "../data/store";
import { badRequest, conflict, forbidden } from "../errors";
import { readJson } from "../http";
import {
  KnowledgeDocumentError,
  analyzeKnowledgeDocument,
  extractDocumentText,
} from "../services/knowledge";
import { provisionTenant } from "../services/provisioning";
import { applyWorkspaceSetup } from "../services/workspace-setup";
import type { RouteDependencies } from "./context";

const MAX_BYTES = 2 * 1024 * 1024;
const textAnalyzeSchema = z.object({
  text: z.string().min(20),
  fileName: z.string().trim().min(1).max(200).default("knowledge-base.txt"),
});

export function onboardingRoutes(deps: RouteDependencies): Hono<AppEnv> {
  const app = new Hono<AppEnv>();
  app.use("*", deps.auth.verifyToken, deps.auth.loadProfile);

  app.post("/analyze", async (c) => {
    let fileName = "knowledge-base.txt";
    let bytes: Uint8Array;
    const contentType = c.req.header("content-type") ?? "";

    if (contentType.includes("multipart/form-data")) {
      const form = await c.req.formData();
      const file = form.get("file");
      if (!(file instanceof File)) {
        throw badRequest("Attach a .txt, .md, .csv, or .docx knowledge base document");
      }
      fileName = file.name || fileName;
      if (file.size > MAX_BYTES) {
        throw badRequest("The document must be 2 MB or smaller");
      }
      bytes = new Uint8Array(await file.arrayBuffer());
    } else {
      const input = await readJson(c, textAnalyzeSchema);
      if (input.text.length > KNOWLEDGE_MAX_CHARACTERS) {
        throw badRequest(KNOWLEDGE_MAX_CHARACTERS_MESSAGE);
      }
      fileName = input.fileName;
      bytes = new TextEncoder().encode(input.text);
    }

    try {
      const text = extractDocumentText({ fileName, bytes });
      const analysis = await analyzeKnowledgeDocument({
        text,
        fileName,
        llm: deps.llm,
      });
      return c.json(analysis);
    } catch (error) {
      if (error instanceof KnowledgeDocumentError) {
        throw badRequest(error.message);
      }
      throw error;
    }
  });

  app.post("/", async (c) => {
    const auth = c.get("auth");
    if (auth.profile) {
      throw conflict("This account already belongs to a workspace");
    }
    if (deps.config.platformAdminEmails.includes(auth.claims.email)) {
      throw forbidden("Platform administrators use the admin console");
    }

    const input = await readJson(c, onboardingSchema);
    const now = deps.now();
    const workspace = await provisionTenant(deps.store, {
      name: input.businessName,
      vertical: input.vertical,
      timezone: input.timezone,
      ...(input.serviceMode ? { serviceMode: input.serviceMode } : {}),
      ...(input.currency ? { currency: input.currency } : {}),
      ownerEmail: auth.claims.email,
      now,
    });

    const timestamp = now.toISOString();
    const configured = await applyWorkspaceSetup(
      deps.store,
      workspace,
      {
        ...(input.phone !== undefined ? { phone: input.phone } : {}),
        ...(input.website !== undefined ? { website: input.website } : {}),
        ...(input.address !== undefined ? { address: input.address } : {}),
        ...(input.description !== undefined ? { description: input.description } : {}),
        ...(input.greeting !== undefined ? { greeting: input.greeting } : {}),
        ...(input.afterHoursMessage !== undefined
          ? { afterHoursMessage: input.afterHoursMessage }
          : {}),
        ...(input.persona !== undefined ? { persona: input.persona } : {}),
        ...(input.businessHours !== undefined ? { businessHours: input.businessHours } : {}),
        ...(input.routing ? { routing: input.routing } : {}),
        ...(input.knowledgeBase !== undefined
          ? {
              knowledgeBase: input.knowledgeBase,
              knowledgeDocumentName: input.knowledgeDocumentName ?? "Uploaded knowledge base",
            }
          : {}),
        ...(input.menuItems.length > 0 ? { menuItems: input.menuItems } : {}),
      },
      now,
    );

    const profile: UserProfile = {
      id: auth.claims.sub,
      email: auth.claims.email,
      name: auth.claims.name ?? auth.claims.email.split("@")[0],
      role: "user",
      tenantId: workspace.tenant.id,
      createdAt: timestamp,
      lastSeenAt: timestamp,
    };

    try {
      await deps.store.createUser(profile);
    } catch (error) {
      if (error instanceof StoreConflictError) {
        throw conflict("A profile already exists for this account");
      }
      throw error;
    }

    deps.logger.info("workspace.created", {
      tenantId: workspace.tenant.id,
      userId: profile.id,
      vertical: workspace.tenant.vertical,
    });

    const response: MeResponse = {
      profile,
      tenant: configured.tenant,
      needsOnboarding: false,
      isPlatformAdmin: false,
    };
    return c.json(response, 201);
  });

  return app;
}
