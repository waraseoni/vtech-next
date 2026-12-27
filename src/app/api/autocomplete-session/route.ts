import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import { getServerSupabase } from "@/lib/api-auth";
import { rateLimit } from "@/lib/rate-limit";
import { logger } from "@/lib/logger";

const BROWSER_SESSIONS_URL = "https://autocomplete.dev/v1/browser-sessions";
const UPSTREAM_TIMEOUT_MS = 5_000;
const DEV_ORIGIN = "http://localhost:3000";

type BrowserSession = {
  token: string;
  expires_at: number;
  expires_in: number;
};

function normalizeOrigin(value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value.trim());
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    return url.origin;
  } catch {
    return null;
  }
}

function resolveAllowedOrigin(): string | null {
  const configured = normalizeOrigin(process.env.AUTOCOMPLETE_WEBSITE_ORIGIN);
  if (configured) return configured;
  if (process.env.NODE_ENV !== "production") return DEV_ORIGIN;
  return null;
}

function validateSession(value: unknown): BrowserSession | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  const { token, expires_at, expires_in } = record;
  if (typeof token !== "string" || token.length === 0) return null;
  if (typeof expires_at !== "number" || !Number.isFinite(expires_at) || expires_at <= 0)
    return null;
  if (typeof expires_in !== "number" || !Number.isFinite(expires_in) || expires_in <= 0)
    return null;
  return { token, expires_at, expires_in };
}

export async function POST(request: Request) {
  // CSRF: only the configured website origin (or the exact local dev origin) is allowed.
  const requestOrigin = normalizeOrigin(request.headers.get("origin"));
  const allowedOrigin = resolveAllowedOrigin();
  if (!requestOrigin || !allowedOrigin || requestOrigin !== allowedOrigin) {
    return NextResponse.json({ error: "forbidden_origin" }, { status: 403 });
  }

  const supabase = await getServerSupabase();
  let user: Awaited<ReturnType<typeof supabase.auth.getUser>>["data"]["user"];
  try {
    const { data, error } = await supabase.auth.getUser();
    user = error ? null : data.user;
  } catch {
    user = null;
  }
  if (!user || user.is_anonymous) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  // Same eligibility as /api/chat: only staff-side profiles can use the chat.
  let role: string | null = null;
  try {
    const { data: profile } = await supabase
      .from("profiles")
      .select("role")
      .eq("id", user.id)
      .maybeSingle();
    role = typeof profile?.role === "string" ? profile.role : null;
  } catch {
    role = null;
  }
  if (role !== "admin" && role !== "staff" && role !== "developer") {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const apiKey = process.env.AUTOCOMPLETE_API_KEY?.trim();
  if (!apiKey) {
    return NextResponse.json({ error: "not_configured" }, { status: 503 });
  }

  const limit = await rateLimit(`autocomplete-session:${user.id}`, 30, 60_000);
  if (!limit.ok) {
    return NextResponse.json(
      { error: "rate_limited" },
      { status: 429, headers: { "Retry-After": String(limit.retryAfter) } }
    );
  }

  const hashedUserId = createHash("sha256").update(user.id, "utf8").digest("hex");
  const startedAt = Date.now();

  let upstream: Response;
  try {
    upstream = await fetch(BROWSER_SESSIONS_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({ user_id: hashedUserId, origin: allowedOrigin }),
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    });
  } catch {
    logger.warn("[autocomplete-session] browser session request failed");
    return NextResponse.json({ error: "session_unavailable" }, { status: 502 });
  }

  if (!upstream.ok || upstream.redirected) {
    logger.warn(`[autocomplete-session] browser session returned ${upstream.status}`);
    return NextResponse.json({ error: "session_unavailable" }, { status: 502 });
  }

  let body: unknown;
  try {
    body = await upstream.json();
  } catch {
    return NextResponse.json({ error: "session_unavailable" }, { status: 502 });
  }

  const session = validateSession(body);
  if (!session) {
    return NextResponse.json({ error: "session_unavailable" }, { status: 502 });
  }

  const transitSeconds = (Date.now() - startedAt) / 1000;
  const expiresIn = session.expires_in - transitSeconds;
  if (!(expiresIn > 0)) {
    return NextResponse.json({ error: "session_unavailable" }, { status: 502 });
  }

  return NextResponse.json(
    {
      token: session.token,
      expires_at: session.expires_at,
      expires_in: expiresIn,
    },
    { status: 200, headers: { "Cache-Control": "no-store" } }
  );
}
