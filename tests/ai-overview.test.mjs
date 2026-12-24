import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";

import worker from "../src/worker.js";
import {
  buildFallbackQueueOverview,
  buildFallbackTicketOverview,
  buildTicketAiContext,
  computeSourceHash,
  generateQueueAiOverview,
  generateTicketAiOverview,
  inferTier,
  sanitizeOverviewForRequester
} from "../src/ai-overview.js";

function createD1FromSqlite() {
  const sqlite = new DatabaseSync(":memory:", { enableDoubleQuotedStringLiterals: true });
  sqlite.exec("PRAGMA foreign_keys = ON;");

  const wrap = (sql, params = []) => ({
    bind(...args) {
      return wrap(sql, args);
    },
    async first() {
      const stmt = sqlite.prepare(sql);
      const row = stmt.get(...params);
      return row === undefined ? null : row;
    },
    async all() {
      const stmt = sqlite.prepare(sql);
      return { results: stmt.all(...params) };
    },
    async run() {
      const stmt = sqlite.prepare(sql);
      const info = stmt.run(...params);
      return {
        success: true,
        meta: {
          last_row_id: Number(info.lastInsertRowid || 0),
          changes: Number(info.changes || 0)
        }
      };
    }
  });

  return {
    sqlite,
    prepare(sql) {
      return wrap(sql);
    },
    async batch(statements) {
      const out = [];
      for (const s of statements) {
        out.push(await s.all());
      }
      return out;
    }
  };
}

function createEnv(db, aiImpl = null) {
  return {
    DB: db,
    JZD_SETUP_KEY: "test-setup-key-12345",
    AI: aiImpl ? { run: aiImpl } : undefined,
    ASSETS: {
      async fetch() {
        return new Response("ok", { status: 200 });
      }
    }
  };
}

async function req(env, path, { method = "GET", body = null, cookie = "", headers = {} } = {}) {
  const h = new Headers(headers);
  if (cookie) h.set("Cookie", cookie);
  if (body && !h.has("content-type")) h.set("content-type", "application/json");
  const request = new Request(`https://jzd-itsm.example${path}`, {
    method,
    headers: h,
    body: body ? JSON.stringify(body) : undefined
  });
  const response = await worker.fetch(request, env);
  const data = await response.json();
  return { response, data, setCookie: response.headers.get("set-cookie") || "" };
}

test("inferTier resolves explicit level and team name conventions", () => {
  assert.equal(inferTier({ assigned_team_level: "L3" }), "L3");
  assert.equal(inferTier({ assigned_team_name: "L2 Application Support" }), "L2");
  assert.equal(inferTier({ team: "L1 Service Desk" }), "L1");
  assert.equal(inferTier({}), "L1");
});

test("buildTicketAiContext filters internal notes for requesters", () => {
  const comments = [
    { user_name: "Alice", visibility: "public", body: "Cannot log in", created_at: "2026-09-10" },
    { user_name: "Bob", visibility: "internal", body: "SSO secret rotated", created_at: "2026-09-10" }
  ];
  const reqCtx = buildTicketAiContext({ ticket_no: "INC-1", type: "incident" }, comments, [], "requester");
  assert.equal(reqCtx.comments.length, 1);
  assert.equal(reqCtx.comments[0].body, "Cannot log in");

  const staffCtx = buildTicketAiContext({ ticket_no: "INC-1", type: "incident" }, comments, [], "staff");
  assert.equal(staffCtx.comments.length, 2);
});

