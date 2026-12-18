const state = {
  currentPage: "home",
  user: null,
  tickets: [],
  organizations: [],
  users: [],
  teams: [],
  notifications: [],
  aiOverview: {
    level: "ALL",
    type: "",
    data: null,
    loading: false,
    error: "",
    selectedTicketId: null
  },
  ticketAiCache: {}
};

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function inferTicketTier(t) {
  const explicit = String(t?.assigned_team_level || "").toUpperCase();
  if (["L1", "L2", "L3"].includes(explicit)) return explicit;
  const team = String(t?.team || t?.assigned_team_name || "").toUpperCase();
  if (team.includes("L3")) return "L3";
  if (team.includes("L2")) return "L2";
  return "L1";
}

async function apiFetch(path, options = {}) {
  const opts = { credentials: "include", ...options, headers: { "content-type": "application/json", ...(options.headers || {}) } };
  const response = await fetch(path, opts);
  let data = {};
  try { data = await response.json(); } catch {}
  if (!response.ok) throw new Error(data.error || `Request failed (${response.status})`);
  return data;
}

function mapTicket(t){
  return {
    ...t, id:t.ticket_no, dbId:t.id, subject:t.subject || t.description?.split('\n')[0] || t.ticket_no,
    type:t.type === "request" ? "Request" : t.type === "incident" ? "Incident" : t.type === "change" ? "Change" : "Problem",
    published:t.published_at, updated:t.updated_at, team:t.assigned_team_name || t.team, technician:t.assigned_user_name || t.technician, changeType:t.change_type, plannedStart:t.planned_start, plannedEnd:t.planned_end,
    rootCause:t.root_cause, relatedIncidents:t.related_incidents
  };
}

async function loadTickets(){
  const data=await apiFetch('/api/tickets');
  state.tickets=data.tickets.map(t=>({
    ...mapTicket(t),
    subject:t.subject || t.description?.split('\n')[0] || t.ticket_no
  }));
}

const pages = {
  home: {
    title:"Home",
    html: ()=>`
      <div class="page-head">
        <div><h1>Good to see you 👋</h1><p>Here is the latest overview of your IT service desk.</p></div>
        <div class="head-actions"><button class="secondary-btn" data-page-jump="aiOverview">✦ AI Overview</button><button class="secondary-btn" data-page-jump="knowledge">Browse knowledge</button><button class="primary-btn" data-page-jump="request">+ New request</button></div>
      </div>
      <div class="stats">
        <div class="stat-card"><div class="stat-top">Open requests <span class="mini-icon">▣</span></div><div class="stat-value">24</div><div class="stat-change">↑ 8% from last week</div></div>
        <div class="stat-card"><div class="stat-top">Active incidents <span class="mini-icon">!</span></div><div class="stat-value">07</div><div class="stat-change">↓ 12% from last week</div></div>
        <div class="stat-card"><div class="stat-top">Pending changes <span class="mini-icon">↻</span></div><div class="stat-value">05</div><div class="stat-change">2 awaiting approval</div></div>
        <div class="stat-card"><div class="stat-top">SLA compliance <span class="mini-icon">✓</span></div><div class="stat-value">96.4%</div><div class="stat-change">↑ 2.1% this month</div></div>
      </div>
      <div class="grid-2">
        <div class="card">
          <div class="card-head"><h3>Recent activity</h3><a data-page-jump="aiOverview">✦ AI Overview</a></div>
          <div class="table-wrap"><table class="table"><thead><tr><th>ID</th><th>Subject</th><th>Type</th><th>Status</th><th>Published</th><th>Assigned team</th><th>Updated</th><th></th></tr></thead>
          <tbody>${state.tickets.map(t=>`<tr><td><span class="ticket-id">${t.id}</span></td><td>${t.subject}</td><td>${t.type}</td><td>${badge(t.status)}</td><td>${formatPublished(t.published)}</td><td>${teamBadge(t.team)}</td><td>${t.updated}</td><td><button class="text-button" onclick="openTicketAiFromHome('${t.id}',${t.dbId})">✦ AI</button></td></tr>`).join("")}</tbody></table></div>
        </div>
        <div class="card">
          <div class="card-head"><h3>Quick actions</h3></div>
          <div class="quick-grid">
            <button class="quick-action" data-page-jump="aiOverview"><b>✦ AI Overview</b><span>L1, L2 & L3 problem summary and solutions</span></button>
            <button class="quick-action" data-page-jump="request"><b>Submit a request</b><span>Access, hardware, software & more</span></button>
            <button class="quick-action" data-page-jump="incident"><b>Report an incident</b><span>Something is broken or unavailable</span></button>
            <button class="quick-action" data-page-jump="change"><b>Request a change</b><span>Plan a controlled service change</span></button>
          </div>
          <div class="section-title">Latest updates</div>
          <div class="activity">
            <div class="activity-item"><span class="activity-dot"></span><div><strong>Maintenance window scheduled</strong><small>Saturday, 23:00–01:00</small></div></div>
            <div class="activity-item"><span class="activity-dot"></span><div><strong>Knowledge base updated</strong><small>12 new troubleshooting articles</small></div></div>
            <div class="activity-item"><span class="activity-dot"></span><div><strong>Service desk hours</strong><small>Monday–Friday, 09:00–18:00</small></div></div>
          </div>
        </div>
      </div>`
  },
  aiOverview: {title:"AI Overview", html: ()=>aiOverviewPage()},
  request: {title:"Requests", html: ()=>ticketPage("Service requests","Track access, hardware, software and general service requests.")},
  incident: {title:"Incidents", html: ()=>ticketPage("Incidents","Report and track interruptions or degradation of IT services.")},
  change: {title:"Changes", html: ()=>changePage()},
  problem: {title:"Problems", html: ()=>problemPage()},
  knowledge: {title:"Knowledge", html: ()=>knowledgePage()},
  assets: {title:"Assets", html: ()=>assetsPage()},
  reports: {title:"Reports", html: ()=>reportsPage()},
  enquiry: {title:"Enquiry", html: ()=>enquiryPage()},
  admin: {title:"Administration", html: ()=>adminPage()}
};


