import type { Context } from "hono";
import type { output, ZodTypeAny } from "zod";
import { ApiError, badRequest } from "./errors";
import type { AppEnv } from "./context";

export async function readJson<T extends ZodTypeAny>(
  c: Context<AppEnv>,
  schema: T,
): Promise<output<T>> {
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    throw badRequest("Request body must be valid JSON");
  }

  const result = schema.safeParse(body);
  if (!result.success) {
    throw new ApiError(400, "VALIDATION_ERROR", "Check the highlighted fields", {
      fields: result.error.flatten().fieldErrors,
    });
  }
  return result.data;
}

export function readQuery<T extends ZodTypeAny>(c: Context<AppEnv>, schema: T): output<T> {
  const query: Record<string, string> = {};
  for (const [key, value] of new URL(c.req.url).searchParams) {
    query[key] = value;
  }

  const result = schema.safeParse(query);
  if (!result.success) {
    throw new ApiError(400, "VALIDATION_ERROR", "Invalid query parameters", {
      fields: result.error.flatten().fieldErrors,
    });
  }
  return result.data;
}

export function encodePath(value: string): string {
  return encodeURIComponent(value);
}
