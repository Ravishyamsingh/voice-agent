import { SignJWT, jwtVerify } from "jose";
import type { TokenClaims, TokenVerifier } from "./types";

const ISSUER = "rapida-frontdesk-dev";
const AUDIENCE = "rapida-frontdesk-local";

function secretKey(secret: string): Uint8Array {
  return new TextEncoder().encode(secret);
}

export function createDevTokenSigner(secret: string) {
  return async (claims: TokenClaims): Promise<string> =>
    new SignJWT({ email: claims.email, name: claims.name })
      .setProtectedHeader({ alg: "HS256" })
      .setSubject(claims.sub)
      .setIssuer(ISSUER)
      .setAudience(AUDIENCE)
      .setIssuedAt()
      .setExpirationTime("7d")
      .sign(secretKey(secret));
}

export function createDevVerifier(secret: string): TokenVerifier {
  return async (token: string): Promise<TokenClaims> => {
    const { payload } = await jwtVerify(token, secretKey(secret), {
      issuer: ISSUER,
      audience: AUDIENCE,
    });

    if (typeof payload.sub !== "string" || typeof payload.email !== "string") {
      throw new Error("Dev token is missing claims");
    }

    return {
      sub: payload.sub,
      email: payload.email.toLowerCase(),
      name: typeof payload.name === "string" ? payload.name : null,
    };
  };
}