async function loadOrganizations(){
  const data=await apiFetch('/api/organizations');
  state.organizations=data.organizations||[];
}
async function loadUsers(orgId=''){
  const path=orgId ? `/api/users?organization_id=${encodeURIComponent(orgId)}` : '/api/users';
  const data=await apiFetch(path); state.users=data.users||[];
}
async function loadTeams(orgId=''){
  const path=orgId ? `/api/teams?organization_id=${encodeURIComponent(orgId)}` : '/api/teams';
  const data=await apiFetch(path); state.teams=data.teams||[];
}
function teamOptions(selected=''){
  return state.teams.map(t=>`<option value="${t.id}" ${String(t.id)===String(selected)?'selected':''}>${t.name} (${t.level})</option>`).join('') || '<option value="">No teams available</option>';
}
function technicianOptions(teamId=''){
  const list=state.users.filter(u=>u.active && (!teamId || String(u.team_id)===String(teamId)) && ['agent','org_manager'].includes(u.role));
  return '<option value="">Unassigned</option>'+list.map(u=>`<option value="${u.id}">${u.name}${u.team?' • '+u.team:''}</option>`).join('');
}
function adminPage(){
  const canCreateOrg=state.user?.role==='super_admin';
  return `<div class="page-head"><div><h1>Administration</h1><p>Manage organizations and the people who use JZD ITSM.</p></div></div>
  <div class="stats">
    <div class="stat-card"><div class="stat-top">Organizations</div><div class="stat-value">${state.organizations.length}</div><div class="stat-change">Tenant environments</div></div>
    <div class="stat-card"><div class="stat-top">Users</div><div class="stat-value">${state.users.length}</div><div class="stat-change">Accounts in scope</div></div>
    <div class="stat-card"><div class="stat-top">Your role</div><div class="stat-value" style="font-size:24px">${state.user?.role==='super_admin'?'SUPER ADMIN':state.user?.role==='org_manager'?'MANAGER':'AGENT'}</div><div class="stat-change">${state.user?.organization_name||'Platform'}</div></div>
  </div>
  ${canCreateOrg?`<div class="card form-card"><div class="card-head"><h3>Create organization</h3></div><form id="orgForm" class="form-grid"><div class="field"><label>Organization name<input name="name" required placeholder="Acme Corporation"></label></div><div class="field"><label>Slug<input name="slug" placeholder="acme"></label></div><div class="form-actions full-field"><button class="primary-btn" type="submit">Create organization</button></div></form></div>`:''}
  <div class="card"><div class="card-head"><h3>${canCreateOrg?'Organizations':'Your organization'}</h3></div><div class="table-wrap"><table class="table"><thead><tr><th>Organization</th><th>Status</th><th>Users</th><th>Tickets</th><th></th></tr></thead><tbody>${state.organizations.map(o=>`<tr><td><strong>${o.name}</strong><br><small>${o.slug}</small></td><td>${badge(o.status)}</td><td>${o.user_count||0}</td><td>${o.ticket_count||0}</td><td>${canCreateOrg?`<button class="text-button" onclick="manageOrg(${o.id})">Manage</button>`:''}</td></tr>`).join('')||'<tr><td colspan="5" class="empty-cell">No organizations found.</td></tr>'}</tbody></table></div></div>
  <div id="adminOrgDetail"></div>`;
}
async function manageOrg(orgId){
  try{
    await loadUsers(orgId);
    const org=state.organizations.find(x=>x.id===orgId);
    const target=document.getElementById('adminOrgDetail');
    await loadTeams(orgId);
    target.innerHTML=`<div class="card" style="margin-top:18px"><div class="card-head"><h3>${org?.name||'Organization'} workspace</h3><button class="text-button" onclick="document.getElementById('adminOrgDetail').innerHTML=''">Close</button></div>
    <div class="notice">Teams are isolated inside this organization. Users from another company cannot be assigned to these teams.</div>
    <div class="table-wrap"><table class="table"><thead><tr><th>Team</th><th>Level</th><th></th></tr></thead><tbody>${state.teams.map(t=>`<tr><td>${t.name}</td><td>${t.level}</td><td><button class="text-button" onclick="deleteTeam(${t.id},${orgId})">Delete</button></td></tr>`).join('')}</tbody></table></div>
    <form id="newTeamForm" class="form-grid" style="margin-top:14px"><div class="field"><label>New team<input name="name" required placeholder="e.g. Network Operations"></label></div><div class="field"><label>Support level<select name="level"><option>L1</option><option>L2</option><option>L3</option></select></label></div><div class="form-actions full-field"><button class="secondary-btn" type="submit">Add team</button></div></form>
    <hr style="border:0;border-top:1px solid var(--line);margin:22px 0"><div class="card-head"><h3>Users</h3></div><form id="newUserForm" class="form-grid"><div class="field"><label>Name<input name="name" required></label></div><div class="field"><label>Email<input name="email" type="email" required></label></div><div class="field"><label>Password<input name="password" type="password" minlength="10" required></label></div><div class="field"><label>Role<select name="role"><option value="org_manager">Manager</option><option value="agent">Agent</option><option value="requester">Requester</option></select></label></div><div class="field"><label>Support team<select name="team_id"><option value="">No team (manager/requester)</option>${state.teams.map(t=>`<option value="${t.id}">${t.name} (${t.level})</option>`).join('')}</select></label></div><div class="form-actions full-field"><button class="primary-btn" type="submit">Create user</button></div></form><div class="table-wrap" style="margin-top:18px"><table class="table"><thead><tr><th>Name</th><th>Email</th><th>Role</th><th>Active</th><th>Team</th></tr></thead><tbody>${state.users.map(u=>`<tr><td>${u.name}</td><td>${u.email}</td><td>${u.role}</td><td>${u.active?'Yes':'No'}</td><td>${u.role==='agent'?`<select onchange="updateUserTeam(${u.id},${orgId},this.value)"><option value="">Unassigned</option>${state.teams.map(t=>`<option value="${t.id}" ${String(t.id)===String(u.team_id)?'selected':''}>${t.name} (${t.level})</option>`).join('')}</select>`:(u.team||'—')}</td></tr>`).join('')||'<tr><td colspan="5" class="empty-cell">No users yet.</td></tr>'}</tbody></table></div></div>`;
    document.getElementById('newTeamForm').addEventListener('submit',async e=>{
      e.preventDefault(); const fd=new FormData(e.target);
      try{await apiFetch('/api/teams',{method:'POST',body:JSON.stringify({organization_id:orgId,name:fd.get('name'),level:fd.get('level')})}); showToast('Team created'); await manageOrg(orgId);}
      catch(err){showToast(err.message)}
    });
    document.getElementById('newUserForm').addEventListener('submit',async e=>{
      e.preventDefault(); const fd=new FormData(e.target);
      try{await apiFetch('/api/users',{method:'POST',body:JSON.stringify({organization_id:orgId,name:fd.get('name'),email:fd.get('email'),password:fd.get('password'),role:fd.get('role'),team_id:fd.get('team_id')||null})}); showToast('User created'); await manageOrg(orgId); await loadOrganizations();}
      catch(err){showToast(err.message)}
    });
    target.scrollIntoView({behavior:'smooth',block:'start'});
  }catch(err){showToast(err.message)}
}


async function updateUserTeam(userId,orgId,teamId){
  try{await apiFetch(`/api/users/${userId}`,{method:'PATCH',body:JSON.stringify({team_id:teamId?Number(teamId):null})});showToast('Agent team updated');await manageOrg(orgId)}catch(err){showToast(err.message);await manageOrg(orgId)}
}

async function deleteTeam(id,orgId){
  if(!confirm('Delete this team?')) return;
  try{await apiFetch(`/api/teams/${id}`,{method:'DELETE'});showToast('Team deleted');await manageOrg(orgId);}catch(err){showToast(err.message)}
}

function badge(status){
  const cls = status.toLowerCase().includes("progress") ? "progress" :
              status.toLowerCase().includes("resolved") ? "resolved" :
              status.toLowerCase().includes("approved") ? "approved" :
              status.toLowerCase().includes("critical") ? "critical" : "open";
  return `<span class="badge ${cls}">${status}</span>`;
}

function formatPublished(value){
  if(!value) return "—";
  const d=new Date(value);
  return Number.isNaN(d.getTime()) ? value : d.toLocaleString([], {day:"2-digit", month:"short", year:"numeric", hour:"2-digit", minute:"2-digit"});
}
function teamBadge(team){
  return `<span class="team-badge">${team||"L1 Service Desk"}</span>`;
}

function ticketPage(title, desc){
  const wantedType=title==="Requests"?"Request":title==="Incidents"?"Incident":title==="Changes"?"Change":"Problem";
  const rows = state.tickets.filter(t=>t.type===wantedType).map(t=>`<tr>
    <td><span class="ticket-id">${t.id}</span></td><td>${t.subject}</td>
    <td>${t.requester||state.user?.name||"Portal User"}</td><td>${t.priority||"Medium"}</td>
    <td>${badge(t.status||"Open")}</td><td>${formatPublished(t.published)}</td>
    <td>${teamBadge(t.team)}</td><td>${t.technician||"Unassigned"}</td><td>${t.sla||"8 hours"}</td>
    <td><button class="text-button" onclick="viewTicket('${t.id}')">View</button> · <button class="text-button" onclick="viewTicket('${t.id}',{focusAi:true})">✦ AI</button></td></tr>`).join("");
  return `
    <div class="page-head"><div><h1>${title}</h1><p>${desc}</p></div><div class="head-actions"><button class="primary-btn" onclick="openTicketForm('${wantedType}')">+ New ${wantedType.toLowerCase()}</button></div></div>
    <div class="card">
      <div class="search-row"><input id="ticketSearch" placeholder="Search ${title.toLowerCase()}..." oninput="filterTable()" /><select id="statusFilter" onchange="filterTable()"><option value="">All statuses</option><option>Open</option><option>In progress</option><option>Pending</option><option>Resolved</option><option>Approved</option><option>Rejected</option></select></div>
      <div class="table-wrap"><table class="table" id="ticketTable"><thead><tr><th>ID</th><th>Subject</th><th>Requester</th><th>Priority</th><th>Status</th><th>Published</th><th>Team</th><th>Technician</th><th>SLA</th><th></th></tr></thead><tbody>${rows || `<tr><td colspan="10" class="empty-cell">No ${title.toLowerCase()} published yet.</td></tr>`}</tbody></table></div>
    </div><div id="inlineForm"></div><div id="ticketDetail"></div>`;
}

