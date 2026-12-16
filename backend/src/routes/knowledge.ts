import { Hono } from "hono";
import { z } from "zod";
import {
  KNOWLEDGE_MAX_CHARACTERS,
  KNOWLEDGE_MAX_CHARACTERS_MESSAGE,
  defaultAgentConfig,
  defaultServiceMode,
  knowledgeApplySchema,
} from "@rapida/shared";
import type { AppEnv } from "../context";
import { badRequest, forbidden } from "../errors";
import { readJson } from "../http";
import {
  KnowledgeDocumentError,
  analyzeKnowledgeDocument,
  extractDocumentText,
} from "../services/knowledge";
import { applyWorkspaceSetup, type WorkspaceSetupInput } from "../services/workspace-setup";
import type { TenantPatch } from "../data/store";
import type { RouteDependencies } from "./context";

const MAX_BYTES = 2 * 1024 * 1024;

const textAnalyzeSchema = z.object({
  text: z.string().min(20),
  fileName: z.string().trim().min(1).max(200).default("knowledge-base.txt"),
});

export function knowledgeRoutes(deps: RouteDependencies): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  app.get("/", deps.auth.requirePermission("tenant:read"), async (c) => {
    const tenant = c.get("auth").tenant;
    if (!tenant) throw forbidden("This account does not have a workspace");
    return c.json({
      documentName: tenant.knowledgeDocumentName,
      characterCount: tenant.knowledgeBaseText?.length ?? 0,
    });
  });

  app.post("/analyze", deps.auth.requirePermission("tenant:manage"), async (c) => {
    const tenant = c.get("auth").tenant;
    if (!tenant) throw forbidden("This account does not have a workspace");

    let fileName = "knowledge-base.txt";
    let bytes: Uint8Array;

    const contentType = c.req.header("content-type") ?? "";
    if (contentType.includes("multipart/form-data")) {
      const form = await c.req.formData();
      const file = form.get("file");
      if (!(file instanceof File)) {
        throw badRequest("Attach a .txt, .md, .csv, or .docx knowledge base document");
      }
      fileName = file.name || fileName || "knowledge-base.txt";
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

    if (bytes.byteLength > MAX_BYTES) {
      throw badRequest("The document must be 2 MB or smaller");
    }

    try {
      const text = extractDocumentText({ fileName, bytes });
      const analysis = await analyzeKnowledgeDocument({
        text,
        fileName,
        llm: deps.llm,
      });
      deps.logger.info("knowledge.analyzed", {
        tenantId: tenant.id,
        documentName: fileName,
        source: analysis.source,
        missingFields: analysis.profile.missingFields,
      });
      return c.json(analysis);
    } catch (error) {
      if (error instanceof KnowledgeDocumentError) {
        throw badRequest(error.message);
      }
      throw error;
    }
  });

  app.post("/apply", deps.auth.requirePermission("tenant:manage"), async (c) => {
    const tenant = c.get("auth").tenant;
    if (!tenant) throw forbidden("This account does not have a workspace");
    const agents = await deps.store.listAgents(tenant.id);
    const agent = agents[0];
    if (!agent) throw badRequest("This workspace has no receptionist configured");

    const input = await readJson(c, knowledgeApplySchema);
    const patch: TenantPatch = {};
    if (input.businessName) patch.name = input.businessName;
    if (input.vertical) patch.vertical = input.vertical;
    if (input.timezone) patch.timezone = input.timezone;
    if (input.currency) patch.currency = input.currency;
    const nextVertical = input.vertical ?? tenant.vertical;
    const verticalChanged = nextVertical !== tenant.vertical;
    if (input.serviceMode) {
      patch.serviceMode = input.serviceMode;
    } else if (verticalChanged) {
      patch.serviceMode = defaultServiceMode(nextVertical);
    }
    if (Object.keys(patch).length > 0) {
      await deps.store.updateTenant(tenant.id, patch);
    }

    const setup: WorkspaceSetupInput = {
      ...(input.phone !== undefined ? { phone: input.phone } : {}),
      ...(input.website !== undefined ? { website: input.website } : {}),
      ...(input.address !== undefined ? { address: input.address } : {}),
      ...(input.description !== undefined ? { description: input.description } : {}),
      ...(input.serviceMode !== undefined ? { serviceMode: input.serviceMode } : {}),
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
            knowledgeDocumentName:
              input.documentName ?? tenant.knowledgeDocumentName ?? "Knowledge base",
          }
        : {}),
      ...(input.menuItems && input.menuItems.length > 0
        ? {
            menuItems: input.menuItems,
            replaceMenu: input.replaceMenu === true,
          }
        : {}),
    };
    if (verticalChanged) {
      const defaults = defaultAgentConfig(nextVertical);
      setup.greeting ??= defaults.greeting;
      setup.persona ??= defaults.persona;
      setup.afterHoursMessage ??= defaults.afterHoursMessage;
    }

    const updated = await applyWorkspaceSetup(
      deps.store,
      { tenant: (await deps.store.getTenant(tenant.id)) ?? tenant, agent },
      setup,
      deps.now(),
    );

    deps.logger.info("knowledge.applied", { tenantId: tenant.id });
    return c.json({ tenant: updated.tenant, agent: updated.agent });
  });

  return app;
}
