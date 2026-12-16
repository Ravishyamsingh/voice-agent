export interface ProvisionedAccount {
  id: string;
  email: string;
  name: string;
  /** Opaque provider-side username, when it differs from the email. */
  providerUsername?: string;
}

export interface CreateAccountInput {
  email: string;
  name: string;
  password: string;
}

export interface AccountProvisioner {
  createUser(input: CreateAccountInput): Promise<ProvisionedAccount>;
  deleteUser(email: string, providerUsername?: string): Promise<void>;
  verifyPassword?(input: { email: string; password: string }): Promise<ProvisionedAccount | null>;
}

export class AccountConflictError extends Error {
  constructor(message = "An account with that email already exists") {
    super(message);
    this.name = "AccountConflictError";
  }
}

export class AccountProvisioningError extends Error {
  constructor(message = "The client account could not be created. Please try again.") {
    super(message);
    this.name = "AccountProvisioningError";
  }
}
