import { NextRequest, NextResponse } from "next/server";

import { forwardCookies } from "@/lib/forward-cookies";
import { TURNSTILE_PATHS, verifyTurnstile } from "@/lib/turnstile";

const apiOrigin = (process.env.API_URL || "").replace(/\/$/, "");
const edgeAuthToken = process.env.EDGE_AUTH_TOKEN || "";

const REQUEST_HEADERS = [
  "accept",
  "content-type",
  "cookie",
  "idempotency-key",
  "if-none-match",
  "origin",
  "referer",
  "x-request-id",
  "access-control-request-method",
  "access-control-request-headers",
] as const;

const RESPONSE_HEADERS = [
  "access-control-allow-credentials",
  "access-control-allow-headers",
  "access-control-allow-methods",
  "access-control-allow-origin",
  "cache-control",
  "clear-site-data",
  "content-type",
  "etag",
  "location",
  "retry-after",
  "vary",
  "x-request-id",
] as const;

async function proxy(request: NextRequest, context: { params: Promise<{ path: string[] }> }) {
  if (!apiOrigin) {
    return NextResponse.json({ detail: "API_URL não configurado no deploy." }, { status: 503 });
  }

  const { path } = await context.params;
  // Dot segments would be collapsed by fetch and could slip past the checks below; "/" or "%" left in a decoded
  // segment is a double-encoded path (health%252Fready) that the API would unquote into a blocked route.
  if (path.some((segment) => segment === "" || segment === "." || segment === ".." || /[/%]/.test(segment))) {
    return NextResponse.json({ detail: "Não encontrado." }, { status: 404 });
  }
  // Bot check on sign-in/sign-up, here at the edge: the API only accepts traffic from this worker.
  // Local dev skips it without TURNSTILE_SECRET_KEY; in production a missing secret refuses sign-in (fail closed).
  const turnstileSecret = process.env.TURNSTILE_SECRET_KEY;
  if (!turnstileSecret && process.env.NODE_ENV === "production" && request.method === "POST" && TURNSTILE_PATHS.has(path.join("/"))) {
    return NextResponse.json({ detail: "Serviço indisponível." }, { status: 503 });
  }
  if (turnstileSecret && request.method === "POST" && TURNSTILE_PATHS.has(path.join("/"))) {
    const appHost = new URL(process.env.APP_URL || request.nextUrl.origin).hostname;
    const human = await verifyTurnstile(
      turnstileSecret,
      request.headers.get("x-turnstile-token"),
      request.headers.get("cf-connecting-ip"),
      fetch,
      [appHost, `www.${appHost}`],
    );
    if (!human) return NextResponse.json({ detail: "Confirma que não és um robô e tenta outra vez." }, { status: 403 });
  }
  const target = `${apiOrigin}/api/v1/${path.join("/")}${request.nextUrl.search}`;
  // Readiness touches the DB (wakes Neon): never reachable from outside; only the API's edge-auth-protected route answers it.
  if (new URL(target).pathname.replace(/\/+$/, "").toLowerCase() === "/api/v1/health/ready") {
    return NextResponse.json({ detail: "Não encontrado." }, { status: 404 });
  }

  const headers = new Headers();
  for (const name of REQUEST_HEADERS) {
    const value = request.headers.get(name);
    if (value) headers.set(name, value);
  }
  if (request.method !== "GET" && request.method !== "HEAD" && request.method !== "OPTIONS" && !headers.has("idempotency-key")) {
    headers.set("idempotency-key", crypto.randomUUID());
  }
  if (edgeAuthToken) headers.set("x-edge-auth", edgeAuthToken);
  // The Worker's own subrequest carries its egress address; the API needs the visitor's for rate limits.
  const clientIp = request.headers.get("cf-connecting-ip");
  if (clientIp) headers.set("x-aquastats-client-ip", clientIp);

  const init: RequestInit = {
    method: request.method,
    headers,
    redirect: "manual",
  };
  if (request.method !== "GET" && request.method !== "HEAD") {
    init.body = await request.arrayBuffer();
  }

  // Uploads read documents with AI (up to ~60 s); everything else answers well under 30 s.
  const slow = path[0] === "meet-files" || path[0] === "hr";
  init.signal = AbortSignal.timeout(slow ? 120_000 : 30_000);

  let upstream: Response;
  try {
    upstream = await fetch(target, init);
  } catch (error) {
    if (error instanceof DOMException && error.name === "TimeoutError") {
      return NextResponse.json({ detail: "A API demorou demasiado. Tenta outra vez." }, { status: 504 });
    }
    return NextResponse.json({ detail: "API indisponível." }, { status: 502 });
  }

  const responseHeaders = new Headers();
  for (const name of RESPONSE_HEADERS) {
    const value = upstream.headers.get(name);
    if (value) responseHeaders.set(name, value);
  }

  const response = new NextResponse(upstream.body, {
    status: upstream.status,
    headers: responseHeaders,
  });
  forwardCookies(upstream, response);
  return response;
}

export const GET = proxy;
export const POST = proxy;
export const PUT = proxy;
export const PATCH = proxy;
export const DELETE = proxy;
export const OPTIONS = proxy;
