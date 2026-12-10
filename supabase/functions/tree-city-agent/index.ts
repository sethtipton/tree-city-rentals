import { createClient } from "https://esm.sh/@supabase/supabase-js@2.111.0";

const issuer = "https://treecityrentals.com";
const base = Deno.env.get("SUPABASE_URL")!;
const resource = base + "/functions/v1/tree-city-agent";
const db = createClient(base, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const scope = "rentals.read";
const headers = {
  "Cache-Control": "no-store",
  "Access-Control-Allow-Origin": issuer,
  "Access-Control-Allow-Headers":
    "authorization, content-type, apikey, x-client-info, mcp-protocol-version, accept",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Vary": "Origin",
};
const json = (body: unknown, status = 200, extra = {}) =>
  Response.json(body, { status, headers: { ...headers, ...extra } });
const invalid = (error = "invalid_request") => json({ error }, 400);
const unauthorized = () =>
  json({ error: "invalid_token" }, 401, {
    "WWW-Authenticate": 'Bearer resource_metadata="' + resource +
      '/metadata", scope="' + scope + '"',
  });
const b64 = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_")
    .replace(/=+$/, "");
const secret = () => b64(crypto.getRandomValues(new Uint8Array(32)));
const hash = async (s: string) =>
  b64(
    new Uint8Array(
      await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)),
    ),
  );
const later = (seconds: number) =>
  new Date(Date.now() + seconds * 1000).toISOString();

// Public PKCE clients need no stored secret. Bind each registration to its
// exact callback, and limit eligible callbacks to ChatGPT and local Codex.
function allowed(uri: string) {
  return /^https:\/\/chatgpt\.com\/(connector_platform_oauth_redirect|connector\/oauth\/[a-zA-Z0-9_-]+)$/
    .test(uri) ||
    /^http:\/\/(127\.0\.0\.1|localhost):[0-9]{1,5}\/callback$/.test(uri);
}
const clientFor = async (uri: string) => "tree-city-" + await hash(uri);
const validClient = async (id: string, uri: string) =>
  allowed(uri) && (id === await clientFor(uri) ||
    (id === "tree-city-chatgpt" && uri.startsWith("https://chatgpt.com/")));

async function consent(req: Request, auth: string) {
  const p = await req.json();
  if (
    !await validClient(p.client_id, p.redirect_uri) ||
    p.response_type !== "code" ||
    p.code_challenge_method !== "S256" ||
    !/^[A-Za-z0-9_-]{43}$/.test(p.code_challenge ?? "") ||
    (p.scope && p.scope !== scope) || (p.resource && p.resource !== resource)
  ) return invalid();
  const { data, error } = await db.auth.getUser(auth);
  if (error || !data.user?.email_confirmed_at) return unauthorized();
  const code = secret();
  const saved = await db.from("agent_connections").insert({
    user_id: data.user.id,
    client_id: p.client_id,
    redirect_uri: p.redirect_uri,
    challenge: p.code_challenge,
    code_hash: await hash(code),
  });
  if (saved.error) throw saved.error;
  const callback = new URL(p.redirect_uri);
  callback.searchParams.set("code", code);
  callback.searchParams.set("iss", issuer);
  if (p.state) callback.searchParams.set("state", p.state);
  return json({ redirect: callback.href });
}
async function token(req: Request) {
  const p = new URLSearchParams(await req.text());
  if (p.has("resource") && p.get("resource") !== resource) {
    return invalid("invalid_target");
  }
  const access = secret(), refresh = secret();
  const now = new Date().toISOString();
  let query = db.from("agent_connections").update({
    code_hash: null,
    access_hash: await hash(access),
    refresh_hash: await hash(refresh),
    access_until: later(3600),
    expires_at: later(30 * 86400),
  })
    .eq("client_id", p.get("client_id") || "").gt("expires_at", now);
  if (p.get("grant_type") === "authorization_code") {
    const verifier = p.get("code_verifier") || "";
    if (!/^[A-Za-z0-9._~-]{43,128}$/.test(verifier)) {
      return invalid("invalid_grant");
    }
    query = query.eq("challenge", await hash(verifier)).eq(
      "redirect_uri",
      p.get("redirect_uri") || "",
    )
      .eq("code_hash", await hash(p.get("code") || ""));
  } else if (p.get("grant_type") === "refresh_token") {
    query = query.eq("refresh_hash", await hash(p.get("refresh_token") || ""));
  } else return invalid("unsupported_grant_type");
  const { data, error } = await query.select("id").maybeSingle();
  if (error) throw error;
  if (!data) return invalid("invalid_grant");
  return json({
    access_token: access,
    token_type: "Bearer",
    expires_in: 3600,
    refresh_token: refresh,
    scope,
  });
}
const paging = {
  offset: {
    type: "integer",
    minimum: 0,
    description: "Use next_offset from the previous page.",
  },
};
const filters = {
  ...paging,
  property_id: { type: "string", format: "uuid" },
  status: {
    type: "string",
    enum: ["approved", "done", "pending-review"],
    default: "approved",
  },
};
const tools = [
  ["list_properties", "List the homes and units included on your Tree City homepage.", paging],
  [
    "list_tasks",
    "List current tasks and milestones in saved order. Defaults to approved work.",
    filters,
  ],
  [
    "list_materials",
    "List shopping and collection items, with property and unit.",
    {
      ...filters,
      material_type: { type: "string", enum: ["shopping", "collect"] },
    },
  ],
].map(([name, description, properties]) => ({
  name,
  description,
  inputSchema: { type: "object", properties, additionalProperties: false },
  annotations: { readOnlyHint: true, openWorldHint: false },
}));

