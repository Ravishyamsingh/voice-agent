import { handle } from "hono/aws-lambda";
import { createApp } from "./app";
import { AccountConflictError } from "./auth/accounts";
import { createCognitoAccountProvisioner } from "./auth/cognito-accounts";
import { createCognitoVerifier } from "./auth/cognito";
import { loadConfig } from "./config";
import { createDynamoStore } from "./data/dynamo";

const config = loadConfig();
const store = createDynamoStore(config);
const app = createApp({
  config,
  store,
  verifyToken: createCognitoVerifier(config),
});

const appHandler = handle(app);
let superAdminBootstrap: Promise<void> | null = null;

async function ensureSuperAdminAccount(): Promise<void> {
  if (
    config.authMode !== "cognito" ||
    !config.superAdminEmail ||
    !config.superAdminPassword
  ) {
    return;
  }
  const email = config.superAdminEmail;
  try {
    const accounts = createCognitoAccountProvisioner(config);
    await accounts.createUser({
      email,
      name: "Super Admin",
      password: config.superAdminPassword,
    });
    console.info("super_admin.created", { email });
  } catch (error) {
    if (error instanceof AccountConflictError) return;
    console.error("super_admin.bootstrap_failed", { email, error });
  }
}

export const handler = async (...args: Parameters<typeof appHandler>) => {
  if (!superAdminBootstrap) superAdminBootstrap = ensureSuperAdminAccount();
  await superAdminBootstrap;
  return appHandler(...args);
};