function changePage(){
  const changes=state.tickets.filter(t=>t.type==="Change");
  const rows=changes.map(t=>`<tr><td class="ticket-id">${t.id}</td><td>${t.subject}</td><td>${t.changeType||"Normal"}</td><td>${t.risk||"Medium"}</td><td>${t.approver||"Pending"}</td><td>${teamBadge(t.team)}</td><td>${formatPublished(t.published)}</td><td>${t.plannedStart||"Not set"}</td><td>${t.plannedEnd||"Not set"}</td><td>${badge(t.status)}</td><td><button class="text-button" onclick="viewTicket('${t.id}')">View</button> · <button class="text-button" onclick="viewTicket('${t.id}',{focusAi:true})">✦ AI</button></td></tr>`).join("");
  return `<div class="page-head"><div><h1>Change management</h1><p>Plan, assess, approve and track controlled changes to IT services.</p></div><button class="primary-btn" onclick="openTicketForm('Change')">+ New change</button></div>
  <div class="notice">Every change is published with a date/time and routed to an L1, L2 or L3 team. Risk, approver and planned start/end are captured for change control.</div>
  <div class="card"><div class="table-wrap"><table class="table"><thead><tr><th>ID</th><th>Subject</th><th>Type</th><th>Risk</th><th>Approver</th><th>Team</th><th>Published</th><th>Start</th><th>End</th><th>Status</th><th></th></tr></thead><tbody>${rows||'<tr><td colspan="11" class="empty-cell">No changes published yet.</td></tr>'}</tbody></table></div></div><div id="inlineForm"></div><div id="ticketDetail"></div>`;
}

function problemPage(){
  const problems=state.tickets.filter(t=>t.type==="Problem");
  const rows=problems.map(t=>`<tr><td class="ticket-id">${t.id}</td><td>${t.subject}</td><td>${t.rootCause||t.category||"Not identified"}</td><td>${t.relatedIncidents||"None"}</td><td>${teamBadge(t.team)}</td><td>${formatPublished(t.published)}</td><td>${badge(t.status)}</td><td><button class="text-button" onclick="viewTicket('${t.id}')">View</button> · <button class="text-button" onclick="viewTicket('${t.id}',{focusAi:true})">✦ AI</button></td></tr>`).join("");
  return `<div class="page-head"><div><h1>Problems</h1><p>Identify root causes and prevent recurring incidents.</p></div><button class="primary-btn" onclick="openTicketForm('Problem')">+ New problem</button></div><div class="card"><div class="table-wrap"><table class="table"><thead><tr><th>ID</th><th>Problem</th><th>Root cause</th><th>Related incidents</th><th>Team</th><th>Published</th><th>Status</th><th></th></tr></thead><tbody>${rows || '<tr><td colspan="8" class="empty-cell">No problems published yet.</td></tr>'}</tbody></table></div></div><div id="inlineForm"></div><div id="ticketDetail"></div>`;
}

function knowledgePage(){return `<div class="page-head"><div><h1>Knowledge base</h1><p>Self-service answers and internal IT support documentation.</p></div><button class="secondary-btn" onclick="showToast('Knowledge article editor opened')">+ New article</button></div><div class="card"><div class="search-row"><input placeholder="Search articles..." oninput="searchKnowledge(this.value)" /></div><div id="knowledgeList">${knowledgeItems()}</div></div>`}
function knowledgeItems(){return `<div class="quick-grid" id="knowledgeGrid">
${["How to reset your company password","VPN troubleshooting guide","Requesting new hardware","Email setup on mobile","Wi-Fi troubleshooting","Software installation policy","Working remotely securely","Report a phishing email"].map((x,i)=>`<button class="quick-action knowledge-item" data-name="${x.toLowerCase()}" onclick="showToast('Opening article: ${x}')"><b>${x}</b><span>Article ${100+i} · Updated recently</span></button>`).join("")}</div>`}

function assetsPage(){return `<div class="page-head"><div><h1>Assets</h1><p>View devices and configuration items assigned to your organisation.</p></div><button class="secondary-btn" onclick="showToast('Asset request started')">Request an asset</button></div><div class="card"><div class="table-wrap"><table class="table"><thead><tr><th>Asset ID</th><th>Device</th><th>Category</th><th>Assigned to</th><th>Status</th></tr></thead><tbody>
<tr><td class="ticket-id">AST-10042</td><td>Business Laptop 14</td><td>Hardware</td><td>Portal User</td><td>${badge("Open")}</td></tr>
<tr><td class="ticket-id">AST-10051</td><td>27" Monitor</td><td>Hardware</td><td>Portal User</td><td>${badge("Resolved")}</td></tr>
<tr><td class="ticket-id">AST-20011</td><td>Microsoft 365</td><td>Software</td><td>Portal User</td><td>${badge("Approved")}</td></tr>
</tbody></table></div></div>`}

function reportsPage(){return `<div class="page-head"><div><h1>Reports</h1><p>High-level service desk performance at a glance.</p></div><button class="secondary-btn" onclick="showToast('Report export prepared')">Export report</button></div><div class="stats"><div class="stat-card"><div class="stat-top">Tickets this month</div><div class="stat-value">182</div><div class="stat-change">↑ 14% volume</div></div><div class="stat-card"><div class="stat-top">First response</div><div class="stat-value">38m</div><div class="stat-change">↓ 11m improvement</div></div><div class="stat-card"><div class="stat-top">Resolution time</div><div class="stat-value">6.8h</div><div class="stat-change">↓ 0.9h improvement</div></div><div class="stat-card"><div class="stat-top">CSAT</div><div class="stat-value">4.7/5</div><div class="stat-change">↑ 0.2 this month</div></div></div><div class="grid-2"><div class="card"><div class="card-head"><h3>Service performance</h3></div><div class="kpi-line"><span>Requests within SLA</span><b>96%</b></div><div class="progress"><span style="width:96%"></span></div><div class="kpi-line"><span>Incidents within SLA</span><b>91%</b></div><div class="progress"><span style="width:91%"></span></div><div class="kpi-line"><span>Change success rate</span><b>98%</b></div><div class="progress"><span style="width:98%"></span></div></div><div class="card"><div class="card-head"><h3>Top categories</h3></div><div class="activity"><div class="activity-item"><span class="activity-dot"></span><div><strong>Access & permissions</strong><small>31% of tickets</small></div></div><div class="activity-item"><span class="activity-dot"></span><div><strong>Hardware</strong><small>24% of tickets</small></div></div><div class="activity-item"><span class="activity-dot"></span><div><strong>Software</strong><small>18% of tickets</small></div></div><div class="activity-item"><span class="activity-dot"></span><div><strong>Network</strong><small>13% of tickets</small></div></div></div></div></div>`}

