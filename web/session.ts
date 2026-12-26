import { UserManager, WebStorageStateStore } from "oidc-client-ts";

type Runtime = {
  staging?: boolean;
  apiBaseUrl: string;
  appBaseUrl: string;
  authIssuer: string;
  authDomain: string;
  cognitoClientId: string;
};
declare global {
  interface Window {
    __APP_CONFIG__: Runtime | null;
  }
}
export const config = window.__APP_CONFIG__;
if (config === undefined) throw Error("Missing config.js");
const domain = "https://" + config?.authDomain;
const manager =
  config &&
  new UserManager({
    authority: config.authIssuer,
    client_id: config.cognitoClientId,
    redirect_uri: config.appBaseUrl + "/",
    response_type: "code",
    scope: "openid email profile",
    userStore: new WebStorageStateStore({ store: sessionStorage }),
    loadUserInfo: false,
    metadata: {
      issuer: config.authIssuer,
      authorization_endpoint: domain + "/oauth2/authorize",
      token_endpoint: domain + "/oauth2/token",
      jwks_uri: config.authIssuer + "/.well-known/jwks.json",
    },
  });
export async function signIn() {
  sessionStorage.setItem("return-to", location.pathname + location.search);
  await manager?.signinRedirect();
}
export async function signOut() {
  if (!manager || !config) return;
  await manager.removeUser();
  const params = new URLSearchParams({
    client_id: config.cognitoClientId,
    logout_uri: config.appBaseUrl + "/",
  });
  location.assign(domain + "/logout?" + params);
}
export async function connect() {
  if (!manager) return true;
  const params = new URLSearchParams(location.search);
  if (params.has("code") || params.has("error")) {
    try {
      await manager.signinRedirectCallback();
    } finally {
      history.replaceState(
        null,
        "",
        sessionStorage.getItem("return-to") || location.pathname,
      );
      sessionStorage.removeItem("return-to");
    }
  }
  const user = await manager.getUser();
  if (!user) return false;
  if (user.expired) await manager.signinSilent();
  return true;
}
export async function request(path: string, init: RequestInit = {}) {
  if (
    path !== "/manifest" &&
    !path.startsWith("/stage?") &&
    !/^\/(api|media|proofs)\//.test(path)
  )
    throw Error("Invalid studio URL");
  const headers = new Headers(init.headers);
  if (manager) {
    const user = await manager.getUser();
    if (!user || user.expired) {
      window.dispatchEvent(new Event("signin"));
      throw Error("Sign in to reopen the studio.");
    }
    headers.set("Authorization", "Bearer " + user.access_token);
  }
  const response = await fetch((config?.apiBaseUrl || "") + path, {
    ...init,
    headers,
  });
  if (response.status === 401) window.dispatchEvent(new Event("signin"));
  return response;
}

// Fetches /media/* or /proofs/* cleanly in both local and S3-presigned prod modes.
// Requests ?json=1 so the API returns { url } instead of a cross-origin 307 redirect,
// keeping the real app Origin header on the direct S3 CORS request (never Origin: null).
export async function fetchMedia(path: string, signal?: AbortSignal): Promise<Blob> {
  const sep = path.includes("?") ? "&" : "?";
  const res = await request(path + sep + "json=1", { signal });
  if (!res.ok) throw Error(`Media unavailable (${res.status})`);
  const ct = (res.headers.get("content-type") || "").toLowerCase();
  if (ct.includes("application/json")) {
    const data = await res.json();
    if (!data?.url) throw Error("Missing presigned media URL");
    const direct = await fetch(data.url, {
      mode: "cors",
      credentials: "omit",
      signal,
    });
    if (!direct.ok) throw Error(`Asset fetch failed (${direct.status})`);
    return direct.blob();
  }
  return res.blob();
}

export async function upload(
  path: string,
  init: { body: File; method: string; headers: Record<string, string> },
) {
  if (!config?.staging) return request(path, init);
  const query = new URLSearchParams({
    path,
    mime: init.headers["content-type"],
    bytes: String(init.body.size),
  });
  const start = await request("/api/stage?" + query, { method: "POST" });
  if (!start.ok) return start;
  const { token, url } = await start.json();
  const sent = await fetch(url, {
    ...init,
    credentials: "omit",
    redirect: "error",
  });
  if (!sent.ok) return sent;
  query.set("token", token);
  return request("/api/stage?" + query, { method: "POST" });
}
