const AI_PRIMARY_MODEL = "@cf/meta/llama-3.3-70b-instruct-fp8-fast";
const AI_FALLBACK_MODEL = "@cf/ibm-granite/granite-4.0-h-micro";
const TIERS = ["L1", "L2", "L3"];

const CATEGORY_PLAYBOOKS = {
  "Access & permissions": {
    causes: [
      "Missing or expired role/group membership in identity provider or target app",
      "Pending manager approval or incomplete onboarding/access provisioning workflow",
      "Cached session token or stale SSO claim preventing updated permissions from taking effect"
    ],
    L1: [
      "Verify requester identity, manager approval, and target resource/role name",
      "Ask requester to sign out, clear SSO cookies, and re-authenticate to refresh claims",
      "Check standard access catalog groups and grant pre-approved L1 role permissions"
    ],
    L2: [
      "Inspect directory/RBAC group mappings, conditional access policies, and app-level roles",
      "Review audit logs for denied authorization claims or failed SCIM/directory syncs",
      "Re-sync user attributes and verify tenant/organization role scoping"
    ],
    L3: [
      "Audit IAM/SSO SAML/OIDC federation rules, token lifetimes, and RBAC enforcement middleware",
      "Investigate directory sync pipeline failures or policy conflicts in identity infrastructure"
    ]
  },
  "Software": {
    causes: [
      "Application regression, unhandled runtime exception, or corrupted local app cache/state",
      "Incompatible client/runtime version, missing dependency, or misconfigured feature flag",
      "Upstream API timeout or schema mismatch causing client crash or failed workflow"
    ],
    L1: [
      "Capture exact error message, screenshot, app version, OS/browser, and reproduction steps",
      "Test in an incognito/clean profile or clear application cache/temp state as an immediate workaround",
      "Check known-issue notices and confirm whether multiple users are affected"
    ],
    L2: [
      "Inspect application logs, stack traces, recent releases, and API error codes around the incident timestamp",
      "Reproduce the issue in a non-production or diagnostic session and isolate failing module/endpoint",
      "Apply configuration hotfix, rollback bad client settings, or repair corrupted user/app data"
    ],
    L3: [
      "Analyze source-level stack trace/crash dump and patch the underlying code or memory/concurrency defect",
      "Review deployment diff, database query plans, and add regression tests before hotfix release"
    ]
  },
  "Network": {
    causes: [
      "DNS resolution failure, expired/misconfigured TLS certificate, or routing/firewall rule block",
      "VPN gateway saturation, ISP link packet loss, or VLAN/subnet ACL misconfiguration",
      "Load balancer health-check failure or upstream proxy timeout"
    ],
    L1: [
      "Verify whether issue affects a single user, a site/VLAN, or all users and confirm VPN/Wi-Fi state",
      "Collect client IP, DNS lookup (`nslookup`/`dig`), and basic reachability (`ping`/traceroute) output",
      "Guide user through VPN reconnect, DNS cache flush, or alternate network verification"
    ],
    L2: [
      "Check firewall/proxy deny logs, DNS records, TLS certificate validity, and VPN concentrator sessions",
      "Correlate incident timestamp with recent network/firewall changes or bandwidth spikes",
      "Test service reachability from internal jump hosts vs external endpoints"
    ],
    L3: [
      "Inspect core switch/router BGP/OSPF routes, NAT/gateway capacity, and WAF/edge proxy rules",
      "Remediate infrastructure routing, failover policy, or edge/DNS configuration and monitor packet loss"
    ]
  },
  "Hardware": {
    causes: [
      "Physical component degradation (battery, SSD, RAM, dock, NIC) or thermal throttling",
      "Outdated BIOS/UEFI/peripheral firmware or incompatible OS driver update",
      "Damaged cable, power adapter, port, or asset provisioning mismatch"
    ],
    L1: [
      "Verify power, cables, dock connections, and run built-in hardware diagnostics",
      "Record asset tag/serial number and check warranty/spare stock eligibility",
      "Issue loaner/replacement peripheral or arrange depot swap if hardware fault is confirmed"
    ],
    L2: [
      "Inspect OS event logs, SMART disk health, thermal metrics, and recent driver/firmware updates",
      "Roll back faulty driver or apply vendor-approved BIOS/firmware update package"
    ],
    L3: [
      "Evaluate fleet-wide hardware/driver compatibility defects and update golden OS image / MDM policy",
      "Coordinate vendor RMA escalation for recurring hardware batch failures"
    ]
  },
  "Security": {
    causes: [
      "Suspicious authentication attempt, phishing artifact, or compromised session/credential",
      "Endpoint protection quarantine/block triggered by anomalous process or policy violation",
      "Misconfigured security policy, exposed secret, or vulnerability alert requiring containment"
    ],
    L1: [
      "Immediately preserve indicators (sender, URL, timestamp, host) without forwarding live threats",
      "Confirm user account activity and initiate temporary password/session revocation if compromise is suspected",
      "Escalate confirmed security alerts promptly to L2/L3 security responders"
    ],
    L2: [
      "Inspect SIEM/EDR alerts, sign-in IP/geo anomalies, email headers, and active token sessions",
      "Isolate affected endpoint or block malicious sender/domain/IOC across mail and proxy controls"
    ],
    L3: [
      "Conduct forensic root-cause investigation, rotate affected secrets/keys, and patch exploited control",
      "Update detection rules, DLP/WAF policies, and publish post-incident hardening actions"
    ]
  },
  "Other": {
    causes: [
      "Uncategorized service misconfiguration or operational request requiring initial triage",
      "Dependency on third-party vendor, cross-team handoff, or missing procedural documentation"
    ],
    L1: [
      "Clarify expected vs actual behavior, affected users, and business urgency with requester",
      "Verify category, priority, and route to the appropriate L2/L3 specialist team if needed"
    ],
    L2: [
      "Reproduce reported behavior, inspect service logs/settings, and narrow down technical ownership",
      "Apply configuration fix or coordinate with vendor/engineering team"
    ],
    L3: [
      "Resolve deep infrastructure/platform dependency and document permanent runbook guidance"
    ]
  }
};