function enquiryPage(){return `<div class="page-head"><div><h1>Enquiry</h1><p>Send a question to the JZD Technologies service desk.</p></div></div><div class="card form-card"><div class="notice">For urgent outages, use the Incident tab instead of an enquiry so the issue can follow the correct priority and SLA process.</div><form id="enquiryForm" class="form-grid"><div class="field"><label>Name<input name="name" value="${state.user?.name||""}" required /></label></div><div class="field"><label>Email<input type="email" name="email" value="${state.user?.email||""}" required /></label></div><div class="field"><label>Enquiry type<select name="type"><option>General question</option><option>Service information</option><option>Access question</option><option>Billing / commercial</option><option>Other</option></select></label></div><div class="field"><label>Preferred response<select name="response"><option>Email</option><option>Phone</option></select></label></div><div class="field full-field"><label>Subject<input name="subject" placeholder="What can we help with?" required /></label></div><div class="field full-field"><label>Message<textarea name="message" placeholder="Describe your enquiry..." required></textarea></label></div><div class="form-actions full-field"><button type="reset" class="secondary-btn">Clear</button><button type="submit" class="primary-btn">Send enquiry</button></div></form></div>`}

function openTicketForm(type){
  const target=document.getElementById("inlineForm"); if(!target)return;
  const isRequest=type==="Request", isIncident=type==="Incident", isChange=type==="Change", isProblem=type==="Problem";
  const canAssign=['super_admin','org_manager'].includes(state.user?.role);
  const l1Team=state.teams.find(t=>t.level==='L1');
  const teamField=canAssign?`<div class="field"><label>Assigned team<select name="assigned_team_id" id="ticketTeam">${teamOptions()}</select></label></div>`:`<div class="field"><label>Routing<input disabled value="${l1Team?`Automatically routed to ${l1Team.name}`:'Automatically routed to your L1 Service Desk'}"></label></div>`;
  const base=`<div class="field"><label>Subject<input name="subject" required placeholder="Short description" /></label></div>
  <div class="field"><label>Requester<input name="requester" value="${state.user?.name||"Portal User"}" ${state.user?.role==='requester'?'readonly':''} required /></label></div>
  <div class="field"><label>Category<select name="category"><option>Access & permissions</option><option>Hardware</option><option>Software</option><option>Network</option><option>Security</option><option>Other</option></select></label></div>
  <div class="field"><label>Priority<select name="priority"><option>Low</option><option selected>Medium</option><option>High</option><option>Critical</option></select></label></div>${teamField}`;
  let extra="";
  if(isIncident) extra=`<div class="field"><label>Impact<select name="impact"><option>Low</option><option selected>Medium</option><option>High</option><option>Major</option></select></label></div><div class="field"><label>Urgency<select name="urgency"><option>Low</option><option selected>Medium</option><option>High</option><option>Critical</option></select></label></div>`;
  if(isChange) extra=`<div class="field"><label>Change type<select name="changeType"><option>Standard</option><option selected>Normal</option><option>Emergency</option></select></label></div><div class="field"><label>Risk<select name="risk"><option>Low</option><option selected>Medium</option><option>High</option><option>Critical</option></select></label></div><div class="field"><label>Approver<input name="approver" placeholder="Approver name / team" /></label></div><div class="field"><label>Planned start<input name="plannedStart" type="datetime-local" /></label></div><div class="field"><label>Planned end<input name="plannedEnd" type="datetime-local" /></label></div>`;
  if(isProblem) extra=`<div class="field"><label>Root cause<input name="rootCause" placeholder="Known or suspected root cause" /></label></div><div class="field"><label>Related incidents<input name="relatedIncidents" placeholder="e.g. INC-2084, INC-2091" /></label></div>`;
  if(isRequest) extra=`<div class="field"><label>Request type<select name="requestType"><option>Service request</option><option>Access request</option><option>Hardware request</option><option>Software request</option></select></label></div>`;
  target.innerHTML=`<div class="card form-card" style="margin-top:18px"><div class="card-head"><h3>New ${type.toLowerCase()}</h3><button class="text-button" onclick="document.getElementById('inlineForm').innerHTML=''">Close</button></div><form id="ticketForm" class="form-grid">${base}${extra}<div class="field full-field"><label>Description / details<textarea name="description" required placeholder="Provide the details needed by the service desk..."></textarea></label></div><div class="field full-field"><label>Comments / history note<textarea name="comments" placeholder="Initial comments or handover notes..."></textarea></div><div class="form-actions full-field"><button type="button" class="secondary-btn" onclick="document.getElementById('inlineForm').innerHTML=''">Cancel</button><button class="primary-btn" type="submit">Publish ${type.toLowerCase()}</button></div></form></div>`;
  document.getElementById("ticketForm").addEventListener("submit",async e=>{
    e.preventDefault(); const fd=new FormData(e.target); const teamId=fd.get("assigned_team_id")||"";
    const payload={type:type.toLowerCase(),subject:fd.get("subject"),requester:fd.get("requester"),category:fd.get("category")||"Other",priority:fd.get("priority")||"Medium",status:"New",description:fd.get("description"),comments:fd.get("comments")||"",assigned_team_id:teamId?Number(teamId):null,impact:fd.get("impact")||"",urgency:fd.get("urgency")||"",change_type:fd.get("changeType")||"",risk:fd.get("risk")||"",approver:fd.get("approver")||"",planned_start:fd.get("plannedStart")||"",planned_end:fd.get("plannedEnd")||"",root_cause:fd.get("rootCause")||"",related_incidents:fd.get("relatedIncidents")||""};
    try { const data=await apiFetch('/api/tickets',{method:'POST',body:JSON.stringify(payload)}); await loadTickets(); showToast(`${data.ticket.ticket_no} created • SLA started`); document.getElementById("inlineForm").innerHTML=""; render(state.currentPage); } catch(err){showToast(err.message)}
  });
  target.scrollIntoView({behavior:"smooth",block:"start"});
}

