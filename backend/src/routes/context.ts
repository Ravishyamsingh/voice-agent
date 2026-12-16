import type { AppConfig } from "../config";
import type { AccountProvisioner } from "../auth/accounts";
import type { Store } from "../data/store";
import type { Logger } from "../logger";
import type { createAuthMiddleware } from "../auth/middleware";
import type { LlmClient } from "../services/llm";

export interface RouteDependencies {
  config: AppConfig;
  store: Store;
  now: () => Date;
  logger: Logger;
  auth: ReturnType<typeof createAuthMiddleware>;
  accounts: AccountProvisioner;
  llm: LlmClient | null;
}