test("generateTicketAiOverview parses Workers AI fenced JSON and falls back cleanly on error", async () => {
  const ctx = buildTicketAiContext({
    ticket_no: "INC-1001",
    type: "incident",
    subject: "VPN Gateway Timeout",
    category: "Network",
    priority: "Critical",
    status: "Open",
    assigned_team_level: "L2",
    description: "Remote users get TLS handshake timeout on VPN."
  }, [], [], "staff");

  const mockedAi = async () => ({
    response: "```json\n" + JSON.stringify({
      problem_summary: "VPN TLS handshake timeouts impacting remote staff.",
      impact_and_urgency: "Critical remote access outage",
      current_tier: "L2",
      current_tier_guidance: "Inspect VPN concentrator TLS cert and radius auth logs.",
      probable_causes: ["Expired TLS cert", "RADIUS latency"],
      tier_playbooks: {
        L1: { role_focus: "Triage", possible_solutions: ["Verify client version"], escalation_trigger: "Escalate multi-user outage" },
        L2: { role_focus: "Gateway logs", possible_solutions: ["Check cert expiry", "Restart VPN daemon"], escalation_trigger: "Escalate ISP route loss" },
        L3: { role_focus: "Infra", possible_solutions: ["Renew edge cert"], prevention_note: "Automate cert alerts" }
      },
      recommended_solutions: [{ title: "Renew TLS Cert", tier: "L2", confidence: "High", steps: ["Inspect cert", "Deploy renewed cert"] }],
      verification_steps: ["Confirm 3 remote users connect"],
      sla_risk: "High breach risk"
    }) + "\n```"
  });

  const aiResult = await generateTicketAiOverview({ AI: { run: mockedAi } }, ctx);
  assert.equal(aiResult.source, "workers-ai");
  assert.equal(aiResult.overview.current_tier, "L2");
  assert.equal(aiResult.overview.probable_causes[0], "Expired TLS cert");

  const requesterSafe = sanitizeOverviewForRequester(aiResult.overview);
  assert.equal(requesterSafe.tier_playbooks.L2, undefined);
  assert.equal(requesterSafe.tier_playbooks.L3, undefined);
  assert.ok(requesterSafe.tier_playbooks.L1);

  const fallbackResult = await generateTicketAiOverview({
    AI: { run: async () => { throw new Error("AI quota exceeded"); } }
  }, ctx);
  assert.equal(fallbackResult.source, "rule-engine");
  assert.equal(fallbackResult.overview.current_tier, "L2");
  assert.ok(fallbackResult.overview.tier_playbooks.L1.possible_solutions.length > 0);
  assert.ok(fallbackResult.overview.tier_playbooks.L2.possible_solutions.length > 0);
  assert.ok(fallbackResult.overview.tier_playbooks.L3.possible_solutions.length > 0);

  const objectAiResult = await generateTicketAiOverview({
    AI: {
      run: async () => ({
        response: {
          problem_summary: "Structured object response parsed directly.",
          current_tier: "L2",
          probable_causes: ["Expired certificate"]
        }
      })
    }
  }, ctx);
  assert.equal(objectAiResult.source, "workers-ai");
  assert.equal(objectAiResult.overview.problem_summary, "Structured object response parsed directly.");
});

