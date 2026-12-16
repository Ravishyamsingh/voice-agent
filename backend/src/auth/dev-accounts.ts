import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { newId } from "../ids";
import {
  AccountConflictError,
  type AccountProvisioner,
  type CreateAccountInput,
  type ProvisionedAccount,
} from "./accounts";

interface StoredDevAccount extends ProvisionedAccount {
  salt: Buffer;
  passwordHash: Buffer;
}

function hashPassword(password: string, salt: Buffer): Buffer {
  return scryptSync(password, salt, 64);
}

/**
 * Local-development identity provider. Production uses Cognito; this keeps
 * super-admin-created client logins and the env-configured super admin working
 * against the in-memory dev server.
 */
export function createDevAccountProvisioner(options?: {
  superAdminEmail?: string | null;
  superAdminPassword?: string | null;
}): AccountProvisioner {
  const accounts = new Map<string, StoredDevAccount>();

  function storeAccount(input: CreateAccountInput, id?: string): ProvisionedAccount {
    const email = input.email.trim().toLowerCase();
    if (accounts.has(email)) {
      throw new AccountConflictError("An account with this email already exists.");
    }
    const salt = randomBytes(16);
    const account: StoredDevAccount = {
      id: id ?? newId("usr"),
      email,
      name: input.name.trim(),
      salt,
      passwordHash: hashPassword(input.password, salt),
    };
    accounts.set(email, account);
    return { id: account.id, email: account.email, name: account.name };
  }

  if (options?.superAdminEmail && options.superAdminPassword) {
    storeAccount(
      {
        email: options.superAdminEmail,
        name: "Super Admin",
        password: options.superAdminPassword,
      },
      "usr_super_admin",
    );
  }

  return {
    async createUser(input: CreateAccountInput): Promise<ProvisionedAccount> {
      return storeAccount(input);
    },

    async deleteUser(email: string): Promise<void> {
      accounts.delete(email.trim().toLowerCase());
    },

    async verifyPassword(input: {
      email: string;
      password: string;
    }): Promise<ProvisionedAccount | null> {
      const account = accounts.get(input.email.trim().toLowerCase());
      if (!account) return null;
      const candidate = hashPassword(input.password, account.salt);
      if (candidate.length !== account.passwordHash.length) return null;
      if (!timingSafeEqual(candidate, account.passwordHash)) return null;
      return { id: account.id, email: account.email, name: account.name };
    },
  };
}
