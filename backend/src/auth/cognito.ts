import { createRemoteJWKSet, jwtVerify } from "jose";
import type { AppConfig } from "../config";
import type { TokenClaims, TokenVerifier } from "./types";

export function createCognitoVerifier(config: AppConfig): TokenVerifier {
  if (!config.cognitoUserPoolId || !config.cognitoClientId) {
    throw new Error("Cognito configuration is incomplete");
  }

  const issuer = `https://cognito-idp.${config.cognitoRegion}.amazonaws.com/${config.cognitoUserPoolId}`;
  const jwks = createRemoteJWKSet(new URL(`${issuer}/.well-known/jwks.json`));

  return async (token: string): Promise<TokenClaims> => {
    const { payload } = await jwtVerify(token, jwks, {
      issuer,
      audience: config.cognitoClientId!,
    });

    if (payload.token_use !== "id") {
      throw new Error("Expected a Cognito ID token");
    }
    if (typeof payload.sub !== "string" || typeof payload.email !== "string") {
      throw new Error("Token is missing an email or subject");
    }

    return {
      sub: payload.sub,
      email: payload.email.toLowerCase(),
      name: typeof payload.name === "string" ? payload.name : null,
    };
  };
}