async function viewTicket(id, opts = {}){
  const t=state.tickets.find(x=>x.id===id), target=document.getElementById("ticketDetail"); if(!t||!target)return;
  try{
    const data=await apiFetch(`/api/tickets/${t.dbId}`), x=data.ticket;
    let comments=[]; try{comments=(await apiFetch(`/api/tickets/${t.dbId}/comments`)).comments||[]}catch{}
    const canEdit=state.user?.role!=='requester'; const canManage=['super_admin','org_manager'].includes(state.user?.role);
    const statusOptions=['New','Open','In Progress','Pending','Resolved','Closed','Cancelled'].map(v=>`<option ${v===x.status?'selected':''}>${v}</option>`).join('');
    const assignment=canManage?`<div class="detail-controls"><div class="field"><label>Team<select id="editTeam">${teamOptions(x.assigned_team_id)}</select></label></div><div class="field"><label>Technician<select id="editTech">${technicianOptions(x.assigned_team_id)}</select></label></div></div>`:'';
    const actions=canEdit?`<div class="detail-controls"><div class="field"><label>Status<select id="editStatus">${statusOptions}</select></label></div><div class="form-actions"><button class="primary-btn" onclick="saveTicket('${t.id}')">Save changes</button>${x.status!=='Closed'&&x.status!=='Cancelled'?`<button class="secondary-btn" onclick="escalateTicket('${t.id}')">Escalate</button>`:''}</div></div>`:'';
    target.innerHTML=`<div class="card detail-card"><div class="card-head"><h3>${x.ticket_no} — ${x.subject}</h3><button class="text-button" onclick="document.getElementById('ticketDetail').innerHTML=''">Close</button></div><div class="detail-grid">
    <div><span>Published</span><b>${formatPublished(x.published_at)}</b></div><div><span>Requester</span><b>${x.requester||"—"}</b></div><div><span>Priority</span><b>${x.priority||"—"}</b></div><div><span>Status</span><b>${badge(x.status||"—")}</b></div><div><span>Assigned team</span><b>${x.assigned_team_name||x.team||"Unassigned"}</b></div><div><span>Technician</span><b>${x.assigned_user_name||x.technician||"Unassigned"}</b></div><div><span>Response due</span><b>${formatPublished(x.sla_response_due)}</b></div><div><span>Resolution due</span><b>${formatPublished(x.sla_resolution_due)}</b></div>
    ${x.sla_breached_at?`<div><span>SLA</span><b>${badge('SLA Breached')}</b></div>`:`<div><span>SLA</span><b>${x.sla||'Active'}</b></div>`}${x.impact?`<div><span>Impact</span><b>${x.impact}</b></div>`:""}${x.urgency?`<div><span>Urgency</span><b>${x.urgency}</b></div>`:""}${x.change_type?`<div><span>Change type</span><b>${x.change_type}</b></div>`:""}${x.risk?`<div><span>Risk</span><b>${x.risk}</b></div>`:""}${x.approver?`<div><span>Approver</span><b>${x.approver}</b></div>`:""}${x.root_cause?`<div><span>Root cause</span><b>${x.root_cause}</b></div>`:""}
    </div>${assignment}${actions}<div id="ticketAiPanel" class="ai-panel"><div class="ai-panel-head"><span class="ai-badge">✦ AI Overview</span><span class="ai-meta">Analyzing ticket context & L1/L2/L3 solutions...</span></div><div class="ai-loading">Generating problem summary and recommended solutions...</div></div><div class="detail-section"><strong>Description</strong><p>${x.description||"No description provided."}</p></div><div class="detail-section"><strong>Activity / history</strong>${(data.history||[]).map(h=>`<p><b>${h.action}</b> — ${h.details||""} <small>${formatPublished(h.created_at)}</small></p>`).join("")||"<p>No history yet.</p>"}</div><div class="detail-section"><strong>Comments</strong>${comments.map(c=>`<p><b>${c.user_name||'User'}</b> ${c.visibility==='internal'?'(internal)':''} — ${c.body} <small>${formatPublished(c.created_at)}</small></p>`).join("")||'<p>No comments yet.</p>'}<form id="commentForm" class="form-grid" style="margin-top:12px"><div class="field full-field"><textarea name="body" required placeholder="Add a comment..."></textarea></div>${canEdit?'<div class="field"><label>Visibility<select name="visibility"><option value="public">Customer visible</option><option value="internal">Internal note</option></select></label></div>':''}<div class="form-actions"><button class="secondary-btn" type="submit">Add comment</button></div></form></div></div>`;
    document.getElementById('commentForm').addEventListener('submit',async e=>{e.preventDefault();const fd=new FormData(e.target);try{await apiFetch(`/api/tickets/${t.dbId}/comments`,{method:'POST',body:JSON.stringify({body:fd.get('body'),visibility:fd.get('visibility')||'public'})});showToast('Comment added');await viewTicket(id);}catch(err){showToast(err.message)}});
    if(canManage){document.getElementById('editTeam').addEventListener('change',async e=>{try{await loadUsers(x.organization_id);document.getElementById('editTech').innerHTML=technicianOptions(e.target.value)}catch{}})}
    const scrollTarget = opts?.focusAi ? document.getElementById('ticketAiPanel') : target;
    scrollTarget?.scrollIntoView({behavior:'smooth',block:'start'});
    loadTicketAiOverview(t.id, t.dbId, false, 'ticketAiPanel');
  }catch(err){showToast(err.message)}
}
async function saveTicket(id){
  const t=state.tickets.find(x=>x.id===id); if(!t)return; const body={status:document.getElementById('editStatus')?.value}; if(document.getElementById('editTeam'))body.assigned_team_id=Number(document.getElementById('editTeam').value); if(document.getElementById('editTech'))body.assigned_user_id=Number(document.getElementById('editTech').value)||null;
  try{await apiFetch(`/api/tickets/${t.dbId}`,{method:'PATCH',body:JSON.stringify(body)});showToast('Ticket updated');await loadTickets();await viewTicket(id);}catch(err){showToast(err.message)}
}
async function escalateTicket(id){
  const level=prompt('Escalate to which level? Enter L2 or L3.','L2'); if(!level)return; const t=state.tickets.find(x=>x.id===id); if(!t)return;
  try{await apiFetch(`/api/tickets/${t.dbId}/escalate`,{method:'POST',body:JSON.stringify({level:level.toUpperCase()})});showToast(`Ticket escalated to ${level.toUpperCase()}`);await loadTickets();await viewTicket(id);}catch(err){showToast(err.message)}
}
async function loadNotifications(){try{const d=await apiFetch('/api/notifications');state.notifications=d.notifications||[];return state.notifications}catch{return []}}
async function showNotifications(){const items=await loadNotifications();const unread=items.filter(x=>!x.read_at).length;let box=document.getElementById('notificationPanel');if(box){box.remove();return}box=document.createElement('div');box.id='notificationPanel';box.className='notification-panel';box.innerHTML=`<div class="card-head"><h3>Notifications ${unread?`(${unread})`:''}</h3><button class="text-button" onclick="markAllNotifications()">Mark all read</button></div>${items.map(n=>`<div class="notification-item ${n.read_at?'':'unread'}" onclick="readNotification(${n.id},${n.ticket_id||0})"><strong>${n.title}</strong><span>${n.body||''}</span><small>${formatPublished(n.created_at)}</small></div>`).join('')||'<p class="empty-cell">No notifications.</p>'}`;document.body.appendChild(box)}
async function readNotification(id,ticketId){try{await apiFetch(`/api/notifications/${id}/read`,{method:'POST',body:'{}'})}catch{}document.getElementById('notificationPanel')?.remove();if(ticketId){render(state.currentPage);setTimeout(()=>viewTicket(state.tickets.find(x=>x.dbId===ticketId)?.id),50)}else showNotifications()}
async function markAllNotifications(){try{await apiFetch('/api/notifications/read-all',{method:'POST',body:'{}'})}catch{}document.getElementById('notificationPanel')?.remove();showToast('Notifications marked as read')}

function render(page){
  const data=pages[page]||pages.home;
  state.currentPage=page;
  document.getElementById("content").innerHTML=typeof data.html === "function" ? data.html() : data.html;
  document.getElementById("pageTitle").textContent=data.title;
  document.querySelectorAll(".nav-item").forEach(b=>b.classList.toggle("active",b.dataset.page===page));
  document.querySelectorAll("[data-page-jump]").forEach(el=>el.addEventListener("click",()=>render(el.dataset.pageJump)));
  document.getElementById("sidebar").classList.remove("open");
  bindForms();
  if(page==="aiOverview") loadAiOverviewSummary(false);
}
function bindForms(){
  const enquiry=document.getElementById("enquiryForm");
  if(enquiry) enquiry.addEventListener("submit",e=>{e.preventDefault();showToast("Enquiry sent successfully (demo)");enquiry.reset()});

  const orgForm=document.getElementById('orgForm');
  if(orgForm) orgForm.addEventListener('submit',async e=>{
    e.preventDefault();
    const fd=new FormData(orgForm);
    const submit=orgForm.querySelector('button[type="submit"]');
    if(submit){submit.disabled=true;submit.textContent='Creating...';}
    try{
      await apiFetch('/api/organizations',{method:'POST',body:JSON.stringify({name:fd.get('name'),slug:fd.get('slug')})});
      showToast('Organization created');
      orgForm.reset();
      await Promise.all([loadOrganizations(),loadUsers('')]);
      render('admin');
    }catch(err){showToast(err.message);}
    finally{if(submit){submit.disabled=false;submit.textContent='Create organization';}}
  });
}
function filterTable(){
  const q=(document.getElementById("ticketSearch")?.value||"").toLowerCase();
  const status=document.getElementById("statusFilter")?.value||"";
  document.querySelectorAll("#ticketTable tbody tr").forEach(row=>{
    const text=row.innerText.toLowerCase();
    const okQ=!q||text.includes(q), okS=!status||text.includes(status.toLowerCase());
    row.style.display=okQ&&okS?"":"none";
  });
}
function searchKnowledge(q){
  q=q.toLowerCase();
  document.querySelectorAll(".knowledge-item").forEach(x=>x.style.display=x.dataset.name.includes(q)?"":"none");
}
function showToast(msg){const t=document.getElementById("toast");t.textContent=msg;t.classList.add("show");clearTimeout(window.__toast);window.__toast=setTimeout(()=>t.classList.remove("show"),2600)}

