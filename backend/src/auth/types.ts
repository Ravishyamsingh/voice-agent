export interface TokenClaims {
  sub: string;
  email: string;
  name: string | null;
}

export type TokenVerifier = (token: string) => Promise<TokenClaims>;
