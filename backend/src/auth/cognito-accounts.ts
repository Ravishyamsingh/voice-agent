import {
  AdminCreateUserCommand,
  AdminDeleteUserCommand,
  AdminGetUserCommand,
  AdminSetUserPasswordCommand,
  CognitoIdentityProviderClient,
} from "@aws-sdk/client-cognito-identity-provider";
import type { AppConfig } from "../config";
import {
  AccountConflictError,
  AccountProvisioningError,
  type AccountProvisioner,
  type CreateAccountInput,
  type ProvisionedAccount,
} from "./accounts";

function isUsernameExists(error: unknown): boolean {
  const candidate = error as { name?: string; __type?: string } | null;
  return (
    candidate?.name === "UsernameExistsException" ||
    String(candidate?.__type ?? "").includes("UsernameExistsException")
  );
}

export function createCognitoAccountProvisioner(config: AppConfig): AccountProvisioner {
  if (!config.cognitoUserPoolId) {
    throw new Error("COGNITO_USER_POOL_ID is required to provision client accounts");
  }
  const userPoolId = config.cognitoUserPoolId;
  const client = new CognitoIdentityProviderClient({ region: config.cognitoRegion });

  return {
    async createUser(input: CreateAccountInput): Promise<ProvisionedAccount> {
      const email = input.email.trim().toLowerCase();
      let username = email;
      let sub: string | undefined;

      try {
        const created = await client.send(
          new AdminCreateUserCommand({
            UserPoolId: userPoolId,
            Username: email,
            UserAttributes: [
              { Name: "email", Value: email },
              { Name: "email_verified", Value: "true" },
              { Name: "name", Value: input.name.trim() },
            ],
            MessageAction: "SUPPRESS",
          }),
        );
        username = created.User?.Username ?? email;
        sub = created.User?.Attributes?.find((attribute) => attribute.Name === "sub")?.Value;
      } catch (error) {
        if (isUsernameExists(error)) {
          throw new AccountConflictError("An account with this email already exists.");
        }
        throw new AccountProvisioningError();
      }

      if (!sub) {
        try {
          const existing = await client.send(
            new AdminGetUserCommand({
              UserPoolId: userPoolId,
              Username: username,
            }),
          );
          sub = existing.UserAttributes?.find((attribute) => attribute.Name === "sub")?.Value;
        } catch {
          // Fall through to cleanup below.
        }
      }

      if (!sub) {
        await client
          .send(new AdminDeleteUserCommand({ UserPoolId: userPoolId, Username: username }))
          .catch(() => undefined);
        throw new AccountProvisioningError();
      }

      try {
        await client.send(
          new AdminSetUserPasswordCommand({
            UserPoolId: userPoolId,
            Username: username,
            Password: input.password,
            Permanent: true,
          }),
        );
      } catch (error) {
        await client
          .send(new AdminDeleteUserCommand({ UserPoolId: userPoolId, Username: username }))
          .catch(() => undefined);
        if (isUsernameExists(error)) {
          throw new AccountConflictError("An account with this email already exists.");
        }
        throw new AccountProvisioningError();
      }

      return { id: sub, email, name: input.name.trim(), providerUsername: username };
    },

    async deleteUser(email: string, providerUsername?: string): Promise<void> {
      await client
        .send(
          new AdminDeleteUserCommand({
            UserPoolId: userPoolId,
            Username: providerUsername ?? email.trim().toLowerCase(),
          }),
        )
        .catch(() => undefined);
    },
  };
}