function setLoggedIn(user){
  state.user=user;
  document.getElementById("loginScreen").classList.add("hidden");
  document.getElementById("app").classList.remove("hidden");
  document.getElementById("userName").textContent=state.user.name;
  document.getElementById("userEmail").textContent=`${state.user.email} • ${state.user.role.toUpperCase()}${state.user.team ? ` • ${state.user.team}` : ""}`;
  document.getElementById("avatar").textContent=state.user.name.split(" ").map(x=>x[0]).slice(0,2).join("").toUpperCase();
  const adminNav=document.getElementById('adminNav');
  if(adminNav) adminNav.hidden=!['super_admin','org_manager'].includes(state.user.role);
}

async function handleLogin(e){
  e.preventDefault();
  const email=document.getElementById("loginEmail").value;
  const password=document.getElementById("loginPassword").value;
  try {
    const data=await apiFetch('/api/auth/login',{method:'POST',body:JSON.stringify({email,password})});
    setLoggedIn(data.user);
    await loadTickets();
    try{await loadTeams();}catch{}
    render("home");
  } catch(err){ showToast(err.message); }
}

async function handleLogout(){
  try { await apiFetch('/api/auth/logout',{method:'POST',body:'{}'}); } catch {}
  state.user=null; state.tickets=[]; location.reload();
}

function showSetupForm(){
  const card=document.querySelector('.login-card');
  card.innerHTML=`<div class="login-brand"><img src="assets/company-logo.png" alt="JZD Technologies" /></div><div class="login-copy"><span class="eyebrow">FIRST-TIME SETUP</span><h1>Create administrator</h1><p>Use the setup key you configured on the Cloudflare Worker. This creates the first admin account.</p></div><form id="setupForm" class="form-stack"><label>Setup key<input id="setupKey" type="password" required /></label><label>Name<input id="setupName" type="text" required /></label><label>Email<input id="setupEmail" type="email" required /></label><label>Password<input id="setupPassword" type="password" minlength="10" required /></label><button class="primary-btn full" type="submit">Create administrator</button><button class="text-button" type="button" id="backToLogin">Back to sign in</button></form>`;
  document.getElementById('setupForm').addEventListener('submit',async e=>{
    e.preventDefault();
    try {
      await fetch('/api/auth/bootstrap',{method:'POST',headers:{'content-type':'application/json','X-Setup-Key':document.getElementById('setupKey').value},body:JSON.stringify({setupKey:document.getElementById('setupKey').value,name:document.getElementById('setupName').value,email:document.getElementById('setupEmail').value,password:document.getElementById('setupPassword').value})}).then(async r=>{const d=await r.json();if(!r.ok)throw new Error(d.error ? (d.message ? d.error + ': ' + d.message : d.error) : (d.message || 'Setup failed'));return d});
      showToast('Administrator created. Sign in now.');
      location.reload();
    } catch(err){ showToast(err.message); }
  });
  document.getElementById('backToLogin').addEventListener('click',()=>location.reload());
}

async function init(){
  document.getElementById("loginYear").textContent=new Date().getFullYear();
  document.getElementById("loginForm").addEventListener("submit",handleLogin);
  document.getElementById("forgotPassword").addEventListener("click",()=>showToast("Password reset will be added after the account system is in place."));
  document.getElementById("setupLink").addEventListener("click",showSetupForm);
  document.getElementById("notifyBtn").addEventListener("click",showNotifications);
  document.getElementById("logoutBtn").addEventListener("click",handleLogout);
  document.getElementById("menuBtn").addEventListener("click",()=>document.getElementById("sidebar").classList.toggle("open"));
  document.querySelectorAll(".nav-item").forEach(b=>b.addEventListener("click",async()=>{
    if(b.dataset.page==='admin'){ try{await Promise.all([loadOrganizations(),loadUsers(state.user?.role==='super_admin'?'':String(state.user?.organization_id||'')),loadTeams()]);}catch(err){showToast(err.message);return;} }
    render(b.dataset.page);
  }));
  try {
    const status=await apiFetch('/api/auth/status');
    if(status.setupRequired) document.getElementById('setupLink').hidden=false;
    if(status.authenticated){
      setLoggedIn(status.user);
      await loadTickets();
      try{await loadTeams();}catch{}
      render("home");
    }
  } catch(err){ showToast(err.message); }
}