async function mcp(req: Request, auth: string) {
  if (!/^[A-Za-z0-9_-]{43}$/.test(auth)) return unauthorized();
  const args = {
    token_hash: await hash(auth),
    tool: "authenticate",
    requested_status: "approved",
    material: null,
    property_filter: null,
    page_offset: 0,
  };
  const authenticated = await db.rpc("read_tree_city_agent", args);
  if (authenticated.error) throw authenticated.error;
  if (!authenticated.data) return unauthorized();
  if (req.method !== "POST") return json({}, 405, { Allow: "POST" });
  const { jsonrpc, id, method, params } = await req.json();
  const fail = (code: number, message: string) =>
    json({ jsonrpc: "2.0", id: id ?? null, error: { code, message } });
  const ok = (result: unknown) => json({ jsonrpc: "2.0", id, result });
  if (jsonrpc !== "2.0" || typeof method !== "string") {
    return fail(-32600, "Invalid request");
  }
  if (id === undefined) return new Response(null, { status: 202, headers });
  if (method === "initialize") {
    const supported = ["2025-11-25", "2025-06-18", "2025-03-26"];
    return ok({
      protocolVersion: supported.includes(params?.protocolVersion)
        ? params.protocolVersion
        : supported[0],
      capabilities: { tools: {} },
      serverInfo: { name: "tree-city-rentals", version: "1.0.0" },
    });
  }
  if (method === "ping") return ok({});
  if (method === "tools/list") return ok({ tools });
  if (method !== "tools/call") return fail(-32601, "Method not found");
  const tool = tools.find((t) => t.name === params?.name);
  const a = params?.arguments ?? {};
  if (
    !tool || typeof a !== "object" || Array.isArray(a) ||
    Object.keys(a).some((k) =>
      !Object.hasOwn(tool.inputSchema.properties, k)
    ) ||
    (a.status !== undefined &&
      !["approved", "pending-review", "done"].includes(a.status)) ||
    (a.material_type !== undefined &&
      !["shopping", "collect"].includes(a.material_type)) ||
    (a.property_id !== undefined &&
      !/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(a.property_id)) ||
    (a.offset !== undefined &&
      (!Number.isSafeInteger(a.offset) || a.offset < 0 ||
        a.offset > 2147483500))
  ) return fail(-32602, "Invalid tool or arguments");
  const result = await db.rpc("read_tree_city_agent", {
    ...args,
    tool: tool.name,
    requested_status: a.status ?? "approved",
    property_filter: a.property_id ?? null,
    material: a.material_type ?? null,
    page_offset: a.offset ?? 0,
  });
  if (result.error) throw result.error;
  if (!result.data) return unauthorized();
  return ok({ content: [{ type: "text", text: JSON.stringify(result.data) }] });
}
Deno.serve(async (req) => {
  try {
    const path = new URL(req.url).pathname.split("/").filter(Boolean).pop();
    if (req.method === "OPTIONS") {
      return new Response(null, { status: 204, headers });
    }
    const origin = req.headers.get("Origin");
    if (origin && ![issuer, "https://chatgpt.com"].includes(origin)) {
      return json({}, 403);
    }
    const auth =
      req.headers.get("Authorization")?.match(/^Bearer (.+)$/i)?.[1] || "";
    if (path === "metadata" && req.method === "GET") {
      return json({
        resource,
        authorization_servers: [issuer],
        scopes_supported: [scope],
      });
    }
    if (path === "register" && req.method === "POST") {
      const p = await req.json();
      if (
        p.redirect_uris?.length !== 1 || !allowed(p.redirect_uris[0]) ||
        (p.token_endpoint_auth_method &&
          p.token_endpoint_auth_method !== "none")
      ) return invalid("invalid_client_metadata");
      return json({
        client_id: await clientFor(p.redirect_uris[0]),
        redirect_uris: p.redirect_uris,
        token_endpoint_auth_method: "none",
        grant_types: ["authorization_code", "refresh_token"],
        response_types: ["code"],
      }, 201);
    }
    if (path === "consent" && req.method === "POST") {
      return await consent(req, auth);
    }
    if (path === "token" && req.method === "POST") return await token(req);
    if (path === "tree-city-agent") return await mcp(req, auth);
    return json({}, 404);
  } catch (error) {
    return error instanceof SyntaxError
      ? invalid()
      : json({ error: "server_error" }, 500);
  }
});
