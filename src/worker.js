var __defProp = Object.defineProperty;
var __name = (target, value) => __defProp(target, "name", { value, configurable: true });

import {
  buildTicketAiContext,
  computeSourceHash,
  generateQueueAiOverview,
  generateTicketAiOverview,
  inferTier,
  sanitizeOverviewForRequester
} from "./ai-overview.js";

// worker.js
var json = /* @__PURE__ */ __name((data, status = 200, extraHeaders = {}) => new Response(JSON.stringify(data), {
  status,
  headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...extraHeaders }
}), "json");
var schema = `
CREATE TABLE IF NOT EXISTS organizations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'active',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS teams (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  level TEXT NOT NULL,
  organization_id INTEGER,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(organization_id) REFERENCES organizations(id)
);
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  role TEXT NOT NULL DEFAULT 'requester',
  team_id INTEGER,
  organization_id INTEGER,
  password_hash TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(team_id) REFERENCES teams(id),
  FOREIGN KEY(organization_id) REFERENCES organizations(id)
);
CREATE TABLE IF NOT EXISTS sessions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS tickets (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ticket_no TEXT NOT NULL UNIQUE,
  type TEXT NOT NULL,
  requester TEXT,
  category TEXT,
  priority TEXT,
  status TEXT NOT NULL DEFAULT 'Open',
  team TEXT,
  technician TEXT,
  sla TEXT,
  description TEXT,
  impact TEXT,
  urgency TEXT,
  resolution TEXT,
  change_type TEXT,
  risk TEXT,
  approver TEXT,
  planned_start TEXT,
  planned_end TEXT,
  root_cause TEXT,
  related_incidents TEXT,
  published_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  organization_id INTEGER,
  subject TEXT,
  comments TEXT,
  assigned_user_id INTEGER,
  assigned_team_id INTEGER,
  first_response_at TEXT,
  sla_response_due TEXT,
  sla_resolution_due TEXT,
  sla_paused_at TEXT,
  sla_breached_at TEXT,
  resolved_at TEXT,
  closed_at TEXT,
  FOREIGN KEY(organization_id) REFERENCES organizations(id),
  FOREIGN KEY(assigned_user_id) REFERENCES users(id),
  FOREIGN KEY(assigned_team_id) REFERENCES teams(id)
);
CREATE TABLE IF NOT EXISTS ticket_comments (
  id INTEGER PRIMARY KEY AUTOINCREMENT, ticket_id INTEGER NOT NULL, user_id INTEGER, body TEXT NOT NULL, visibility TEXT NOT NULL DEFAULT 'public', created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(ticket_id) REFERENCES tickets(id) ON DELETE CASCADE, FOREIGN KEY(user_id) REFERENCES users(id)
);
CREATE TABLE IF NOT EXISTS sla_policies (
  id INTEGER PRIMARY KEY AUTOINCREMENT, organization_id INTEGER NOT NULL, name TEXT NOT NULL, priority TEXT NOT NULL, response_minutes INTEGER NOT NULL, resolution_minutes INTEGER NOT NULL, pause_on_pending INTEGER NOT NULL DEFAULT 1, active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(organization_id) REFERENCES organizations(id)
);
CREATE TABLE IF NOT EXISTS notifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, organization_id INTEGER, ticket_id INTEGER, title TEXT NOT NULL, body TEXT, type TEXT NOT NULL DEFAULT 'ticket', read_at TEXT, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE, FOREIGN KEY(ticket_id) REFERENCES tickets(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS ticket_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ticket_id INTEGER NOT NULL,
  action TEXT NOT NULL,
  details TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(ticket_id) REFERENCES tickets(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS ticket_ai_overviews (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ticket_id INTEGER NOT NULL,
  audience TEXT NOT NULL DEFAULT 'staff',
  source_hash TEXT NOT NULL,
  model TEXT,
  source TEXT,
  overview_json TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(ticket_id, audience),
  FOREIGN KEY(ticket_id) REFERENCES tickets(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS tier_ai_overviews (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  scope_key TEXT NOT NULL UNIQUE,
  source_hash TEXT NOT NULL,
  model TEXT,
  source TEXT,
  overview_json TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
`;
var encoder = new TextEncoder();
var ITERATIONS = 1e5;
async function ensureSchema(db) {
  await db.batch(schema.split(";").map((s) => s.trim()).filter(Boolean).map((s) => db.prepare(s)));
  const addMissing = /* @__PURE__ */ __name(async (table, columns) => {
    const info = await db.prepare(`PRAGMA table_info(${table})`).all();
    const names = new Set((info.results || []).map((c) => c.name));
    const statements = [];
    for (const [name, sql] of columns) if (!names.has(name)) statements.push(db.prepare(sql));
    if (statements.length) await db.batch(statements);
  }, "addMissing");
  await addMissing("tickets", [
    ["requester_user_id", "ALTER TABLE tickets ADD COLUMN requester_user_id INTEGER"],
    ["subject", "ALTER TABLE tickets ADD COLUMN subject TEXT"],
    ["comments", "ALTER TABLE tickets ADD COLUMN comments TEXT"],
    ["organization_id", "ALTER TABLE tickets ADD COLUMN organization_id INTEGER"]
  ]);
  await addMissing("users", [
    ["team_id", "ALTER TABLE users ADD COLUMN team_id INTEGER"],
    ["organization_id", "ALTER TABLE users ADD COLUMN organization_id INTEGER"],
    ["password_hash", "ALTER TABLE users ADD COLUMN password_hash TEXT"],
    ["active", "ALTER TABLE users ADD COLUMN active INTEGER NOT NULL DEFAULT 1"],
    ["phone", "ALTER TABLE users ADD COLUMN phone TEXT"]
  ]);
  await addMissing("teams", [
    ["organization_id", "ALTER TABLE teams ADD COLUMN organization_id INTEGER"]
  ]);
  await addMissing("tickets", [
    ["assigned_user_id", "ALTER TABLE tickets ADD COLUMN assigned_user_id INTEGER"],
    ["assigned_team_id", "ALTER TABLE tickets ADD COLUMN assigned_team_id INTEGER"],
    ["first_response_at", "ALTER TABLE tickets ADD COLUMN first_response_at TEXT"],
    ["sla_response_due", "ALTER TABLE tickets ADD COLUMN sla_response_due TEXT"],
    ["sla_resolution_due", "ALTER TABLE tickets ADD COLUMN sla_resolution_due TEXT"],
    ["sla_paused_at", "ALTER TABLE tickets ADD COLUMN sla_paused_at TEXT"],
    ["sla_breached_at", "ALTER TABLE tickets ADD COLUMN sla_breached_at TEXT"],
    ["resolved_at", "ALTER TABLE tickets ADD COLUMN resolved_at TEXT"],
    ["closed_at", "ALTER TABLE tickets ADD COLUMN closed_at TEXT"]
  ]);
  let org = await db.prepare("SELECT * FROM organizations ORDER BY id LIMIT 1").first();
  if (!org) {
    const r = await db.prepare("INSERT INTO organizations (name,slug,status) VALUES (?,?,?)").bind("JZD Technologies", "jzd", "active").run();
    org = await db.prepare("SELECT * FROM organizations WHERE id=?").bind(r.meta.last_row_id).first();
  }
  await db.prepare("UPDATE users SET organization_id=? WHERE organization_id IS NULL").bind(org.id).run();
  await db.prepare("UPDATE tickets SET organization_id=? WHERE organization_id IS NULL").bind(org.id).run();
  await db.prepare("UPDATE teams SET organization_id=? WHERE organization_id IS NULL").bind(org.id).run();
  const organizations = await db.prepare("SELECT id,slug FROM organizations").all();
  const teamSeeds = [
    ["L1 Service Desk", "L1"],
    ["L2 Application Support", "L2"],
    ["L3 Infrastructure & Engineering", "L3"]
  ];
  const teamStatements = [];
  for (const o of organizations.results || []) {
    for (const [name, level] of teamSeeds) {
      const scopedName = o.slug === "jzd" ? name : `${name} \u2014 ${o.slug.toUpperCase()}`;
      teamStatements.push(db.prepare("INSERT INTO teams (name,level,organization_id) SELECT ?,?,? WHERE NOT EXISTS (SELECT 1 FROM teams WHERE name=? AND organization_id=?)").bind(scopedName, level, o.id, scopedName, o.id));
    }
  }
  if (teamStatements.length) await db.batch(teamStatements);
  for (const o of organizations.results || []) await seedSla(db, o.id);
  await db.prepare("UPDATE users SET role='super_admin' WHERE role='admin'").run();
}
__name(ensureSchema, "ensureSchema");
function bytesToB64(bytes) {
  let s = "";
  for (const b of new Uint8Array(bytes)) s += String.fromCharCode(b);
  return btoa(s);
}
__name(bytesToB64, "bytesToB64");
function b64ToBytes(value) {
  const s = atob(value);
  return Uint8Array.from(s, (c) => c.charCodeAt(0));
}
__name(b64ToBytes, "b64ToBytes");
async function derivePassword(password, salt, iterations = ITERATIONS) {
  const key = await crypto.subtle.importKey("raw", encoder.encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", salt, iterations, hash: "SHA-256" }, key, 256);
  return new Uint8Array(bits);
}
__name(derivePassword, "derivePassword");
async function hashPassword(password) {
  const salt = new Uint8Array(16);
  crypto.getRandomValues(salt);
  const hash = await derivePassword(password, salt);
  return `pbkdf2$${ITERATIONS}$${bytesToB64(salt)}$${bytesToB64(hash)}`;
}
__name(hashPassword, "hashPassword");
async function verifyPassword(password, stored) {
  try {
    const [scheme, iterText, saltB64, hashB64] = String(stored || "").split("$");
    if (scheme !== "pbkdf2") return false;
    const iterations = Number(iterText);
    if (!iterations || !saltB64 || !hashB64) return false;
    const expected = b64ToBytes(hashB64);
    const actual = await derivePassword(password, b64ToBytes(saltB64), iterations);
    if (actual.length !== expected.length) return false;
    let diff = actual.length ^ expected.length;
    const len = Math.max(actual.length, expected.length);
    for (let i = 0; i < len; i++) diff |= (actual[i % actual.length] || 0) ^ (expected[i % expected.length] || 0);
    return diff === 0;
  } catch {
    return false;
  }
}
__name(verifyPassword, "verifyPassword");
async function hashToken(token) {
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(token));
  return bytesToB64(digest);
}
__name(hashToken, "hashToken");
function newToken() {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return bytesToB64(bytes);
}
__name(newToken, "newToken");
function slugify(value) {
  return String(value || "").toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48) || "organization";
}
__name(slugify, "slugify");
function sessionCookie(token, maxAge = null) {
  const age = maxAge === null ? "" : `; Max-Age=${maxAge}`;
  return `jzd_session=${encodeURIComponent(token)}${age}; Path=/; HttpOnly; Secure; SameSite=Lax`;
}
__name(sessionCookie, "sessionCookie");
function ticketNumber(type) {
  const prefix = { request: "REQ", incident: "INC", change: "CHG", problem: "PRB" }[type] || "TKT";
  return `${prefix}-${Date.now().toString().slice(-8)}`;
}
__name(ticketNumber, "ticketNumber");
async function currentUser(request, env) {
  const cookie = request.headers.get("Cookie") || "";
  const match = cookie.match(/(?:^|;\s*)jzd_session=([^;]+)/);
  if (!match) return null;
  const tokenHash = await hashToken(decodeURIComponent(match[1]));
  return await env.DB.prepare(`
    SELECT u.id,u.name,u.email,u.role,u.team_id,u.organization_id,u.active,t.name AS team,o.name AS organization_name,o.slug AS organization_slug
    FROM sessions s
    JOIN users u ON u.id=s.user_id
    LEFT JOIN teams t ON t.id=u.team_id
    LEFT JOIN organizations o ON o.id=u.organization_id
    WHERE s.token_hash=? AND s.expires_at > CURRENT_TIMESTAMP AND u.active=1
  `).bind(tokenHash).first();
}
__name(currentUser, "currentUser");
function isSuperAdmin(user) {
  return user?.role === "super_admin";
}
__name(isSuperAdmin, "isSuperAdmin");
function canManageOrg(user) {
  return isSuperAdmin(user) || user?.role === "org_manager";
}
__name(canManageOrg, "canManageOrg");
function safeUser(user) {
  return user ? { id: user.id, name: user.name, email: user.email, role: user.role, team_id: user.team_id, team: user.team || null, organization_id: user.organization_id, organization_name: user.organization_name || null, organization_slug: user.organization_slug || null } : null;
}
__name(safeUser, "safeUser");
async function requireUser(request, env) {
  return await currentUser(request, env);
}
__name(requireUser, "requireUser");
var STATUS_FLOW = {
  "New": ["Open", "Cancelled"],
  "Open": ["In Progress", "Pending", "Resolved", "Cancelled"],
  "In Progress": ["Pending", "Resolved", "Open"],
  "Pending": ["Open", "In Progress", "Resolved", "Cancelled"],
  "Resolved": ["Closed", "In Progress"],
  "Closed": [],
  "Cancelled": []
};
var ROLE_LEVEL = { L1: 1, L2: 2, L3: 3 };
function canSeeTicket(user, ticket) {
  if (!user || !ticket) return false;
  if (isSuperAdmin(user)) return true;
  if (Number(ticket.organization_id) !== Number(user.organization_id)) return false;
  if (user.role === "org_manager") return true;
  if (user.role === "requester") return Number(ticket.requester_user_id || 0) === Number(user.id) || String(ticket.requester || "").toLowerCase() === String(user.name || "").toLowerCase();
  return Number(ticket.assigned_user_id || 0) === Number(user.id) || Number(ticket.assigned_team_id || 0) === Number(user.team_id || 0);
}
__name(canSeeTicket, "canSeeTicket");
async function notify(env, userIds, organizationId, ticketId, title, body, type = "ticket") {
  const ids = [...new Set((userIds || []).map(Number).filter(Boolean))];
  if (!ids.length) return;
  await env.DB.batch(ids.map((id) => env.DB.prepare("INSERT INTO notifications (user_id,organization_id,ticket_id,title,body,type) VALUES (?,?,?,?,?,?)").bind(id, organizationId || null, ticketId || null, title, body, type)));
}
__name(notify, "notify");
async function getSlaPolicy(db, organizationId, priority) {
  let p = await db.prepare("SELECT * FROM sla_policies WHERE organization_id=? AND priority=? AND active=1 ORDER BY id DESC LIMIT 1").bind(organizationId, priority || "Medium").first();
  if (!p) p = await db.prepare("SELECT * FROM sla_policies WHERE organization_id=? AND priority='Medium' AND active=1 ORDER BY id DESC LIMIT 1").bind(organizationId).first();
  return p;
}
__name(getSlaPolicy, "getSlaPolicy");
async function seedSla(db, organizationId) {
  const count = await db.prepare("SELECT COUNT(*) AS count FROM sla_policies WHERE organization_id=?").bind(organizationId).first();
  if (Number(count?.count || 0)) return;
  const rows = [["Critical", 15, 240], ["High", 30, 480], ["Medium", 120, 1440], ["Low", 240, 2880]];
  await db.batch(rows.map(([priority, response, resolution]) => db.prepare("INSERT INTO sla_policies (organization_id,name,priority,response_minutes,resolution_minutes,pause_on_pending,active) VALUES (?,?,?,?,?,?,1)").bind(organizationId, `${priority} default`, priority, response, resolution, 1)));
}
__name(seedSla, "seedSla");
async function applySla(db, ticketId, organizationId, priority, startIso) {
  const p = await getSlaPolicy(db, organizationId, priority);
  if (!p) return;
  const start = new Date(startIso || (/* @__PURE__ */ new Date()).toISOString());
  const response = new Date(start.getTime() + Number(p.response_minutes) * 6e4).toISOString();
  const resolution = new Date(start.getTime() + Number(p.resolution_minutes) * 6e4).toISOString();
  await db.prepare("UPDATE tickets SET sla_response_due=?,sla_resolution_due=?,sla=? WHERE id=?").bind(response, resolution, `${p.name} \u2022 ${p.response_minutes}m response / ${p.resolution_minutes}m resolution`, ticketId).run();
}
__name(applySla, "applySla");
async function touchBreaches(db) {
  const now = (/* @__PURE__ */ new Date()).toISOString();
  await db.prepare(`UPDATE tickets SET sla_breached_at=COALESCE(sla_breached_at,?) WHERE sla_breached_at IS NULL AND status NOT IN ('Resolved','Closed','Cancelled') AND ((sla_response_due IS NOT NULL AND first_response_at IS NULL AND sla_response_due < ?) OR (sla_resolution_due IS NOT NULL AND sla_resolution_due < ?))`).bind(now, now, now).run();
}
__name(touchBreaches, "touchBreaches");
async function slaSweep(env) {
  await ensureSchemaOnce(env.DB);
  await touchBreaches(env.DB);
  const now = Date.now(), soon = new Date(now + 30 * 6e4).toISOString();
  const r = await env.DB.prepare(`SELECT t.id,t.ticket_no,t.organization_id,t.assigned_user_id,t.assigned_team_id,t.sla_response_due,t.sla_resolution_due FROM tickets t WHERE t.status NOT IN ('Resolved','Closed','Cancelled') AND ((t.sla_response_due IS NOT NULL AND t.first_response_at IS NULL AND t.sla_response_due BETWEEN ? AND ?) OR (t.sla_resolution_due IS NOT NULL AND t.sla_resolution_due BETWEEN ? AND ?))`).bind(new Date(now).toISOString(), soon, new Date(now).toISOString(), soon).all();
  for (const t of r.results || []) {
    const due = t.first_response_at ? t.sla_resolution_due : t.sla_response_due;
    const kind = t.first_response_at ? "resolution" : "response";
    const title = `SLA ${kind} due soon`;
    const body = `${t.ticket_no} is due by ${new Date(due).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })}`;
    const rec = [];
    if (t.assigned_user_id) rec.push(t.assigned_user_id);
    if (t.assigned_team_id) {
      const m = await env.DB.prepare("SELECT id FROM users WHERE team_id=? AND active=1").bind(t.assigned_team_id).all();
      rec.push(...(m.results || []).map((x) => x.id));
    }
    for (const uid of [...new Set(rec.map(Number))]) {
      const exists = await env.DB.prepare("SELECT id FROM notifications WHERE user_id=? AND ticket_id=? AND type='sla_warning' AND title=? AND created_at > datetime('now','-2 hours') LIMIT 1").bind(uid, t.id, title).first();
      if (!exists) await notify(env, [uid], t.organization_id, t.id, title, body, "sla_warning");
    }
  }
}
__name(slaSweep, "slaSweep");
var schemaReadyPromise = null;
async function ensureSchemaOnce(db) {
  if (!schemaReadyPromise) schemaReadyPromise = ensureSchema(db).catch((err) => {
    schemaReadyPromise = null;
    throw err;
  });
  return schemaReadyPromise;
}
__name(ensureSchemaOnce, "ensureSchemaOnce");
async function api(request, env) {
  if (!env.DB) return json({ ok: false, error: "D1 binding DB is missing." }, 500);
  await ensureSchemaOnce(env.DB);
  const url = new URL(request.url);
  const path = url.pathname;
  if (request.method === "GET" && path === "/api/health") {
    const r = await env.DB.prepare("SELECT 1 AS ok").first();
    return json({ ok: true, database: r?.ok === 1, service: "JZD ITSM API" });
  }
  if (request.method === "GET" && path === "/api/auth/status") {
    const user2 = await currentUser(request, env);
    const count = await env.DB.prepare("SELECT COUNT(*) AS count FROM users").first();
    return json({ ok: true, authenticated: !!user2, user: safeUser(user2), setupRequired: Number(count?.count || 0) === 0 });
  }
  if (request.method === "POST" && path === "/api/auth/bootstrap") {
    let body = {};
    try {
      body = await request.json();
    } catch {
    }
    const setupKey = request.headers.get("X-Setup-Key") || String(body.setupKey || "");
    if (!env.JZD_SETUP_KEY || setupKey !== env.JZD_SETUP_KEY) return json({ ok: false, error: "Setup key required or incorrect." }, 403);
    const count = await env.DB.prepare("SELECT COUNT(*) AS count FROM users").first();
    if (Number(count?.count || 0) > 0) return json({ ok: false, error: "Initial setup is already complete." }, 409);
    const name = String(body.name || "").trim(), email = String(body.email || "").trim().toLowerCase(), password = String(body.password || "");
    if (!name || !email || password.length < 10) return json({ ok: false, error: "Name, email and a password of at least 10 characters are required." }, 400);
    const org = await env.DB.prepare("SELECT * FROM organizations WHERE slug='jzd' LIMIT 1").first();
    const passwordHash = await hashPassword(password);
    await env.DB.prepare("INSERT INTO users (name,email,role,organization_id,password_hash,active) VALUES (?,?,?,?,?,1)").bind(name, email, "super_admin", org.id, passwordHash).run();
    return json({ ok: true, message: "Initial platform administrator created. You can now sign in." }, 201);
  }
  if (request.method === "POST" && path === "/api/auth/login") {
    const body = await request.json();
    const email = String(body.email || "").trim().toLowerCase(), password = String(body.password || "");
    const user2 = await env.DB.prepare("SELECT u.*,t.name AS team,o.name AS organization_name,o.slug AS organization_slug FROM users u LEFT JOIN teams t ON t.id=u.team_id LEFT JOIN organizations o ON o.id=u.organization_id WHERE lower(u.email)=lower(?) AND u.active=1").bind(email).first();
    if (!user2 || !user2.password_hash || !await verifyPassword(password, user2.password_hash)) return json({ ok: false, error: "Invalid email or password." }, 401);
    const token = newToken(), tokenHash = await hashToken(token), expires = new Date(Date.now() + 7 * 24 * 60 * 60 * 1e3).toISOString();
    await env.DB.prepare("INSERT INTO sessions (user_id,token_hash,expires_at) VALUES (?,?,?)").bind(user2.id, tokenHash, expires).run();
    return json({ ok: true, user: safeUser(user2) }, 200, { "set-cookie": sessionCookie(token) });
  }
  if (request.method === "POST" && path === "/api/auth/logout") {
    const cookie = request.headers.get("Cookie") || "", match = cookie.match(/(?:^|;\s*)jzd_session=([^;]+)/);
    if (match) {
      const tokenHash = await hashToken(decodeURIComponent(match[1]));
      await env.DB.prepare("DELETE FROM sessions WHERE token_hash=?").bind(tokenHash).run();
    }
    return json({ ok: true }, 200, { "set-cookie": sessionCookie("", 0) });
  }
  const user = await requireUser(request, env);
  if (!user) return json({ ok: false, error: "Authentication required." }, 401);
  if (path === "/api/organizations") {
    if (request.method === "GET") {
      if (isSuperAdmin(user)) {
        const r = await env.DB.prepare("SELECT o.*, COUNT(DISTINCT u.id) AS user_count, COUNT(DISTINCT t.id) AS ticket_count FROM organizations o LEFT JOIN users u ON u.organization_id=o.id LEFT JOIN tickets t ON t.organization_id=o.id GROUP BY o.id ORDER BY o.id DESC").all();
        return json({ ok: true, organizations: r.results });
      }
      if (user.role === "org_manager") {
        const r = await env.DB.prepare("SELECT o.*, COUNT(DISTINCT u.id) AS user_count, COUNT(DISTINCT t.id) AS ticket_count FROM organizations o LEFT JOIN users u ON u.organization_id=o.id LEFT JOIN tickets t ON t.organization_id=o.id WHERE o.id=? GROUP BY o.id").bind(user.organization_id).all();
        return json({ ok: true, organizations: r.results });
      }
      return json({ ok: false, error: "Organization management access required." }, 403);
    }
    if (!isSuperAdmin(user)) return json({ ok: false, error: "Platform administrator access required." }, 403);
    if (request.method === "POST") {
      const body = await request.json(), name = String(body.name || "").trim(), slug = slugify(body.slug || name);
      if (!name) return json({ ok: false, error: "Organization name is required." }, 400);
      try {
        const r = await env.DB.prepare("INSERT INTO organizations (name,slug,status) VALUES (?,?,?)").bind(name, slug, "active").run();
        const org = await env.DB.prepare("SELECT * FROM organizations WHERE id=?").bind(r.meta.last_row_id).first();
        await env.DB.batch([
          env.DB.prepare("INSERT INTO teams (name,level,organization_id) VALUES (?,?,?)").bind(`L1 Service Desk \u2014 ${org.slug.toUpperCase()}`, "L1", org.id),
          env.DB.prepare("INSERT INTO teams (name,level,organization_id) VALUES (?,?,?)").bind(`L2 Application Support \u2014 ${org.slug.toUpperCase()}`, "L2", org.id),
          env.DB.prepare("INSERT INTO teams (name,level,organization_id) VALUES (?,?,?)").bind(`L3 Infrastructure & Engineering \u2014 ${org.slug.toUpperCase()}`, "L3", org.id)
        ]);
        await seedSla(env.DB, org.id);
        return json({ ok: true, organization: org }, 201);
      } catch (e) {
        return json({ ok: false, error: "Organization slug already exists." }, 409);
      }
    }
  }
  const orgMatch = path.match(/^\/api\/organizations\/(\d+)$/);
  if (orgMatch && request.method === "PATCH") {
    if (!isSuperAdmin(user)) return json({ ok: false, error: "Platform administrator access required." }, 403);
    const id = Number(orgMatch[1]), body = await request.json();
    const updates = [];
    const values = [];
    if (body.name !== void 0) {
      updates.push("name=?");
      values.push(String(body.name).trim());
    }
    if (body.status !== void 0 && ["active", "suspended"].includes(body.status)) {
      updates.push("status=?");
      values.push(body.status);
    }
    if (!updates.length) return json({ ok: false, error: "No editable organization fields supplied." }, 400);
    values.push(id);
    await env.DB.prepare(`UPDATE organizations SET ${updates.join(", ")} WHERE id=?`).bind(...values).run();
    return json({ ok: true });
  }
  if (path === "/api/users") {
    if (!(isSuperAdmin(user) || canManageOrg(user))) return json({ ok: false, error: "User management access required." }, 403);
    if (request.method === "GET") {
      const orgId = isSuperAdmin(user) ? url.searchParams.get("organization_id") || "" : String(user.organization_id);
      const query = orgId ? `SELECT u.id,u.name,u.email,u.role,u.active,u.organization_id,u.team_id,t.name AS team,o.name AS organization_name FROM users u LEFT JOIN teams t ON t.id=u.team_id LEFT JOIN organizations o ON o.id=u.organization_id WHERE u.organization_id=? ORDER BY u.id DESC` : `SELECT u.id,u.name,u.email,u.role,u.active,u.organization_id,u.team_id,t.name AS team,o.name AS organization_name FROM users u LEFT JOIN teams t ON t.id=u.team_id LEFT JOIN organizations o ON o.id=u.organization_id ORDER BY u.id DESC`;
      const r = orgId ? await env.DB.prepare(query).bind(Number(orgId)).all() : await env.DB.prepare(query).all();
      return json({ ok: true, users: r.results });
    }
    if (request.method === "POST") {
      const body = await request.json();
      const organizationId = isSuperAdmin(user) ? Number(body.organization_id) : Number(user.organization_id);
      if (!organizationId) return json({ ok: false, error: "Organization is required." }, 400);
      const org = await env.DB.prepare("SELECT * FROM organizations WHERE id=?").bind(organizationId).first();
      if (!org) return json({ ok: false, error: "Organization not found." }, 404);
      const role = String(body.role || "requester");
      const allowedRoles = ["org_manager", "agent", "requester"];
      if (!allowedRoles.includes(role)) return json({ ok: false, error: "Invalid organization role." }, 400);
      const name = String(body.name || "").trim(), email = String(body.email || "").trim().toLowerCase(), password = String(body.password || "");
      if (!name || !email || password.length < 10) return json({ ok: false, error: "Name, email and a password of at least 10 characters are required." }, 400);
      if (role === "org_manager" && !isSuperAdmin(user)) return json({ ok: false, error: "Only the platform administrator can create organization managers." }, 403);
      try {
        let teamId = body.team_id ? Number(body.team_id) : null;
        if (teamId) {
          const team = await env.DB.prepare("SELECT id FROM teams WHERE id=? AND organization_id=?").bind(teamId, organizationId).first();
          if (!team) return json({ ok: false, error: "Selected team does not belong to this organization." }, 400);
        }
        if (role === "agent" && !teamId) return json({ ok: false, error: "Agents must be assigned to an L1, L2 or L3 team." }, 400);
        if (role !== "agent") teamId = null;
        const passwordHash = await hashPassword(password);
        const r = await env.DB.prepare("INSERT INTO users (name,email,role,team_id,organization_id,password_hash,active) VALUES (?,?,?,?,?,?,1)").bind(name, email, role, teamId, organizationId, passwordHash).run();
        const created = await env.DB.prepare("SELECT u.id,u.name,u.email,u.role,u.active,u.organization_id,u.team_id,t.name AS team,o.name AS organization_name FROM users u LEFT JOIN teams t ON t.id=u.team_id LEFT JOIN organizations o ON o.id=u.organization_id WHERE u.id=?").bind(r.meta.last_row_id).first();
        return json({ ok: true, user: created }, 201);
      } catch (e) {
        return json({ ok: false, error: "Email already exists." }, 409);
      }
    }
  }
  const userMatch = path.match(/^\/api\/users\/(\d+)$/);
  if (userMatch && request.method === "PATCH") {
    const id = Number(userMatch[1]);
    const target = await env.DB.prepare("SELECT * FROM users WHERE id=?").bind(id).first();
    if (!target) return json({ ok: false, error: "User not found." }, 404);
    if (!isSuperAdmin(user) && (target.organization_id !== user.organization_id || target.role === "super_admin")) return json({ ok: false, error: "Not allowed." }, 403);
    const body = await request.json(), updates = [], values = [];
    if (body.name !== void 0) {
      updates.push("name=?");
      values.push(String(body.name).trim());
    }
    if (body.active !== void 0) {
      updates.push("active=?");
      values.push(body.active ? 1 : 0);
    }
    if (body.team_id !== void 0) {
      const teamId = body.team_id ? Number(body.team_id) : null;
      if (teamId) {
        const team = await env.DB.prepare("SELECT id FROM teams WHERE id=? AND organization_id=?").bind(teamId, target.organization_id).first();
        if (!team) return json({ ok: false, error: "Selected team does not belong to this organization." }, 400);
      }
      updates.push("team_id=?");
      values.push(teamId);
    }
    if (body.role !== void 0 && ["org_manager", "agent", "requester"].includes(body.role) && (isSuperAdmin(user) || user.role === "org_manager")) {
      updates.push("role=?");
      values.push(body.role);
    }
    if (body.password) {
      if (String(body.password).length < 10) return json({ ok: false, error: "Password must be at least 10 characters." }, 400);
      updates.push("password_hash=?");
      values.push(await hashPassword(String(body.password)));
    }
    if (!updates.length) return json({ ok: false, error: "No editable user fields supplied." }, 400);
    values.push(id);
    await env.DB.prepare(`UPDATE users SET ${updates.join(", ")} WHERE id=?`).bind(...values).run();
    return json({ ok: true });
  }
  if (path === "/api/teams") {
    if (!user) return json({ ok: false, error: "Authentication required." }, 401);
    const requestedOrg = isSuperAdmin(user) && url.searchParams.get("organization_id") ? Number(url.searchParams.get("organization_id")) : Number(user.organization_id);
    if (request.method === "GET") {
      const r = await env.DB.prepare("SELECT * FROM teams WHERE organization_id=? ORDER BY level,id").bind(requestedOrg).all();
      return json({ ok: true, teams: r.results });
    }
    if (request.method === "POST") {
      if (!canManageOrg(user)) return json({ ok: false, error: "Team management access required." }, 403);
      let body = {};
      try {
        body = await request.json();
      } catch {
      }
      const organizationId = isSuperAdmin(user) && body.organization_id ? Number(body.organization_id) : Number(user.organization_id);
      const name = String(body.name || "").trim();
      const level = String(body.level || "").trim().toUpperCase();
      if (!name || !["L1", "L2", "L3"].includes(level)) return json({ ok: false, error: "Team name and level L1, L2 or L3 are required." }, 400);
      const existing = await env.DB.prepare("SELECT id FROM teams WHERE organization_id=? AND lower(name)=lower(?)").bind(organizationId, name).first();
      if (existing) return json({ ok: false, error: "A team with this name already exists in this organization." }, 409);
      const r = await env.DB.prepare("INSERT INTO teams (name,level,organization_id) VALUES (?,?,?)").bind(name, level, organizationId).run();
      const team = await env.DB.prepare("SELECT * FROM teams WHERE id=?").bind(r.meta.last_row_id).first();
      return json({ ok: true, team }, 201);
    }
  }
  const teamMatch = path.match(/^\/api\/teams\/(\d+)$/);
  if (teamMatch && request.method === "DELETE") {
    if (!canManageOrg(user)) return json({ ok: false, error: "Team management access required." }, 403);
    const id = Number(teamMatch[1]);
    const team = await env.DB.prepare("SELECT * FROM teams WHERE id=?").bind(id).first();
    if (!team) return json({ ok: false, error: "Team not found." }, 404);
    if (!isSuperAdmin(user) && team.organization_id !== user.organization_id) return json({ ok: false, error: "Not allowed." }, 403);
    const inUse = await env.DB.prepare("SELECT COUNT(*) AS count FROM users WHERE team_id=?").bind(id).first();
    if (Number(inUse?.count || 0) > 0) return json({ ok: false, error: "Move users out of this team before deleting it." }, 409);
    await env.DB.prepare("DELETE FROM teams WHERE id=?").bind(id).run();
    return json({ ok: true });
  }
  if (path === "/api/notifications" && request.method === "GET") {
    const unread = url.searchParams.get("unread");
    let sql = "SELECT * FROM notifications WHERE user_id=?";
    const binds = [user.id];
    if (unread === "1") sql += " AND read_at IS NULL";
    sql += " ORDER BY id DESC LIMIT 50";
    const r = await env.DB.prepare(sql).bind(...binds).all();
    return json({ ok: true, notifications: r.results });
  }
  const notifMatch = path.match(/^\/api\/notifications\/(\d+)\/read$/);
  if (notifMatch && request.method === "POST") {
    await env.DB.prepare("UPDATE notifications SET read_at=CURRENT_TIMESTAMP WHERE id=? AND user_id=?").bind(Number(notifMatch[1]), user.id).run();
    return json({ ok: true });
  }
  if (path === "/api/notifications/read-all" && request.method === "POST") {
    await env.DB.prepare("UPDATE notifications SET read_at=CURRENT_TIMESTAMP WHERE user_id=? AND read_at IS NULL").bind(user.id).run();
    return json({ ok: true });
  }
  if (path === "/api/sla" && (request.method === "GET" || request.method === "POST")) {
    if (request.method === "GET") {
      const orgId2 = isSuperAdmin(user) && url.searchParams.get("organization_id") ? Number(url.searchParams.get("organization_id")) : Number(user.organization_id);
      const r = await env.DB.prepare("SELECT * FROM sla_policies WHERE organization_id=? ORDER BY CASE priority WHEN 'Critical' THEN 1 WHEN 'High' THEN 2 WHEN 'Medium' THEN 3 ELSE 4 END").bind(orgId2).all();
      return json({ ok: true, policies: r.results });
    }
    if (!canManageOrg(user)) return json({ ok: false, error: "SLA management access required." }, 403);
    const b = await request.json();
    const orgId = isSuperAdmin(user) && b.organization_id ? Number(b.organization_id) : Number(user.organization_id);
    if (!["Low", "Medium", "High", "Critical"].includes(b.priority)) return json({ ok: false, error: "Invalid priority." }, 400);
    const response = Number(b.response_minutes), resolution = Number(b.resolution_minutes);
    if (!response || !resolution) return json({ ok: false, error: "Response and resolution minutes are required." }, 400);
    await env.DB.prepare("INSERT INTO sla_policies (organization_id,name,priority,response_minutes,resolution_minutes,pause_on_pending,active) VALUES (?,?,?,?,?,?,1)").bind(orgId, String(b.name || `${b.priority} policy`), b.priority, response, resolution, b.pause_on_pending === false ? 0 : 1).run();
    return json({ ok: true });
  }
  const protectedTicket = path === "/api/tickets" || path === "/api/ai-overview/summary" || /^\/api\/tickets\/\d+$/.test(path) || /^\/api\/tickets\/\d+\/comments$/.test(path) || /^\/api\/tickets\/\d+\/escalate$/.test(path) || /^\/api\/tickets\/\d+\/ai-overview$/.test(path);
  if (protectedTicket) {
    await touchBreaches(env.DB);
    const loadScopedTickets = async ({ type = "", status = "", mine = "", level = "" } = {}) => {
      let sql = "SELECT t.*,u.name AS assigned_user_name,tm.name AS assigned_team_name,tm.level AS assigned_team_level,o.name AS organization_name FROM tickets t LEFT JOIN users u ON u.id=t.assigned_user_id LEFT JOIN teams tm ON tm.id=t.assigned_team_id LEFT JOIN organizations o ON o.id=t.organization_id WHERE 1=1";
      const binds = [];
      if (isSuperAdmin(user)) {
      } else if (user.role === "org_manager") {
        sql += " AND t.organization_id=?";
        binds.push(user.organization_id);
      } else if (user.role === "requester") {
        sql += " AND t.organization_id=? AND t.requester_user_id=?";
        binds.push(user.organization_id, user.id);
      } else {
        sql += " AND t.organization_id=? AND (t.assigned_user_id=? OR t.assigned_team_id=?)";
        binds.push(user.organization_id, user.id, user.team_id || -1);
      }
      if (type) {
        sql += " AND t.type=?";
        binds.push(type);
      }
      if (status) {
        sql += " AND t.status=?";
        binds.push(status);
      }
      if (mine === "1" && user.role !== "requester") {
        sql += " AND t.assigned_user_id=?";
        binds.push(user.id);
      }
      sql += " ORDER BY t.id DESC";
      const r = await env.DB.prepare(sql).bind(...binds).all();
      const rows = r.results || [];
      if (level && ["L1", "L2", "L3"].includes(level)) {
        return rows.filter((row) => inferTier(row) === level);
      }
      return rows;
    };
    const loadTicketWithJoins = async (id) => {
      return await env.DB.prepare(
        "SELECT t.*,u.name AS assigned_user_name,tm.name AS assigned_team_name,tm.level AS assigned_team_level,o.name AS organization_name FROM tickets t LEFT JOIN users u ON u.id=t.assigned_user_id LEFT JOIN teams tm ON tm.id=t.assigned_team_id LEFT JOIN organizations o ON o.id=t.organization_id WHERE t.id=?"
      ).bind(id).first();
    };
    if (path === "/api/ai-overview/summary" && (request.method === "GET" || request.method === "POST")) {
      const reqBody = request.method === "POST" ? await request.json().catch(() => ({})) : {};
      const level = String(url.searchParams.get("level") || reqBody.level || "ALL").toUpperCase();
      const levelFilter = ["L1", "L2", "L3"].includes(level) ? level : "ALL";
      const type = String(url.searchParams.get("type") || reqBody.type || "").toLowerCase();
      const refresh = url.searchParams.get("refresh") === "1" || reqBody.refresh === true;
      const tickets = await loadScopedTickets({ type, level: levelFilter === "ALL" ? "" : levelFilter });
      const scopeKey = `${user.role}:${user.organization_id || "all"}:${user.team_id || "all"}:${user.id}:${levelFilter}:${type || "all"}`;
      const sourceHash = await computeSourceHash(tickets.map((t) => [t.id, t.status, t.priority, t.updated_at, t.assigned_team_id, t.sla_breached_at, t.root_cause]));
      if (!refresh) {
        const cachedRow = await env.DB.prepare("SELECT * FROM tier_ai_overviews WHERE scope_key=? AND source_hash=?").bind(scopeKey, sourceHash).first();
        if (cachedRow) {
          try {
            return json({
              ok: true,
              overview: JSON.parse(cachedRow.overview_json),
              model: cachedRow.model || "workers-ai",
              source: cachedRow.source || "workers-ai",
              cached: true,
              generated_at: cachedRow.updated_at,
              tickets
            });
          } catch {
          }
        }
      }
      const generated = await generateQueueAiOverview(env, tickets, levelFilter);
      await env.DB.prepare(
        "INSERT INTO tier_ai_overviews (scope_key,source_hash,model,source,overview_json,updated_at) VALUES (?,?,?,?,?,CURRENT_TIMESTAMP) ON CONFLICT(scope_key) DO UPDATE SET source_hash=excluded.source_hash,model=excluded.model,source=excluded.source,overview_json=excluded.overview_json,updated_at=CURRENT_TIMESTAMP"
      ).bind(scopeKey, sourceHash, generated.model, generated.source, JSON.stringify(generated.overview)).run();
      return json({
        ok: true,
        overview: generated.overview,
        model: generated.model,
        source: generated.source,
        cached: false,
        generated_at: (/* @__PURE__ */ new Date()).toISOString(),
        tickets
      });
    }
    if (request.method === "GET" && path === "/api/tickets") {
      const tickets = await loadScopedTickets({
        type: url.searchParams.get("type") || "",
        status: url.searchParams.get("status") || "",
        mine: url.searchParams.get("mine") || ""
      });
      return json({ ok: true, tickets });
    }
    if (request.method === "POST" && path === "/api/tickets") {
      const body = await request.json(), type = body.type;
      if (!["request", "incident", "change", "problem"].includes(type)) return json({ ok: false, error: "Invalid ticket type." }, 400);
      const organizationId = isSuperAdmin(user) && body.organization_id ? Number(body.organization_id) : Number(user.organization_id);
      const org = await env.DB.prepare("SELECT * FROM organizations WHERE id=? AND status='active'").bind(organizationId).first();
      if (!org) return json({ ok: false, error: "Organization not found or inactive." }, 404);
      const no = body.ticket_no || ticketNumber(type), publishedAt = (/* @__PURE__ */ new Date()).toISOString(), requesterUserId = isSuperAdmin(user) && body.requester_user_id ? Number(body.requester_user_id) : Number(user.id), requester = body.requester || user.name;
      let teamId = body.assigned_team_id ? Number(body.assigned_team_id) : null, assignedUserId = body.assigned_user_id ? Number(body.assigned_user_id) : null;
      if (!isSuperAdmin(user) && user.role === "requester") {
        const l1 = await env.DB.prepare("SELECT * FROM teams WHERE organization_id=? AND level='L1' ORDER BY id LIMIT 1").bind(organizationId).first();
        if (!l1) return json({ ok: false, error: "No L1 service desk exists for your organization. Ask your administrator to create an L1 team." }, 409);
        teamId = Number(l1.id);
        assignedUserId = null;
        body.team = l1.name;
        body.technician = "Unassigned";
      }
      if (teamId) {
        const tm = await env.DB.prepare("SELECT * FROM teams WHERE id=? AND organization_id=?").bind(teamId, organizationId).first();
        if (!tm) return json({ ok: false, error: "Invalid team." }, 400);
      }
      if (assignedUserId) {
        const au = await env.DB.prepare("SELECT * FROM users WHERE id=? AND organization_id=? AND active=1").bind(assignedUserId, organizationId).first();
        if (!au) return json({ ok: false, error: "Invalid technician." }, 400);
      }
      const result = await env.DB.prepare(`INSERT INTO tickets (ticket_no,type,requester,requester_user_id,category,priority,status,team,technician,sla,description,impact,urgency,resolution,change_type,risk,approver,planned_start,planned_end,root_cause,related_incidents,published_at,subject,comments,organization_id,assigned_user_id,assigned_team_id) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).bind(no, type, requester, requesterUserId, body.category || "", body.priority || "Medium", body.status || "New", body.team || "", body.technician || "", body.sla || "", body.description || "", body.impact || "", body.urgency || "", body.resolution || "", body.change_type || "", body.risk || "", body.approver || "", body.planned_start || "", body.planned_end || "", body.root_cause || "", body.related_incidents || "", publishedAt, body.subject || no, body.comments || "", organizationId, assignedUserId, teamId).run();
      const ticketId = result.meta.last_row_id;
      await applySla(env.DB, ticketId, organizationId, body.priority || "Medium", publishedAt);
      await env.DB.prepare("INSERT INTO ticket_history (ticket_id,action,details,created_by) VALUES (?,?,?,?)").bind(ticketId, "Created", `Ticket ${no} created`, user.email).run();
      const recipients = [];
      if (assignedUserId) recipients.push(assignedUserId);
      if (teamId) {
        const members = await env.DB.prepare("SELECT id FROM users WHERE team_id=? AND active=1").bind(teamId).all();
        recipients.push(...(members.results || []).map((x) => x.id));
      }
      await notify(env, recipients, organizationId, ticketId, "New ticket assigned", `${no} \u2022 ${body.subject || no}`, "assignment");
      const ticket = await env.DB.prepare("SELECT * FROM tickets WHERE id=?").bind(ticketId).first();
      return json({ ok: true, ticket }, 201);
    }
    const commentMatch = path.match(/^\/api\/tickets\/(\d+)\/comments$/);
    if (commentMatch) {
      const id = Number(commentMatch[1]);
      const ticket = await env.DB.prepare("SELECT * FROM tickets WHERE id=?").bind(id).first();
      if (!ticket || !canSeeTicket(user, ticket)) return json({ ok: false, error: "Ticket not found" }, 404);
      if (request.method === "GET") {
        let sql = "SELECT c.*,u.name AS user_name FROM ticket_comments c LEFT JOIN users u ON u.id=c.user_id WHERE c.ticket_id=?";
        const b = [id];
        if (user.role === "requester") sql += " AND c.visibility='public'";
        sql += " ORDER BY c.id ASC";
        const r = await env.DB.prepare(sql).bind(...b).all();
        return json({ ok: true, comments: r.results });
      }
      if (request.method === "POST") {
        const b = await request.json(), body = String(b.body || "").trim(), visibility = b.visibility === "internal" ? "internal" : "public";
        if (!body) return json({ ok: false, error: "Comment is required." }, 400);
        if (visibility === "internal" && user.role === "requester") return json({ ok: false, error: "Requesters cannot post internal notes." }, 403);
        await env.DB.prepare("INSERT INTO ticket_comments (ticket_id,user_id,body,visibility) VALUES (?,?,?,?)").bind(id, user.id, body, visibility).run();
        await env.DB.prepare("INSERT INTO ticket_history (ticket_id,action,details,created_by) VALUES (?,?,?,?)").bind(id, visibility === "internal" ? "Internal note" : "Comment", body, user.email).run();
        if (!ticket.first_response_at && user.role !== "requester") await env.DB.prepare("UPDATE tickets SET first_response_at=CURRENT_TIMESTAMP WHERE id=?").bind(id).run();
        return json({ ok: true });
      }
    }
    const esc = path.match(/^\/api\/tickets\/(\d+)\/escalate$/);
    if (esc && request.method === "POST") {
      const id = Number(esc[1]), ticket = await env.DB.prepare("SELECT * FROM tickets WHERE id=?").bind(id).first();
      if (!ticket || !canSeeTicket(user, ticket)) return json({ ok: false, error: "Ticket not found" }, 404);
      if (user.role === "requester") return json({ ok: false, error: "Requesters cannot escalate tickets." }, 403);
      const b = await request.json();
      const targetLevel = String(b.level || "").toUpperCase();
      if (!["L1", "L2", "L3"].includes(targetLevel)) return json({ ok: false, error: "Escalation level must be L1, L2 or L3." }, 400);
      const tm = await env.DB.prepare("SELECT * FROM teams WHERE organization_id=? AND level=? ORDER BY id LIMIT 1").bind(ticket.organization_id, targetLevel).first();
      if (!tm) return json({ ok: false, error: `No ${targetLevel} team exists for this organization.` }, 409);
      if (user.role === "agent") {
        const current = await env.DB.prepare("SELECT level FROM teams WHERE id=?").bind(user.team_id || -1).first();
        if (current?.level === targetLevel) return json({ ok: false, error: "Ticket is already at this level." }, 400);
        if (ROLE_LEVEL[targetLevel] < ROLE_LEVEL[current?.level || "L1"]) return json({ ok: false, error: "Agents can only escalate upward." }, 403);
      }
      await env.DB.prepare("UPDATE tickets SET assigned_team_id=?,assigned_user_id=NULL,team=?,technician='Unassigned',status='Open',updated_at=CURRENT_TIMESTAMP WHERE id=?").bind(tm.id, tm.name, id).run();
      await env.DB.prepare("INSERT INTO ticket_history (ticket_id,action,details,created_by) VALUES (?,?,?,?)").bind(id, "Escalated", `Escalated to ${tm.name} (${targetLevel})`, user.email).run();
      const members = await env.DB.prepare("SELECT id FROM users WHERE team_id=? AND active=1").bind(tm.id).all();
      await notify(env, (members.results || []).map((x) => x.id), ticket.organization_id, id, "Ticket escalated", `${ticket.ticket_no} escalated to ${tm.name}`, "escalation");
      return json({ ok: true });
    }
    const aiMatch = path.match(/^\/api\/tickets\/(\d+)\/ai-overview$/);
    if (aiMatch && (request.method === "GET" || request.method === "POST")) {
      const id = Number(aiMatch[1]);
      const ticket = await loadTicketWithJoins(id);
      if (!ticket || !canSeeTicket(user, ticket)) return json({ ok: false, error: "Ticket not found" }, 404);
      const reqBody = request.method === "POST" ? await request.json().catch(() => ({})) : {};
      const refresh = url.searchParams.get("refresh") === "1" || reqBody.refresh === true;
      const audience = user.role === "requester" ? "requester" : "staff";
      let commentSql = "SELECT c.*,u.name AS user_name FROM ticket_comments c LEFT JOIN users u ON u.id=c.user_id WHERE c.ticket_id=?";
      if (audience === "requester") commentSql += " AND c.visibility='public'";
      commentSql += " ORDER BY c.id ASC";
      const commentsRes = await env.DB.prepare(commentSql).bind(id).all();
      const historyRes = await env.DB.prepare("SELECT * FROM ticket_history WHERE ticket_id=? ORDER BY id DESC").bind(id).all();
      const context = buildTicketAiContext(ticket, commentsRes.results || [], historyRes.results || [], audience);
      const sourceHash = await computeSourceHash({ audience, context });
      if (!refresh) {
        const cachedRow = await env.DB.prepare("SELECT * FROM ticket_ai_overviews WHERE ticket_id=? AND audience=? AND source_hash=?").bind(id, audience, sourceHash).first();
        if (cachedRow) {
          try {
            return json({
              ok: true,
              ticket_no: ticket.ticket_no,
              audience,
              overview: JSON.parse(cachedRow.overview_json),
              model: cachedRow.model || "workers-ai",
              source: cachedRow.source || "workers-ai",
              cached: true,
              generated_at: cachedRow.updated_at
            });
          } catch {
          }
        }
      }
      const generated = await generateTicketAiOverview(env, context);
      const overview = audience === "requester" ? sanitizeOverviewForRequester(generated.overview) : generated.overview;
      await env.DB.prepare(
        "INSERT INTO ticket_ai_overviews (ticket_id,audience,source_hash,model,source,overview_json,updated_at) VALUES (?,?,?,?,?,?,CURRENT_TIMESTAMP) ON CONFLICT(ticket_id,audience) DO UPDATE SET source_hash=excluded.source_hash,model=excluded.model,source=excluded.source,overview_json=excluded.overview_json,updated_at=CURRENT_TIMESTAMP"
      ).bind(id, audience, sourceHash, generated.model, generated.source, JSON.stringify(overview)).run();
      return json({
        ok: true,
        ticket_no: ticket.ticket_no,
        audience,
        overview,
        model: generated.model,
        source: generated.source,
        cached: false,
        generated_at: (/* @__PURE__ */ new Date()).toISOString()
      });
    }
    const match = path.match(/^\/api\/tickets\/(\d+)$/);
    if (match) {
      const id = Number(match[1]);
      const ticket = await loadTicketWithJoins(id);
      if (!ticket || !canSeeTicket(user, ticket)) return json({ ok: false, error: "Ticket not found" }, 404);
      if (request.method === "GET") {
        const history = await env.DB.prepare("SELECT * FROM ticket_history WHERE ticket_id=? ORDER BY id DESC").bind(id).all();
        return json({ ok: true, ticket, history: history.results });
      }
      if (request.method === "PATCH") {
        const body = await request.json().catch(() => ({})), updates = [], values = [];
        if (user.role === "requester" && Object.keys(body).some((k) => !["comments"].includes(k))) return json({ ok: false, error: "Requesters can only add comments." }, 403);
        if (user.role === "requester" && body.comments) {
          await env.DB.prepare("INSERT INTO ticket_comments (ticket_id,user_id,body,visibility) VALUES (?,?,?,?)").bind(id, user.id, String(body.comments), "public").run();
          await env.DB.prepare("INSERT INTO ticket_history (ticket_id,action,details,created_by) VALUES (?,?,?,?)").bind(id, "Comment", String(body.comments), user.email).run();
          return json({ ok: true });
        }
        const targetStatus = body.status;
        if (targetStatus !== void 0) {
          if (!STATUS_FLOW[ticket.status]?.includes(targetStatus)) return json({ ok: false, error: `Cannot move ticket from ${ticket.status} to ${targetStatus}.` }, 409);
          updates.push("status=?");
          values.push(targetStatus);
        }
        if (user.role !== "requester") {
          for (const k of ["priority", "resolution", "approver", "planned_start", "planned_end", "root_cause", "related_incidents"]) if (body[k] !== void 0) {
            updates.push(`${k}=?`);
            values.push(body[k]);
          }
          if (body.assigned_team_id !== void 0) {
            const tm = await env.DB.prepare("SELECT * FROM teams WHERE id=? AND organization_id=?").bind(Number(body.assigned_team_id), ticket.organization_id).first();
            if (!tm) return json({ ok: false, error: "Invalid assigned team." }, 400);
            if (!isSuperAdmin(user) && user.role === "agent" && Number(body.assigned_team_id) !== Number(user.team_id)) return json({ ok: false, error: "Agents cannot assign outside their team." }, 403);
            updates.push("assigned_team_id=?", "team=?");
            values.push(tm.id, tm.name);
          }
          if (body.assigned_user_id !== void 0) {
            const au = await env.DB.prepare("SELECT * FROM users WHERE id=? AND organization_id=? AND active=1").bind(Number(body.assigned_user_id), ticket.organization_id).first();
            if (!au) return json({ ok: false, error: "Invalid technician." }, 400);
            if (!isSuperAdmin(user) && user.role === "agent" && Number(au.team_id) !== Number(user.team_id)) return json({ ok: false, error: "Agents cannot assign outside their team." }, 403);
            updates.push("assigned_user_id=?", "technician=?");
            values.push(au.id, au.name);
          }
        }
        if (targetStatus === "In Progress" && !ticket.first_response_at) updates.push("first_response_at=CURRENT_TIMESTAMP");
        if (targetStatus === "Resolved") updates.push("resolved_at=CURRENT_TIMESTAMP");
        if (targetStatus === "Closed") updates.push("closed_at=CURRENT_TIMESTAMP");
        if (!updates.length) return json({ ok: false, error: "No editable fields supplied." }, 400);
        if (targetStatus === "Pending" && ticket.status !== "Pending") {
          updates.push("sla_paused_at=CURRENT_TIMESTAMP");
        }
        if (targetStatus && ticket.status === "Pending" && targetStatus !== "Pending" && ticket.sla_paused_at) {
          const pausedMs = Math.max(0, Date.now() - new Date(ticket.sla_paused_at).getTime());
          for (const fld of ["sla_response_due", "sla_resolution_due"]) if (ticket[fld]) {
            const d = new Date(ticket[fld]);
            d.setTime(d.getTime() + pausedMs);
            updates.push(`${fld}=?`);
            values.push(d.toISOString());
          }
          updates.push("sla_paused_at=NULL");
        }
        values.push(id);
        await env.DB.prepare(`UPDATE tickets SET ${updates.join(",")},updated_at=CURRENT_TIMESTAMP WHERE id=?`).bind(...values).run();
        await env.DB.prepare("INSERT INTO ticket_history (ticket_id,action,details,created_by) VALUES (?,?,?,?)").bind(id, targetStatus ? "Status changed" : "Updated", JSON.stringify(body), user.email).run();
        const updated = await env.DB.prepare("SELECT * FROM tickets WHERE id=?").bind(id).first();
        const recipients = [ticket.assigned_user_id, ticket.requester_user_id].filter((x) => x && Number(x) !== Number(user.id));
        await notify(env, recipients, ticket.organization_id, id, targetStatus ? `Ticket ${targetStatus}` : "Ticket updated", `${ticket.ticket_no} was updated by ${user.name}`, "ticket");
        return json({ ok: true, ticket: updated });
      }
    }
  }
  return json({ ok: false, error: "API route not found" }, 404);
}
__name(api, "api");
var worker_default = {
  async scheduled(event, env, ctx) {
    ctx.waitUntil(slaSweep(env));
  },
  async fetch(request, env) {
    try {
      const url = new URL(request.url);
      if (url.pathname.startsWith("/api/")) return await api(request, env);
      return await env.ASSETS.fetch(request);
    } catch (error) {
      return json({ ok: false, error: "Worker error", message: String(error?.message || error), path: new URL(request.url).pathname }, 500);
    }
  }
};
export {
  worker_default as default
};