function aiOverviewPage(){
  const aiState=state.aiOverview;
  const level=aiState.level||"ALL";
  const type=aiState.type||"";
  const resp=aiState.data;
  const ov=resp?.overview;
  const tickets=(resp?.tickets||state.tickets).filter(t=>{
    const tier=inferTicketTier(t);
    const okLevel=level==="ALL"||tier===level;
    const rawType=String(t.type||"").toLowerCase();
    const okType=!type||rawType===type;
    return okLevel&&okType;
  });

  const tierTabs=["ALL","L1","L2","L3"].map(lvl=>{
    const label=lvl==="ALL"?"All tiers (L1–L3)":lvl==="L1"?"L1 Service Desk":lvl==="L2"?"L2 Application Support":"L3 Infrastructure & Engineering";
    return `<button class="ai-tab ${level===lvl?"active":""}" onclick="setAiTierFilter('${lvl}')">${label}</button>`;
  }).join("");

  const typeSelect=`<select id="aiTypeFilter" onchange="setAiTypeFilter(this.value)" style="max-width:190px">
    <option value="" ${type===""?"selected":""}>All ticket types</option>
    <option value="incident" ${type==="incident"?"selected":""}>Incidents</option>
    <option value="request" ${type==="request"?"selected":""}>Requests</option>
    <option value="change" ${type==="change"?"selected":""}>Changes</option>
    <option value="problem" ${type==="problem"?"selected":""}>Problems</option>
  </select>`;

  let summaryBlock="";
  if(aiState.loading && !ov){
    summaryBlock=`<div class="ai-hero"><div class="ai-loading">Generating L1 / L2 / L3 AI Overview across active incidents, requests, changes, and problems...</div></div>`;
  } else if(aiState.error && !ov){
    summaryBlock=`<div class="ai-hero"><div class="ai-hero-top"><span class="ai-badge">✦ AI Overview</span><button class="secondary-btn" onclick="loadAiOverviewSummary(true)">Retry</button></div><p class="ai-summary-text">${escapeHtml(aiState.error)}</p></div>`;
  } else if(ov){
    const c=ov.counts||{total:0,active:0,L1:0,L2:0,L3:0,breached:0,highPriority:0};
    const tierCards=["L1","L2","L3"].map(lvl=>{
      const ts=ov.tier_summaries?.[lvl]||{active_count:0,headline:"No active items.",recommended_solutions:[]};
      const isSelected=level===lvl;
      return `<div class="ai-tier-card ${isSelected?"active-tier":""}">
        <div class="ai-tier-head">
          <span class="ai-pill tier-${lvl}">${lvl} Queue</span>
          <small class="ai-meta">${Number(ts.active_count||0)} active</small>
        </div>
        <h4>${lvl==="L1"?"L1 Service Desk":lvl==="L2"?"L2 Application Support":"L3 Infrastructure & Engineering"}</h4>
        <p>${escapeHtml(ts.headline)}</p>
        <div>
          <strong style="font-size:11px;display:block;margin-bottom:6px">Possible solutions for ${lvl}:</strong>
          <ul class="ai-list">${(ts.recommended_solutions||[]).map(s=>`<li>${escapeHtml(s)}</li>`).join("")}</ul>
        </div>
      </div>`;
    }).join("");

    const actionRows=(ov.priority_actions||[]).map(a=>{
      const match=state.tickets.find(t=>t.id===a.ticket_no);
      return `<tr>
        <td><span class="ticket-id">${escapeHtml(a.ticket_no)}</span></td>
        <td><span class="ai-pill tier-${escapeHtml(a.tier)}">${escapeHtml(a.tier)}</span></td>
        <td>${escapeHtml(a.priority)}</td>
        <td>${escapeHtml(a.problem)}</td>
        <td style="white-space:normal;min-width:240px">${escapeHtml(a.next_step)}</td>
        <td>${match?`<button class="text-button" onclick="inspectTicketAi('${escapeHtml(match.id)}',${match.dbId})">✦ Inspect AI</button>`:""}</td>
      </tr>`;
    }).join("");

    summaryBlock=`
      <div class="ai-hero">
        <div class="ai-hero-top">
          <div>
            <span class="ai-badge">✦ AI Overview · ${escapeHtml(resp.source==="workers-ai"?"Cloudflare Workers AI":"Smart Diagnostic Engine")}</span>
            <span class="ai-meta" style="margin-left:8px">${resp.cached?"Cached":"Fresh"} · ${escapeHtml(resp.model||"")}</span>
          </div>
          <span class="ai-meta">Updated ${escapeHtml(formatPublished(resp.generated_at))}</span>
        </div>
        <p class="ai-summary-text">${escapeHtml(ov.executive_summary)}</p>
        <div class="ai-pills">
          <span class="ai-pill">Total: ${c.total||0}</span>
          <span class="ai-pill">Active: ${c.active||0}</span>
          <span class="ai-pill tier-L1">L1: ${c.L1||0}</span>
          <span class="ai-pill tier-L2">L2: ${c.L2||0}</span>
          <span class="ai-pill tier-L3">L3: ${c.L3||0}</span>
          ${c.breached?`<span class="ai-pill" style="background:var(--red-soft);color:var(--red);border-color:#f9c4c4">SLA Breached: ${c.breached}</span>`:""}
        </div>
        ${(ov.top_patterns||[]).length?`<div style="margin-top:12px"><strong style="font-size:11px">Key Patterns Detected:</strong><ul class="ai-list" style="margin-top:6px">${ov.top_patterns.map(p=>`<li>${escapeHtml(p)}</li>`).join("")}</ul></div>`:""}
      </div>
      <div class="ai-grid-3">${tierCards}</div>
      ${(ov.priority_actions||[]).length?`<div class="card" style="margin-bottom:18px"><div class="card-head"><h3>Priority problems & recommended next actions</h3></div><div class="table-wrap"><table class="table"><thead><tr><th>Ticket</th><th>Tier</th><th>Priority</th><th>Problem</th><th>Recommended solution / next step</th><th></th></tr></thead><tbody>${actionRows}</tbody></table></div></div>`:""}
    `;
  }

  const ticketRows=tickets.map(t=>{
    const tier=inferTicketTier(t);
    const tId=t.ticket_no||t.id;
    const dbId=Number(t.dbId||t.id);
    return `<tr>
      <td><span class="ticket-id">${escapeHtml(tId)}</span></td>
      <td>${escapeHtml(t.subject||tId)}</td>
      <td>${escapeHtml(String(t.type||""))}</td>
      <td><span class="ai-pill tier-${tier}">${tier}</span></td>
      <td>${escapeHtml(t.priority||"Medium")}</td>
      <td>${badge(t.status||"New")}</td>
      <td>${teamBadge(t.team||t.assigned_team_name)}</td>
      <td><button class="secondary-btn" style="padding:6px 10px" onclick="inspectTicketAi('${escapeHtml(tId)}',${dbId})">✦ AI Overview</button></td>
    </tr>`;
  }).join("");

  return `
    <div class="page-head">
      <div><h1>AI Overview</h1><p>Complete problem diagnosis and possible L1, L2 & L3 solutions for every raised incident, request, change, and problem.</p></div>
      <div class="head-actions">${typeSelect}<button class="primary-btn" onclick="loadAiOverviewSummary(true)">${aiState.loading?"Analyzing...":"↻ Refresh AI Overview"}</button></div>
    </div>
    <div class="ai-tier-tabs">${tierTabs}</div>
    ${summaryBlock}
    <div class="card">
      <div class="card-head"><h3>Tickets in scope (${tickets.length})</h3><span class="ai-meta">Select any ticket to view full L1/L2/L3 AI problem diagnosis & solutions</span></div>
      <div class="table-wrap"><table class="table"><thead><tr><th>ID</th><th>Subject</th><th>Type</th><th>Tier</th><th>Priority</th><th>Status</th><th>Assigned Team</th><th></th></tr></thead><tbody>${ticketRows||'<tr><td colspan="8" class="empty-cell">No tickets match this tier or type filter.</td></tr>'}</tbody></table></div>
    </div>
    <div id="aiOverviewTicketPanel"></div>
  `;
}

function setAiTierFilter(level){
  state.aiOverview.level=level;
  state.aiOverview.data=null;
  render("aiOverview");
}

function setAiTypeFilter(type){
  state.aiOverview.type=type;
  state.aiOverview.data=null;
  render("aiOverview");
}

async function loadAiOverviewSummary(refresh=false){
  if(state.aiOverview.loading) return;
  state.aiOverview.loading=true;
  state.aiOverview.error="";
  if(state.currentPage==="aiOverview" && !state.aiOverview.data){
    document.getElementById("content").innerHTML=aiOverviewPage();
  }
  try{
    const qs=new URLSearchParams({level:state.aiOverview.level||"ALL"});
    if(state.aiOverview.type) qs.set("type",state.aiOverview.type);
    if(refresh) qs.set("refresh","1");
    const data=await apiFetch(`/api/ai-overview/summary?${qs.toString()}`);
    state.aiOverview.data=data;
    if(Array.isArray(data.tickets) && data.tickets.length){
      const existingIds=new Set(state.tickets.map(t=>t.dbId));
      for(const row of data.tickets){
        if(!existingIds.has(row.id)) state.tickets.push(mapTicket(row));
      }
    }
  }catch(err){
    state.aiOverview.error=err.message||"Unable to load AI Overview.";
    showToast(state.aiOverview.error);
  }finally{
    state.aiOverview.loading=false;
    if(state.currentPage==="aiOverview"){
      document.getElementById("content").innerHTML=aiOverviewPage();
      document.querySelectorAll("[data-page-jump]").forEach(el=>el.addEventListener("click",()=>render(el.dataset.pageJump)));
      if(state.aiOverview.selectedTicketId){
        const sel=state.tickets.find(x=>x.id===state.aiOverview.selectedTicketId);
        state.aiOverview.selectedTicketId=null;
        if(sel) inspectTicketAi(sel.id, sel.dbId);
      }
    }
  }
}

function openTicketAiFromHome(ticketNo){
  state.aiOverview.selectedTicketId=ticketNo;
  render("aiOverview");
}

async function inspectTicketAi(ticketNo, dbId){
  const panel=document.getElementById("aiOverviewTicketPanel");
  if(!panel) return;
  panel.innerHTML=`<div class="ai-panel"><div class="ai-panel-head"><span class="ai-badge">✦ AI Overview · ${escapeHtml(ticketNo)}</span><span class="ai-meta">Analyzing ticket...</span></div><div class="ai-loading">Generating complete problem summary and L1/L2/L3 solutions...</div></div>`;
  panel.scrollIntoView({behavior:"smooth",block:"start"});
  await loadTicketAiOverview(ticketNo, dbId, false, "aiOverviewTicketPanel");
}

