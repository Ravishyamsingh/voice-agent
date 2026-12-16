const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1"]);

/**
 * Resolve the externally reachable API base URL for the current request.
 *
 * Production Lambda deployments do not have a static API Gateway URL at
 * CloudFormation deploy time (referencing the API from the function environment
 * creates a circular dependency). When PUBLIC_API_URL is left at its local
 * default, derive the base from the incoming request, including the stage prefix.
 */
export function resolvePublicApiUrl(requestUrl: string, configured: string): string {
  const fallback = configured.replace(/\/+$/, "");
  let configuredUrl: URL;
  try {
    configuredUrl = new URL(fallback);
  } catch {
    return fallback;
  }

  if (!LOCAL_HOSTS.has(configuredUrl.hostname)) return fallback;

  let current: URL;
  try {
    current = new URL(requestUrl);
  } catch {
    return fallback;
  }
  if (LOCAL_HOSTS.has(current.hostname)) return fallback;

  for (const marker of ["/webhooks/", "/api/"]) {
    const index = current.pathname.indexOf(marker);
    if (index >= 0) return `${current.origin}${current.pathname.slice(0, index)}`;
  }
  return current.origin;
}
