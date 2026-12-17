import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { Amplify } from "aws-amplify";
import {
  fetchAuthSession,
  signIn,
  signInWithRedirect,
  signOut as cognitoSignOut,
} from "aws-amplify/auth";
import type { MeResponse, Role, Vertical } from "@rapida/shared";
import { ApiError, createApiClient, type ApiClient } from "./api";

const TOKEN_KEY = "rapida.frontdesk.token";
const authMode: "dev" | "cognito" =
  import.meta.env.MODE !== "production" && import.meta.env.VITE_AUTH_MODE !== "cognito"
    ? "dev"
    : "cognito";
const userPoolId = import.meta.env.VITE_COGNITO_USER_POOL_ID ?? "";
const userPoolClientId = import.meta.env.VITE_COGNITO_CLIENT_ID ?? "";
const cognitoDomain = import.meta.env.VITE_COGNITO_DOMAIN ?? "";
const cognitoConfigured =
  authMode === "cognito" && Boolean(userPoolId) && Boolean(userPoolClientId);

if (cognitoConfigured) {
  const redirectUri = window.location.origin;
  Amplify.configure({
    Auth: {
      Cognito: {
        userPoolId,
        userPoolClientId,
        loginWith: {
          email: true,
          ...(cognitoDomain
            ? {
                oauth: {
                  domain: cognitoDomain,
                  scopes: ["openid", "email", "profile"],
                  redirectSignIn: [redirectUri],
                  redirectSignOut: [redirectUri],
                  responseType: "code" as const,
                },
              }
                : {}),
          },
        },
      },
  });
}

interface AuthContextValue {
  token: string | null;
  me: MeResponse | null;
  status: "checking" | "ready";
  sessionError: string | null;
  api: ApiClient;
  authMode: "dev" | "cognito";
  cognitoConfigured: boolean;
  signInDev: (role: Role, vertical: Vertical) => Promise<void>;
  signInWithPassword: (email: string, password: string) => Promise<void>;
  signInWithGoogle: () => Promise<void>;
  signOut: () => Promise<void>;
  refreshMe: () => Promise<MeResponse | null>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [token, setToken] = useState<string | null>(() => {
    try {
      return localStorage.getItem(TOKEN_KEY);
    } catch {
      return null;
    }
  });
  const [me, setMe] = useState<MeResponse | null>(null);
  const [status, setStatus] = useState<"checking" | "ready">("checking");
  const [sessionError, setSessionError] = useState<string | null>(null);

  const clearSession = useCallback(() => {
    try {
      localStorage.removeItem(TOKEN_KEY);
    } catch {
      // Storage can be unavailable in private browsing modes.
    }
    setToken(null);
    setMe(null);
    setSessionError(null);
    setStatus("ready");
  }, []);

  const api = useMemo(
    () =>
      createApiClient({
        getToken: () => token,
        onUnauthorized: clearSession,
      }),
    [token, clearSession],
  );

  const startSession = useCallback((nextToken: string) => {
    try {
      localStorage.setItem(TOKEN_KEY, nextToken);
    } catch {
      // The in-memory token still works for this tab.
    }
    setSessionError(null);
    setStatus("checking");
    setToken(nextToken);
  }, []);