async function loadTicketAiOverview(ticketNo, dbId, refresh=false, targetId="ticketAiPanel"){
  const panel=document.getElementById(targetId);
  if(!panel) return;
  if(refresh){
    panel.innerHTML=`<div class="ai-panel"><div class="ai-panel-head"><span class="ai-badge">✦ AI Overview · ${escapeHtml(ticketNo)}</span><span class="ai-meta">Regenerating with latest ticket context...</span></div><div class="ai-loading">Re-analyzing description, comments, SLA, and escalation history...</div></div>`;
  }
  try{
    const qs=refresh?"?refresh=1":"";
    const data=await apiFetch(`/api/tickets/${dbId}/ai-overview${qs}`);
    state.ticketAiCache[dbId]=data;
    renderTicketAiPanel(panel, ticketNo, dbId, data);
  }catch(err){
    panel.innerHTML=`<div class="ai-panel"><div class="ai-panel-head"><span class="ai-badge">✦ AI Overview</span><button class="secondary-btn" onclick="loadTicketAiOverview('${escapeHtml(ticketNo)}',${dbId},true,'${targetId}')">Retry</button></div><p class="ai-summary-text">${escapeHtml(err.message||"Failed to generate AI Overview.")}</p></div>`;
  }
}

function renderTicketAiPanel(panel, ticketNo, dbId, data){
  const ov=data.overview;
  if(!ov) return;
  const currentTier=ov.current_tier||"L1";
  const pb=ov.tier_playbooks||{};
  const tiersToShow=data.audience==="requester"?["L1"]:["L1","L2","L3"];
  const canSaveNote=state.user?.role && state.user.role!=="requester";

  const tierCards=tiersToShow.map(lvl=>{
    const info=pb[lvl];
    if(!info) return "";
    const isActive=lvl===currentTier;
    return `<div class="ai-tier-card ${isActive?"active-tier":""}">
      <div class="ai-tier-head">
        <span class="ai-pill tier-${lvl}">${lvl} ${isActive?"· Current Tier":""}</span>
      </div>
      <h4>${lvl==="L1"?"L1 Service Desk":lvl==="L2"?"L2 Application Support":"L3 Engineering"}</h4>
      <p>${escapeHtml(info.role_focus)}</p>
      <div>
        <strong style="font-size:11px;display:block;margin-bottom:6px">Possible solutions:</strong>
        <ul class="ai-list">${(info.possible_solutions||[]).map(s=>`<li>${escapeHtml(s)}</li>`).join("")}</ul>
      </div>
      ${info.escalation_trigger?`<small class="ai-meta"><strong>Escalation:</strong> ${escapeHtml(info.escalation_trigger)}</small>`:""}
      ${info.prevention_note?`<small class="ai-meta"><strong>Prevention:</strong> ${escapeHtml(info.prevention_note)}</small>`:""}
    </div>`;
  }).join("");

  const solutionsHtml=(ov.recommended_solutions||[]).map(sol=>`
    <div class="ai-solution-card">
      <div class="ai-solution-head">
        <strong>${escapeHtml(sol.title)}</strong>
        <span class="ai-pill tier-${escapeHtml(sol.tier)}">${escapeHtml(sol.tier)} · ${escapeHtml(sol.confidence)}</span>
      </div>
      <ol class="ai-list">${(sol.steps||[]).map(st=>`<li>${escapeHtml(st)}</li>`).join("")}</ol>
    </div>
  `).join("");

  panel.innerHTML=`
    <div class="ai-panel" style="margin-top:0">
      <div class="ai-panel-head">
        <div>
          <span class="ai-badge">✦ AI Overview · ${escapeHtml(ticketNo)}</span>
          <span class="ai-meta" style="margin-left:8px">${escapeHtml(data.source==="workers-ai"?"Cloudflare Workers AI":"Diagnostic Engine")} · ${escapeHtml(data.model||"")} · ${data.cached?"Cached":"Fresh"}</span>
        </div>
        <div class="ai-panel-actions">
          <button type="button" class="secondary-btn" onclick="copyAiOverviewText(${dbId})">Copy summary</button>
          ${canSaveNote?`<button type="button" class="secondary-btn" onclick="saveAiOverviewAsNote('${escapeHtml(ticketNo)}',${dbId})">Save as internal note</button>`:""}
          <button type="button" class="secondary-btn" onclick="loadTicketAiOverview('${escapeHtml(ticketNo)}',${dbId},true,'${escapeHtml(panel.id)}')">↻ Regenerate</button>
        </div>
      </div>

      <div style="margin-bottom:12px">
        <strong style="font-size:12px;display:block;margin-bottom:5px">What problem has happened</strong>
        <p class="ai-summary-text">${escapeHtml(ov.problem_summary)}</p>
        <div class="ai-pills">
          <span class="ai-pill tier-${escapeHtml(currentTier)}">Active Tier: ${escapeHtml(currentTier)}</span>
          ${ov.impact_and_urgency?`<span class="ai-pill">${escapeHtml(ov.impact_and_urgency)}</span>`:""}
        </div>
      </div>

      ${ov.current_tier_guidance?`<div class="notice" style="margin-bottom:12px"><strong>${escapeHtml(currentTier)} Focus:</strong> ${escapeHtml(ov.current_tier_guidance)}</div>`:""}
      ${ov.sla_risk?`<div class="ai-sla-alert"><strong>SLA & Risk:</strong> ${escapeHtml(ov.sla_risk)}</div>`:""}

      ${(ov.probable_causes||[]).length?`
        <div class="detail-section">
          <strong>Probable root causes</strong>
          <ul class="ai-list" style="margin-top:8px">${ov.probable_causes.map(c=>`<li>${escapeHtml(c)}</li>`).join("")}</ul>
        </div>`:""}

      <div class="detail-section">
        <strong>L1 / L2 / L3 Support Tier Playbooks & Possible Solutions</strong>
        <div class="ai-grid-3" style="margin-top:10px;margin-bottom:0">${tierCards}</div>
      </div>

      ${solutionsHtml?`
        <div class="detail-section">
          <strong>Recommended step-by-step solutions</strong>
          <div class="ai-solutions-grid">${solutionsHtml}</div>
        </div>`:""}

      ${(ov.verification_steps||[]).length?`
        <div class="detail-section">
          <strong>Verification checklist</strong>
          <ul class="ai-list" style="margin-top:8px">${ov.verification_steps.map(v=>`<li>${escapeHtml(v)}</li>`).join("")}</ul>
        </div>`:""}
    </div>
  `;
}

function formatAiPlainText(data){
  const ov=data?.overview;
  if(!ov) return "";
  const lines=[
    `AI Overview (${data.ticket_no||""}) — Active Tier: ${ov.current_tier}`,
    `Problem Summary: ${ov.problem_summary}`,
    `SLA & Risk: ${ov.sla_risk}`,
    "",
    "Probable Causes:",
    ...(ov.probable_causes||[]).map(c=>`- ${c}`),
    ""
  ];
  for(const lvl of ["L1","L2","L3"]){
    const pb=ov.tier_playbooks?.[lvl];
    if(!pb) continue;
    lines.push(`${lvl} Possible Solutions (${pb.role_focus}):`);
    for(const s of (pb.possible_solutions||[])) lines.push(`- ${s}`);
    lines.push("");
  }
  return lines.join("\n").trim();
}

async function copyAiOverviewText(dbId){
  const data=state.ticketAiCache[dbId];
  const text=formatAiPlainText(data);
  if(!text) return;
  try{
    await navigator.clipboard.writeText(text);
    showToast("AI Overview copied to clipboard");
  }catch{
    showToast("Copy unavailable in this browser");
  }
}

async function saveAiOverviewAsNote(ticketNo, dbId){
  const data=state.ticketAiCache[dbId];
  const text=formatAiPlainText(data);
  if(!text) return;
  try{
    await apiFetch(`/api/tickets/${dbId}/comments`,{method:"POST",body:JSON.stringify({body:text,visibility:"internal"})});
    showToast("AI Overview saved as internal note");
    if(document.getElementById("ticketDetail") && state.currentPage!=="aiOverview"){
      await viewTicket(ticketNo);
    }
  }catch(err){showToast(err.message)}
}

init();