test("end-to-end Worker API: AI Overview per ticket, caching, escalation invalidation, requester isolation, and queue summary", async () => {
  const db = createD1FromSqlite();
  let aiCallCount = 0;
  const env = createEnv(db, async (model, payload) => {
    aiCallCount += 1;
    const isQueue = payload.messages[0].content.includes("ITSM Operations Director");
    if (isQueue) {
      return {
        response: JSON.stringify({
          executive_summary: "Active software and network tickets across L1 and L2.",
          top_patterns: ["Software crashes", "Access requests"],
          tier_summaries: {
            L1: { headline: "Handling initial access requests", recommended_solutions: ["Verify role approval"] },
            L2: { headline: "Investigating app crash", recommended_solutions: ["Collect stack traces"] },
            L3: { headline: "No escalated infra issues", recommended_solutions: ["Monitor error budget"] }
          },
          priority_actions: [
            { ticket_no: "INC-9001", tier: "L1", priority: "High", problem: "App Crash", next_step: "Collect browser/OS logs" }
          ]
        })
      };
    }
    return {
      response: JSON.stringify({
        problem_summary: "Desktop application crashes on launch for finance team.",
        impact_and_urgency: "High impact",
        current_tier: "L1",
        current_tier_guidance: "Gather crash logs and test clean profile.",
        probable_causes: ["Corrupted local cache", "Recent client patch"],
        tier_playbooks: {
          L1: { role_focus: "Initial capture", possible_solutions: ["Clear local cache", "Try safe mode"], escalation_trigger: "Escalate if crash persists" },
          L2: { role_focus: "App diagnostics", possible_solutions: ["Inspect crash dump", "Check recent update"], escalation_trigger: "Escalate code bug to L3" },
          L3: { role_focus: "Engineering fix", possible_solutions: ["Patch null pointer"], prevention_note: "Add canary rollout" }
        },
        recommended_solutions: [{ title: "Clear Cache", tier: "L1", confidence: "High", steps: ["Close app", "Clear AppData cache"] }],
        verification_steps: ["App opens cleanly"],
        sla_risk: "Within SLA"
      })
    };
  });

  // 1. Bootstrap super_admin
  const boot = await req(env, "/api/auth/bootstrap", {
    method: "POST",
    headers: { "X-Setup-Key": "test-setup-key-12345" },
    body: { name: "Admin User", email: "admin@jzd.local", password: "StrongPassword123!" }
  });
  assert.equal(boot.response.status, 201);

  // 2. Login as admin
  const login = await req(env, "/api/auth/login", {
    method: "POST",
    body: { email: "admin@jzd.local", password: "StrongPassword123!" }
  });
  assert.equal(login.response.status, 200);
  const adminCookie = login.setCookie.split(";")[0];

  // 3. Find L1 team & create requester + L1 ticket
  const teamsRes = await req(env, "/api/teams", { cookie: adminCookie });
  const l1Team = teamsRes.data.teams.find((t) => t.level === "L1");
  assert.ok(l1Team);

  const createReqUser = await req(env, "/api/users", {
    method: "POST",
    cookie: adminCookie,
    body: { organization_id: 1, name: "Jane Requester", email: "jane@jzd.local", password: "RequesterPass123!", role: "requester" }
  });
  assert.equal(createReqUser.response.status, 201, JSON.stringify(createReqUser.data));

  const reqLogin = await req(env, "/api/auth/login", {
    method: "POST",
    body: { email: "jane@jzd.local", password: "RequesterPass123!" }
  });
  const reqCookie = reqLogin.setCookie.split(";")[0];

  const created = await req(env, "/api/tickets", {
    method: "POST",
    cookie: reqCookie,
    body: { type: "incident", subject: "App Crash", category: "Software", priority: "High", description: "Crashes immediately after login." }
  });
  assert.equal(created.response.status, 201, JSON.stringify(created.data));
  const ticketId = created.data.ticket.id;

  // 4. Add internal note as admin (must NOT be leaked to requester AI overview)
  await req(env, `/api/tickets/${ticketId}/comments`, {
    method: "POST",
    cookie: adminCookie,
    body: { body: "Internal DB password rotation suspected", visibility: "internal" }
  });

  // 5. Staff AI Overview -> fresh, then cached on second call
  const staffAi1 = await req(env, `/api/tickets/${ticketId}/ai-overview`, { cookie: adminCookie });
  assert.equal(staffAi1.response.status, 200);
  assert.equal(staffAi1.data.cached, false);
  assert.equal(staffAi1.data.source, "workers-ai");
  assert.ok(staffAi1.data.overview.tier_playbooks.L2);
  assert.ok(staffAi1.data.overview.tier_playbooks.L3);

  const staffAi2 = await req(env, `/api/tickets/${ticketId}/ai-overview`, { cookie: adminCookie });
  assert.equal(staffAi2.response.status, 200);
  assert.equal(staffAi2.data.cached, true);
  const callsAfterCache = aiCallCount;

  // 6. Requester AI Overview uses separate audience cache and strips L2/L3 playbooks
  const reqAi = await req(env, `/api/tickets/${ticketId}/ai-overview`, { cookie: reqCookie });
  assert.equal(reqAi.response.status, 200);
  assert.equal(reqAi.data.audience, "requester");
  assert.equal(reqAi.data.overview.tier_playbooks.L2, undefined);
  assert.ok(aiCallCount > callsAfterCache);

  // 7. Escalate ticket to L2 -> invalidates cache automatically
  const esc = await req(env, `/api/tickets/${ticketId}/escalate`, {
    method: "POST",
    cookie: adminCookie,
    body: { level: "L2" }
  });
  assert.equal(esc.response.status, 200);

  const staffAiAfterEsc = await req(env, `/api/tickets/${ticketId}/ai-overview`, { cookie: adminCookie });
  assert.equal(staffAiAfterEsc.response.status, 200);
  assert.equal(staffAiAfterEsc.data.cached, false);

  // 8. Queue AI Overview summary filtered by L2
  const queueAi = await req(env, "/api/ai-overview/summary?level=L2", { cookie: adminCookie });
  assert.equal(queueAi.response.status, 200);
  assert.equal(queueAi.data.overview.scope, "L2");
  assert.equal(queueAi.data.tickets.length, 1);
  assert.ok(queueAi.data.overview.tier_summaries.L2);
});