  useEffect(() => {
    let cancelled = false;

    async function restoreOrValidateSession() {
      // Amplify stores its Cognito session separately from the app token. If
      // only the app token was cleared, signIn() throws
      // UserAlreadyAuthenticatedException instead of restoring the session.
      if (!token && cognitoConfigured) {
        try {
          const session = await fetchAuthSession();
          const idToken = session.tokens?.idToken?.toString();
          if (idToken) {
            if (!cancelled) startSession(idToken);
            return;
          }
        } catch {
          // No Cognito session to restore. Continue as an unauthenticated user.
        }
      }

      if (cancelled) return;
      if (!token) {
        setMe(null);
        setSessionError(null);
        setStatus("ready");
        return;
      }

      setStatus("checking");
      setSessionError(null);
      try {
        const response = await api.get<MeResponse>("/auth/me");
        if (cancelled) return;
        setMe(response);
        setSessionError(null);
      } catch (error: unknown) {
        if (cancelled) return;
        if (error instanceof ApiError && error.status === 401) {
          clearSession();
          return;
        }
        setSessionError(
          error instanceof ApiError
            ? error.message
            : "Your account could not be loaded. Check the API connection.",
        );
      } finally {
        if (!cancelled) setStatus("ready");
      }
    }

    void restoreOrValidateSession();

    return () => {
      cancelled = true;
    };
  }, [api, token, clearSession, cognitoConfigured, startSession]);

  const signInDev = useCallback(
    async (role: Role, vertical: Vertical) => {
      const anonymousApi = createApiClient({ getToken: () => null });
      const response = await anonymousApi.post<{ token: string }>("/dev/login", {
        role,
        vertical,
      });
      startSession(response.token);
    },
    [startSession],
  );

  const signInWithPassword = useCallback(
    async (email: string, password: string) => {
      if (authMode === "dev") {
        const anonymousApi = createApiClient({ getToken: () => null });
        const response = await anonymousApi.post<{ token: string }>("/dev/login-password", {
          email,
          password,
        });
        startSession(response.token);
        return;
      }
      if (!cognitoConfigured) {
        throw new Error(
          "Cognito is not configured. Set VITE_COGNITO_USER_POOL_ID and VITE_COGNITO_CLIENT_ID.",
        );
      }
      let result;
      try {
        result = await signIn({ username: email, password });
      } catch (error) {
        if (error instanceof Error && error.name === "UserAlreadyAuthenticatedException") {
          const session = await fetchAuthSession();
          const idToken = session.tokens?.idToken?.toString();
          if (idToken) {
            startSession(idToken);
            return;
          }
        }
        throw error;
      }
      if (!result.isSignedIn) {
        throw new Error(
          `Additional sign-in step required: ${result.nextStep.signInStep}. Finish it in the AWS Cognito console.`,
        );
      }
      const session = await fetchAuthSession();
      const idToken = session.tokens?.idToken?.toString();
      if (!idToken) throw new Error("Cognito did not return an ID token");
      startSession(idToken);
    },
    [startSession],
  );

  const signInWithGoogle = useCallback(async () => {
    if (!cognitoConfigured || !cognitoDomain) {
      throw new Error(
        "Google sign-in is not configured yet. Use email and password or ask the platform admin to configure Google OAuth.",
      );
    }
    await signInWithRedirect({ provider: "Google" });
  }, []);

  const signOut = useCallback(async () => {
    clearSession();
    if (cognitoConfigured) {
      try {
        await cognitoSignOut();
      } catch {
        // Local session is already cleared.
      }
    }
  }, [clearSession]);

  const refreshMe = useCallback(async () => {
    if (!token) {
      setMe(null);
      return null;
    }
    try {
      const response = await api.get<MeResponse>("/auth/me");
      setMe(response);
      setSessionError(null);
      return response;
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        clearSession();
      } else {
        setSessionError(
          error instanceof ApiError
            ? error.message
            : "Your account could not be loaded. Check the API connection.",
        );
      }
      throw error;
    }
  }, [api, token, clearSession]);

  const value = useMemo<AuthContextValue>(
    () => ({
      token,
      me,
      status,
      sessionError,
      api,
      authMode,
      cognitoConfigured,
      signInDev,
      signInWithPassword,
      signInWithGoogle,
      signOut,
      refreshMe,
    }),
    [
      token,
      me,
      status,
      sessionError,
      api,
      signInDev,
      signInWithPassword,
      signInWithGoogle,
      signOut,
      refreshMe,
    ],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (!context) throw new Error("useAuth must be used inside AuthProvider");
  return context;
}
