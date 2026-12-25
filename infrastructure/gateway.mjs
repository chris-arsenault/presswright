import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  DeleteObjectCommand,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
const Bucket = process.env.PRESS_STAGING_BUCKET;
const s3 = Bucket ? new S3Client({}) : null;
async function stage(req, res, actor) {
  const u = new URL(req.url, "https://gateway.local"),
    path = u.searchParams.get("path"),
    type = u.searchParams.get("mime"),
    bytes = Number(u.searchParams.get("bytes"));
  if (
    !s3 ||
    req.method !== "POST" ||
    !/^\/media\/[a-f0-9-]+\/(font|art|proxy)\/[A-Za-z0-9._% -]{1,230}$/.test(
      path,
    ) ||
    path.includes("..") ||
    !Number.isInteger(bytes) ||
    bytes <= 0 ||
    bytes > 48000000 ||
    !["font/otf", "font/ttf", "image/jpeg", "image/png", "image/webp"].includes(
      type,
    )
  )
    throw Error();
  const token = u.searchParams.get("token") || crypto.randomUUID();
  if (!/^[a-f0-9-]{36}$/.test(token)) throw Error();
  const Key = "pending/" + encodeURIComponent(actor) + "/" + token;
  res.setHeader("Cache-Control", "no-store");
  if (!u.searchParams.has("token")) {
    const url = await getSignedUrl(
      s3,
      new PutObjectCommand({
        Bucket,
        Key,
        ContentLength: bytes,
        ContentType: type,
      }),
      {
        expiresIn: 300,
        signableHeaders: new Set(["content-type", "content-length"]),
      },
    );
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify({ url, token }));
    return;
  }
  const obj = await s3.send(new GetObjectCommand({ Bucket, Key }));
  if (obj.ContentLength !== bytes || obj.ContentType !== type) {
    obj.Body.destroy();
    throw Error();
  }
  const response = await fetch("http://127.0.0.1:3610" + path, {
    method: "PUT",
    headers: {
      "content-type": type,
      "content-length": String(bytes),
      "x-presswright-actor": actor,
    },
    body: obj.Body,
    duplex: "half",
  });
  res.writeHead(response.status);
  res.end();
  if (response.ok)
    await s3.send(new DeleteObjectCommand({ Bucket, Key })).catch(() => {});
}
// Same-origin browser and MCP gateway for a private Ahara reverse-proxy target.
// The Rust service remains on loopback. Never forward incoming identity headers.
import http from "node:http";
import { createRemoteJWKSet, jwtVerify } from "jose";
const required = (k) => {
  const v = process.env[k];
  if (!v) throw Error("Missing " + k);
  return v;
};
const appBaseUrl = required("APP_BASE_URL");
const config = {
  staging: !!Bucket,
  appBaseUrl,
  apiBaseUrl: appBaseUrl,
  authIssuer: required("AUTH_ISSUER"),
  authDomain: required("AUTH_DOMAIN"),
  cognitoClientId: required("COGNITO_CLIENT_ID"),
};
const issuer = process.env.AGENT_ISSUER;
const metadata = appBaseUrl + "/.well-known/oauth-protected-resource";
const accounts = new Set(
  required("PRESS_ACCOUNTS")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean),
);
const keys = (url) => {
  if (!url.startsWith("https://")) throw Error("HTTPS JWKS required");
  return createRemoteJWKSet(new URL(url));
};
const web = keys(config.authIssuer + "/.well-known/jwks.json");
const agents = issuer && keys(required("AGENT_JWKS"));
async function identify(token, mcp) {
  let claims;
  try {
    const { payload } = await jwtVerify(token, web, {
      issuer: config.authIssuer,
      algorithms: ["RS256"],
      requiredClaims: ["exp", "sub"],
    });
    if (
      payload.client_id !== config.cognitoClientId ||
      payload.token_use !== "access"
    )
      throw Error();
    claims = payload;
  } catch {
    if (!mcp || !agents) throw Error();
    claims = (
      await jwtVerify(token, agents, {
        issuer,
        audience: appBaseUrl + "/mcp",
        requiredClaims: ["exp", "sub"],
      })
    ).payload;
  }
  if (!accounts.has(claims.sub)) throw Error();
  return claims.sub;
}
http
  .createServer(async (req, res) => {
    const path = req.url.split("?")[0];
    if (path === "/config.js") {
      res.writeHead(200, {
        "Content-Type": "text/javascript",
        "Cache-Control": "no-store",
      });
      res.end("window.__APP_CONFIG__=" + JSON.stringify(config) + ";");
      return;
    }
    if (path === "/.well-known/oauth-protected-resource" && issuer) {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          resource: appBaseUrl + "/mcp",
          authorization_servers: [issuer],
        }),
      );
      return;
    }
    const headers = { ...req.headers };
    delete headers["x-presswright-actor"];
    delete headers.authorization;
    delete headers.cookie;
    if (!(
      /^\/(?:assets\/[^/]+|[^/]+\.ttf|index\.html|health)?$/.test(path) &&
      req.method === "GET"
    )) {
      try {
        if (!req.headers.authorization?.startsWith("Bearer ")) throw Error();
        headers["x-presswright-actor"] = await identify(
          req.headers.authorization.slice(7),
          path === "/mcp",
        );
      } catch {
        res.writeHead(401, {
          "WWW-Authenticate": 'Bearer resource_metadata="' + metadata + '"',
          "Content-Type": "application/json",
        });
        res.end('{"error":"Sign in required"}');
        return;
      }
    }
    if (path === "/stage") {
      try {
        await stage(req, res, headers["x-presswright-actor"]);
      } catch {
        res.writeHead(400);
        res.end();
      }
      return;
    }
    const actor = headers["x-presswright-actor"];
    if (Bucket && path === "/manifest" && req.method === "POST") {
      const Key =
        "pending/" + encodeURIComponent(actor) + "/" + crypto.randomUUID();
      const url = await getSignedUrl(
        s3,
        new PutObjectCommand({ Bucket, Key, ContentType: "application/json" }),
        { expiresIn: 120 },
      );
      res.writeHead(200, {
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
      });
      res.end(JSON.stringify({ url, token: Key.split("/").at(-1) }));
      return;
    }
    let body = req;
    if (
      Bucket &&
      req.method === "POST" &&
      path.startsWith("/api/") &&
      headers["x-presswright-manifest"]
    ) {
      const token = headers["x-presswright-manifest"];
      delete headers["x-presswright-manifest"];
      if (!/^[a-f0-9-]{36}$/.test(token)) {
        res.writeHead(400);
        res.end();
        return;
      }
      try {
        const Key = "pending/" + encodeURIComponent(actor) + "/" + token;
        const obj = await s3.send(new GetObjectCommand({ Bucket, Key }));
        if (
          obj.ContentLength > 48000000 ||
          obj.ContentType !== "application/json"
        ) {
          obj.Body.destroy();
          throw Error();
        }
        body = obj.Body;
        headers["content-length"] = String(obj.ContentLength);
        delete headers["transfer-encoding"];
        res.on("finish", () =>
          s3.send(new DeleteObjectCommand({ Bucket, Key })).catch(() => {}),
        );
      } catch {
        res.writeHead(400);
        res.end();
        return;
      }
    }
    const upstream = http.request(
      {
        host: "127.0.0.1",
        port: 3610,
        path: req.url,
        method: req.method,
        headers,
      },
      async (response) => {
        if (
          Bucket &&
          response.statusCode === 200 &&
          (path.startsWith("/api/") || path === "/mcp")
        ) {
          try {
            const chunks = [];
            for await (const data of response) chunks.push(data);
            const bytes = Buffer.concat(chunks);
            res.setHeader("Content-Type", "application/json");
            res.setHeader("Cache-Control", "no-store");
            if (bytes.length < 700 * 1024) {
              res.end(bytes);
              return;
            }
            const Key =
              "pending/" +
              encodeURIComponent(actor) +
              "/" +
              crypto.randomUUID();
            await s3.send(
              new PutObjectCommand({
                Bucket,
                Key,
                ContentType: "application/json",
                Body: bytes,
              }),
            );
            const transfer = await getSignedUrl(
              s3,
              new GetObjectCommand({ Bucket, Key }),
              { expiresIn: 120 },
            );
            if (path === "/mcp") {
              const envelope = JSON.parse(bytes);
              const text = envelope.result?.content?.find(
                (x) => x.type === "text",
              )?.text;
              const summary =
                text && text.length < 512 * 1024
                  ? text
                  : "Large operation result";
              res.end(
                JSON.stringify({
                  id: envelope.id,
                  jsonrpc: "2.0",
                  result: {
                    content: [
                      { type: "text", text: summary },
                      {
                        type: "resource_link",
                        uri: transfer,
                        name: "Result",
                        mimeType: "application/json",
                      },
                    ],
                  },
                }),
              );
            } else res.end(JSON.stringify({ presswrightTransfer: transfer }));
          } catch {
            res.writeHead(502);
            res.end();
          }
          return;
        }
        res.writeHead(response.statusCode, response.headers);
        response.pipe(res);
      },
    );
    upstream.on("error", () => {
      if (!res.headersSent) res.writeHead(502);
      res.end();
    });
    body.pipe(upstream);
  })
  .listen(3611, process.env.BIND_ADDR || "127.0.0.1");
