import type { ApiErrorBody } from "@rapida/shared";

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details: unknown;

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export const API_ROOT = (import.meta.env.VITE_API_URL ?? "").replace(/\/$/, "");

interface ApiClientOptions {
  getToken: () => string | null;
  onUnauthorized?: () => void;
}

export interface ApiClient {
  get<T>(path: string, signal?: AbortSignal): Promise<T>;
  post<T>(path: string, body?: unknown): Promise<T>;
  patch<T>(path: string, body: unknown): Promise<T>;
  delete<T = void>(path: string): Promise<T>;
  upload<T>(path: string, file: File): Promise<T>;
}

async function parseError(response: Response): Promise<ApiError> {
  let body: ApiErrorBody | null = null;
  try {
    body = (await response.json()) as ApiErrorBody;
  } catch {
    body = null;
  }

  if (body?.error) {
    return new ApiError(response.status, body.error.code, body.error.message, body.error.details);
  }

  return new ApiError(
    response.status,
    "REQUEST_FAILED",
    response.status === 0
      ? "The API could not be reached"
      : `The request failed with status ${response.status}`,
  );
}

export function createApiClient(options: ApiClientOptions): ApiClient {
  async function send<T>(
    method: string,
    path: string,
    body: BodyInit | undefined,
    signal?: AbortSignal,
  ): Promise<T> {
    const token = options.getToken();
    const headers: Record<string, string> = {
      accept: "application/json",
    };
    if (body !== undefined && typeof body === "string") {
      headers["content-type"] = "application/json";
    }
    if (token) headers.authorization = `Bearer ${token}`;

    let response: Response;
    try {
      response = await fetch(`${API_ROOT}/api${path}`, {
        method,
        headers,
        body,
        signal,
      });
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") throw error;
      throw new ApiError(0, "NETWORK_ERROR", "The API could not be reached");
    }

    if (response.status === 401 && token) {
      options.onUnauthorized?.();
    }

    if (!response.ok) throw await parseError(response);
    if (response.status === 204) return undefined as T;
    return (await response.json()) as T;
  }

  function request<T>(
    method: string,
    path: string,
    body?: unknown,
    signal?: AbortSignal,
  ): Promise<T> {
    return send<T>(method, path, body === undefined ? undefined : JSON.stringify(body), signal);
  }

  return {
    get: (path, signal) => request("GET", path, undefined, signal),
    post: (path, body) => request("POST", path, body),
    patch: (path, body) => request("PATCH", path, body),
    delete: (path) => request("DELETE", path),
    upload: (path, file) => {
      const form = new FormData();
      form.append("file", file);
      return send("POST", path, form);
    },
  };
}