export function inferTier(ticket) {
  const explicit = String(ticket?.assigned_team_level || "").toUpperCase();
  if (TIERS.includes(explicit)) return explicit;
  const team = String(ticket?.assigned_team_name || ticket?.team || "").toUpperCase();
  if (team.includes("L3")) return "L3";
  if (team.includes("L2")) return "L2";
  return "L1";
}

export async function computeSourceHash(input) {
  const bytes = new TextEncoder().encode(JSON.stringify(input));
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function extractJsonObject(rawText) {
  const text = String(rawText || "").trim();
  if (!text) return null;
  const cleaned = text
    .replace(/^```json\s*/i, "")
    .replace(/^```\s*/i, "")
    .replace(/```\s*$/i, "")
    .trim();
  try {
    return JSON.parse(cleaned);
  } catch {
    const start = cleaned.indexOf("{");
    const end = cleaned.lastIndexOf("}");
    if (start !== -1 && end > start) {
      try {
        return JSON.parse(cleaned.slice(start, end + 1));
      } catch {
        return null;
      }
    }
    return null;
  }
}

function asStringArray(value, fallback = []) {
  if (!Array.isArray(value)) return fallback;
  const out = value.map((item) => String(item || "").trim()).filter(Boolean);
  return out.length ? out : fallback;
}

function getPlaybook(category) {
  return CATEGORY_PLAYBOOKS[category] || CATEGORY_PLAYBOOKS.Other;
}

export function buildTicketAiContext(ticket, comments = [], history = [], audience = "staff") {
  const tier = inferTier(ticket);
  const visibleComments = audience === "requester"
    ? comments.filter((c) => c.visibility === "public")
    : comments;

  return {
    ticket_no: ticket.ticket_no,
    type: ticket.type,
    subject: ticket.subject || ticket.ticket_no,
    description: ticket.description || "",
    category: ticket.category || "Other",
    priority: ticket.priority || "Medium",
    status: ticket.status || "New",
    impact: ticket.impact || "",
    urgency: ticket.urgency || "",
    change_type: ticket.change_type || "",
    risk: ticket.risk || "",
    approver: ticket.approver || "",
    root_cause: ticket.root_cause || "",
    related_incidents: ticket.related_incidents || "",
    resolution: ticket.resolution || "",
    assigned_tier: tier,
    assigned_team: ticket.assigned_team_name || ticket.team || `${tier} Service Desk`,
    assigned_technician: ticket.assigned_user_name || ticket.technician || "Unassigned",
    sla: ticket.sla || "",
    sla_response_due: ticket.sla_response_due || "",
    sla_resolution_due: ticket.sla_resolution_due || "",
    sla_breached_at: ticket.sla_breached_at || "",
    sla_paused_at: ticket.sla_paused_at || "",
    published_at: ticket.published_at || "",
    updated_at: ticket.updated_at || "",
    comments: visibleComments.slice(-15).map((c) => ({
      author: c.user_name || "User",
      visibility: c.visibility,
      body: c.body,
      created_at: c.created_at
    })),
    history: history.slice(0, 15).map((h) => ({
      action: h.action,
      details: h.details,
      created_by: h.created_by,
      created_at: h.created_at
    }))
  };
}

export function buildFallbackTicketOverview(ctx) {
  const pb = getPlaybook(ctx.category);
  const tier = ctx.assigned_tier || "L1";
  const typeLabel = ctx.type ? ctx.type.charAt(0).toUpperCase() + ctx.type.slice(1) : "Ticket";
  const breached = Boolean(ctx.sla_breached_at);
  const detailsSnippet = String(ctx.description || "").trim();
  const commentSnippet = ctx.comments?.length
    ? ` There are ${ctx.comments.length} comment(s); latest update: "${ctx.comments[ctx.comments.length - 1].body.slice(0, 140)}".`
    : "";

  const problemSummary = [
    `${typeLabel} ${ctx.ticket_no} ("${ctx.subject}") is currently ${ctx.status} at ${tier} (${ctx.assigned_team}) under category ${ctx.category} with ${ctx.priority} priority.`,
    detailsSnippet ? `Reported issue: ${detailsSnippet.slice(0, 320)}${detailsSnippet.length > 320 ? "..." : ""}` : "No detailed description has been added yet; L1 should confirm reproduction steps and scope with the requester.",
    ctx.root_cause ? `Recorded root cause note: ${ctx.root_cause}.` : "",
    commentSnippet
  ].filter(Boolean).join(" ");

  const slaRisk = breached
    ? `SLA BREACHED at ${ctx.sla_breached_at}. Immediate ${tier} attention and status update required.`
    : ctx.sla_paused_at
      ? `SLA timer is currently paused (status: ${ctx.status}). Resume or follow up once requester input arrives.`
      : ctx.sla_resolution_due
        ? `${ctx.priority} priority SLA active; target resolution due ${ctx.sla_resolution_due}.`
        : `${ctx.priority} priority ticket; monitor response and resolution targets.`;

  const tierFocusMap = {
    L1: "Validate symptoms, gather logs/screenshots, apply quick L1 workarounds, and escalate to L2 with reproduction context if unresolved.",
    L2: "Perform application/service diagnostics, analyze logs and recent changes, and implement configuration fix or escalate to L3 engineering.",
    L3: "Investigate deep infrastructure/code root cause, deploy permanent fix or architecture change, and prevent recurrence."
  };

  return {
    problem_summary: problemSummary,
    impact_and_urgency: [
      ctx.impact ? `Impact: ${ctx.impact}` : null,
      ctx.urgency ? `Urgency: ${ctx.urgency}` : null,
      ctx.risk ? `Change risk: ${ctx.risk}` : null,
      `Priority: ${ctx.priority}`
    ].filter(Boolean).join(" • "),
    current_tier: tier,
    current_tier_guidance: tierFocusMap[tier],
    probable_causes: ctx.root_cause ? [ctx.root_cause, ...pb.causes.slice(0, 2)] : pb.causes,
    tier_playbooks: {
      L1: {
        role_focus: "First-contact triage, scope validation, and known workarounds.",
        possible_solutions: pb.L1,
        escalation_trigger: "Escalate to L2 if standard workarounds fail, multiple users are impacted, or log/config inspection is required."
      },
      L2: {
        role_focus: "Deep technical troubleshooting, log analysis, and service/config remediation.",
        possible_solutions: pb.L2,
        escalation_trigger: "Escalate to L3 if a code defect, database/infrastructure outage, or core security remediation is needed."
      },
      L3: {
        role_focus: "Engineering root-cause fix, infrastructure remediation, and permanent prevention.",
        possible_solutions: pb.L3,
        prevention_note: "Document permanent resolution in Knowledge Base and link recurring incidents to a Problem record."
      }
    },
    recommended_solutions: [
      {
        title: `Immediate ${tier} Action Plan (${ctx.category})`,
        tier,
        confidence: detailsSnippet ? "High" : "Medium",
        steps: pb[tier] || pb.L1
      },
      ...(tier !== "L2" ? [{
        title: "L2 Technical Diagnostics",
        tier: "L2",
        confidence: "Medium",
        steps: pb.L2
      }] : []),
      ...(tier !== "L3" ? [{
        title: "L3 Engineering / Permanent Fix",
        tier: "L3",
        confidence: "Medium",
        steps: pb.L3
      }] : [])
    ],
    verification_steps: [
      "Confirm with the requester that the service/workflow works end-to-end.",
      "Record the root cause and applied resolution steps in the ticket before marking Resolved.",
      "Monitor for recurrence over the next 24 hours; link to a Problem ticket if repeated."
    ],
    sla_risk: slaRisk
  };
}

function normalizeTicketOverview(parsed, fallback) {
  if (!parsed || typeof parsed !== "object") return fallback;
  const currentTier = TIERS.includes(String(parsed.current_tier || "").toUpperCase())
    ? String(parsed.current_tier).toUpperCase()
    : fallback.current_tier;

  const rawPlaybooks = parsed.tier_playbooks && typeof parsed.tier_playbooks === "object"
    ? parsed.tier_playbooks
    : {};

  const normalizePlaybook = (lvl) => {
    const src = rawPlaybooks[lvl] && typeof rawPlaybooks[lvl] === "object" ? rawPlaybooks[lvl] : {};
    const fb = fallback.tier_playbooks[lvl];
    const base = {
      role_focus: String(src.role_focus || fb.role_focus).trim(),
      possible_solutions: asStringArray(src.possible_solutions, fb.possible_solutions)
    };
    if (lvl === "L3") {
      base.prevention_note = String(src.prevention_note || fb.prevention_note).trim();
    } else {
      base.escalation_trigger = String(src.escalation_trigger || fb.escalation_trigger).trim();
    }
    return base;
  };

  const rawSolutions = Array.isArray(parsed.recommended_solutions) ? parsed.recommended_solutions : [];
  const recommendedSolutions = rawSolutions
    .filter((s) => s && typeof s === "object")
    .map((s) => ({
      title: String(s.title || "Recommended solution").trim(),
      tier: TIERS.includes(String(s.tier || "").toUpperCase()) ? String(s.tier).toUpperCase() : currentTier,
      confidence: ["High", "Medium", "Low"].includes(s.confidence) ? s.confidence : "Medium",
      steps: asStringArray(s.steps, [])
    }))
    .filter((s) => s.steps.length > 0);

  return {
    problem_summary: String(parsed.problem_summary || fallback.problem_summary).trim(),
    impact_and_urgency: String(parsed.impact_and_urgency || fallback.impact_and_urgency).trim(),
    current_tier: currentTier,
    current_tier_guidance: String(parsed.current_tier_guidance || fallback.current_tier_guidance).trim(),
    probable_causes: asStringArray(parsed.probable_causes, fallback.probable_causes),
    tier_playbooks: {
      L1: normalizePlaybook("L1"),
      L2: normalizePlaybook("L2"),
      L3: normalizePlaybook("L3")
    },
    recommended_solutions: recommendedSolutions.length ? recommendedSolutions : fallback.recommended_solutions,
    verification_steps: asStringArray(parsed.verification_steps, fallback.verification_steps),
    sla_risk: String(parsed.sla_risk || fallback.sla_risk).trim()
  };
}

async function runWorkersAiJson(env, systemPrompt, userPrompt) {
  if (!env?.AI || typeof env.AI.run !== "function") {
    return { parsed: null, model: "rule-engine", source: "rule-engine" };
  }
  const models = [AI_PRIMARY_MODEL, AI_FALLBACK_MODEL];
  for (const model of models) {
    try {
      const result = await env.AI.run(model, {
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: userPrompt }
        ],
        max_tokens: 1400,
        temperature: 0.2
      });
      const responseVal = typeof result === "string"
        ? result
        : (result?.response ?? result?.result?.response ?? result);
      const parsed = (responseVal && typeof responseVal === "object" && !Array.isArray(responseVal))
        ? responseVal
        : extractJsonObject(responseVal);
      if (parsed) return { parsed, model, source: "workers-ai" };
    } catch (err) {
      console.error(JSON.stringify({ event: "workers_ai_error", model, error: String(err?.message || err) }));
    }
  }
  return { parsed: null, model: "rule-engine", source: "rule-engine" };
}

export async function generateTicketAiOverview(env, ctx) {
  const fallback = buildFallbackTicketOverview(ctx);
  const systemPrompt = [
    "You are an expert ITIL / ITSM Lead Architect supporting L1 Service Desk, L2 Application Support, and L3 Infrastructure & Engineering teams.",
    "Analyze the provided ITSM ticket (incident, request, change, or problem), its timeline, comments, SLA state, and assigned tier.",
    "Return ONLY valid JSON (no markdown fences) with this exact structure:",
    "{",
    '  "problem_summary": "Clear complete overview of what problem happened, symptoms, affected scope, and current status",',
    '  "impact_and_urgency": "Concise impact/urgency/priority summary",',
    '  "current_tier": "L1|L2|L3",',
    '  "current_tier_guidance": "Specific actionable guidance for the currently assigned tier",',
    '  "probable_causes": ["cause 1", "cause 2", "cause 3"],',
    '  "tier_playbooks": {',
    '    "L1": { "role_focus": "...", "possible_solutions": ["step 1", "step 2", "step 3"], "escalation_trigger": "..." },',
    '    "L2": { "role_focus": "...", "possible_solutions": ["step 1", "step 2", "step 3"], "escalation_trigger": "..." },',
    '    "L3": { "role_focus": "...", "possible_solutions": ["step 1", "step 2", "step 3"], "prevention_note": "..." }',
    "  },",
    '  "recommended_solutions": [',
    '    { "title": "...", "tier": "L1|L2|L3", "confidence": "High|Medium|Low", "steps": ["step 1", "step 2"] }',
    "  ],",
    '  "verification_steps": ["check 1", "check 2"],',
    '  "sla_risk": "SLA assessment and time-sensitivity guidance"',
    "}"
  ].join("\n");

  const userPrompt = `Analyze this ITSM ticket and produce the L1/L2/L3 AI Overview JSON:\n${JSON.stringify(ctx)}`;
  const ai = await runWorkersAiJson(env, systemPrompt, userPrompt);
  const overview = normalizeTicketOverview(ai.parsed, fallback);
  return { overview, model: ai.model, source: ai.source };
}

export function sanitizeOverviewForRequester(overview) {
  return {
    problem_summary: overview.problem_summary,
    impact_and_urgency: overview.impact_and_urgency,
    current_tier: overview.current_tier,
    current_tier_guidance: "Your ticket is actively handled by our support team. Below are safe self-service checks you can try while waiting.",
    probable_causes: overview.probable_causes.slice(0, 2),
    tier_playbooks: {
      L1: {
        role_focus: "Self-service & L1 triage checks",
        possible_solutions: overview.tier_playbooks?.L1?.possible_solutions || [],
        escalation_trigger: "Handled automatically by the service desk if deeper investigation is needed."
      }
    },
    recommended_solutions: (overview.recommended_solutions || []).filter((s) => s.tier === "L1").slice(0, 1),
    verification_steps: overview.verification_steps,
    sla_risk: overview.sla_risk
  };
}

export function buildFallbackQueueOverview(tickets, levelFilter = "ALL") {
  const active = tickets.filter((t) => !["Resolved", "Closed", "Cancelled"].includes(t.status));
  const counts = { total: tickets.length, active: active.length, L1: 0, L2: 0, L3: 0, breached: 0, highPriority: 0 };
  const byCategory = {};
  const byType = {};

  for (const t of tickets) {
    const tier = inferTier(t);
    if (!["Resolved", "Closed", "Cancelled"].includes(t.status)) {
      counts[tier] = (counts[tier] || 0) + 1;
      if (t.sla_breached_at) counts.breached += 1;
      if (["High", "Critical"].includes(t.priority)) counts.highPriority += 1;
    }
    const cat = t.category || "Other";
    byCategory[cat] = (byCategory[cat] || 0) + 1;
    byType[t.type] = (byType[t.type] || 0) + 1;
  }

  const topCategories = Object.entries(byCategory)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([name, n]) => `${name} (${n})`);

  const scopeLabel = levelFilter === "ALL" ? "all L1, L2, and L3 queues" : `${levelFilter} queue`;
  const executiveSummary = tickets.length
    ? `Across ${scopeLabel}, there are ${counts.active} active ticket(s) out of ${counts.total} total (${counts.L1} at L1, ${counts.L2} at L2, ${counts.L3} at L3). Top categories: ${topCategories.join(", ") || "General"}. ${counts.breached ? `${counts.breached} ticket(s) have breached SLA and require immediate action.` : "No active SLA breaches detected."}`
    : `No tickets are currently raised in ${scopeLabel}. New incidents, requests, changes, and problems will appear here with automated L1/L2/L3 diagnostics.`;

  const tierSummary = (lvl) => {
    const tierTickets = active.filter((t) => inferTier(t) === lvl);
    const cats = [...new Set(tierTickets.map((t) => t.category || "Other"))];
    const mainCat = cats[0] || "Software";
    const pb = getPlaybook(mainCat);
    return {
      active_count: tierTickets.length,
      headline: tierTickets.length
        ? `${tierTickets.length} active item(s): ${tierTickets.slice(0, 3).map((t) => `${t.ticket_no} (${t.subject || t.category})`).join("; ")}`
        : `Queue clear — no open tickets assigned to ${lvl}.`,
      recommended_solutions: pb[lvl] || pb.L1
    };
  };

  return {
    scope: levelFilter,
    counts,
    executive_summary: executiveSummary,
    top_patterns: topCategories.length
      ? topCategories.map((c) => `Active ticket concentration in ${c}`)
      : ["No recurring incident clusters yet"],
    tier_summaries: {
      L1: tierSummary("L1"),
      L2: tierSummary("L2"),
      L3: tierSummary("L3")
    },
    priority_actions: active
      .slice(0, 5)
      .map((t) => ({
        ticket_no: t.ticket_no,
        tier: inferTier(t),
        priority: t.priority || "Medium",
        problem: t.subject || t.description?.slice(0, 80) || t.ticket_no,
        next_step: (getPlaybook(t.category || "Other")[inferTier(t)] || [])[0] || "Review details and triage"
      }))
  };
}

export async function generateQueueAiOverview(env, tickets, levelFilter = "ALL") {
  const fallback = buildFallbackQueueOverview(tickets, levelFilter);
  if (!tickets.length) {
    return { overview: fallback, model: "rule-engine", source: "rule-engine" };
  }

  const compactTickets = tickets.slice(0, 30).map((t) => ({
    ticket_no: t.ticket_no,
    type: t.type,
    subject: t.subject || t.ticket_no,
    description: String(t.description || "").slice(0, 240),
    category: t.category || "Other",
    priority: t.priority || "Medium",
    status: t.status || "New",
    tier: inferTier(t),
    sla_breached: Boolean(t.sla_breached_at),
    root_cause: t.root_cause || ""
  }));

  const systemPrompt = [
    "You are an ITSM Operations Director synthesizing L1, L2, and L3 support queues.",
    "Summarize what problems have happened across the raised tickets and recommend concrete solutions per tier.",
    "Return ONLY valid JSON (no markdown fences) matching:",
    "{",
    '  "executive_summary": "Overall operational overview of problems across L1/L2/L3",',
    '  "top_patterns": ["pattern 1", "pattern 2"],',
    '  "tier_summaries": {',
    '    "L1": { "headline": "...", "recommended_solutions": ["...", "..."] },',
    '    "L2": { "headline": "...", "recommended_solutions": ["...", "..."] },',
    '    "L3": { "headline": "...", "recommended_solutions": ["...", "..."] }',
    "  },",
    '  "priority_actions": [',
    '    { "ticket_no": "INC-...", "tier": "L1|L2|L3", "priority": "...", "problem": "...", "next_step": "..." }',
    "  ]",
    "}"
  ].join("\n");

  const userPrompt = `Queue filter: ${levelFilter}\nCounts: ${JSON.stringify(fallback.counts)}\nTickets:\n${JSON.stringify(compactTickets)}`;
  const ai = await runWorkersAiJson(env, systemPrompt, userPrompt);
  if (!ai.parsed || typeof ai.parsed !== "object") {
    return { overview: fallback, model: ai.model, source: ai.source };
  }

  const p = ai.parsed;
  const ts = p.tier_summaries && typeof p.tier_summaries === "object" ? p.tier_summaries : {};
  const normTier = (lvl) => ({
    active_count: fallback.tier_summaries[lvl].active_count,
    headline: String(ts[lvl]?.headline || fallback.tier_summaries[lvl].headline).trim(),
    recommended_solutions: asStringArray(ts[lvl]?.recommended_solutions, fallback.tier_summaries[lvl].recommended_solutions)
  });

  const actions = Array.isArray(p.priority_actions)
    ? p.priority_actions
        .filter((a) => a && typeof a === "object" && a.ticket_no)
        .map((a) => ({
          ticket_no: String(a.ticket_no),
          tier: TIERS.includes(String(a.tier || "").toUpperCase()) ? String(a.tier).toUpperCase() : "L1",
          priority: String(a.priority || "Medium"),
          problem: String(a.problem || "").trim(),
          next_step: String(a.next_step || "").trim()
        }))
        .filter((a) => a.problem && a.next_step)
    : [];

  return {
    overview: {
      scope: levelFilter,
      counts: fallback.counts,
      executive_summary: String(p.executive_summary || fallback.executive_summary).trim(),
      top_patterns: asStringArray(p.top_patterns, fallback.top_patterns),
      tier_summaries: {
        L1: normTier("L1"),
        L2: normTier("L2"),
        L3: normTier("L3")
      },
      priority_actions: actions.length ? actions : fallback.priority_actions
    },
    model: ai.model,
    source: ai.source
  };
}
