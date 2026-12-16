import type { Tenant, UserProfile } from "@rapida/shared";
import type { TokenClaims } from "./auth/types";

export interface AuthContext {
  claims: TokenClaims;
  profile: UserProfile | null;
  tenant: Tenant | null;
}

export interface AppEnv {
  Variables: {
    requestId: string;
    claims: TokenClaims;
    auth: AuthContext;
  };
}
