export const DASHBOARD_HTML = `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>CINECLUSTER · Cloud Dynasty</title>
<meta name="description" content="Local-first, AI-enabled distributed render runtime with SQLite persistence, TLS, adaptive scheduling, and live telemetry.">
<meta property="og:title" content="CINECLUSTER">
<meta property="og:description" content="Local-first, AI-enabled distributed render runtime with SQLite persistence, TLS, adaptive scheduling, and live telemetry.">
<style>
:root{--cd-black:#030509;--cd-midnight:#080F1D;--cd-surface:#101827;--cd-ivory:#F4F3EF;
--cd-muted:#929CAB;--cd-silver:#D9E0E8;--cd-platinum:#AAB7C8;--cd-gold:#C8A96B;--cd-blue:#315D91;
--cd-violet:#6550A0;--cd-border:#252F3D;--cd-heading:"Cormorant Garamond",Georgia,serif;
--cd-body:"Manrope",system-ui,sans-serif;--cd-label:"IBM Plex Mono",ui-monospace,monospace;
--cd-radius:14px;--cd-transition:400ms ease}
*{box-sizing:border-box}
body{margin:0;background:radial-gradient(1200px 600px at 70% -10%,#0d1a33 0,var(--cd-black) 60%) fixed;
color:var(--cd-ivory);font:15px/1.55 var(--cd-body)}
header{position:sticky;top:0;z-index:5;display:flex;align-items:center;justify-content:space-between;gap:12px;padding:12px 20px;
background:#080F1Dcc;backdrop-filter:blur(12px);border-bottom:1px solid var(--cd-border);flex-wrap:wrap}
.hdr-left{display:flex;align-items:center;gap:12px}
header svg{width:38px;height:38px}.brand{font-family:var(--cd-heading);font-size:24px;letter-spacing:.14em}
.tag{font:11px var(--cd-label);letter-spacing:.18em;text-transform:uppercase;color:var(--cd-muted)}
.bar{position:fixed;top:0;left:0;height:2px;background:linear-gradient(90deg,var(--cd-blue),var(--cd-violet),var(--cd-gold));width:0;z-index:9;transition:width var(--cd-transition)}
main{max-width:1160px;margin:0 auto;padding:24px 16px 80px}
h2{font:500 28px var(--cd-heading);margin:32px 0 12px;letter-spacing:.04em}
h2 small{font:11px var(--cd-label);letter-spacing:.22em;color:var(--cd-gold);margin-right:10px}
.grid{display:grid;gap:12px;grid-template-columns:repeat(auto-fit,minmax(165px,1fr))}
.grid-2{display:grid;gap:12px;grid-template-columns:repeat(auto-fit,minmax(300px,1fr))}
.card{background:linear-gradient(160deg,#101827cc,#080F1Dcc);border:1px solid var(--cd-border);
border-radius:var(--cd-radius);padding:14px 16px;transition:transform var(--cd-transition),border-color var(--cd-transition)}
.card:hover{transform:translateY(-2px);border-color:var(--cd-platinum)}
.k{font:11px var(--cd-label);letter-spacing:.14em;text-transform:uppercase;color:var(--cd-muted)}
.v{font:500 28px var(--cd-heading);color:var(--cd-silver);margin-top:4px}
.pill{display:inline-block;padding:2px 10px;border:1px solid var(--cd-border);border-radius:99px;font:11px var(--cd-label);letter-spacing:.08em}
.idle{color:#7fd1a8}.busy{color:var(--cd-gold)}.throttled{color:#e08a6b}.offline,.revoked{color:var(--cd-muted)}
.ok{color:#7fd1a8;border-color:#7fd1a855}.warn{color:#e08a6b;border-color:#e08a6b55}
.prog{height:6px;background:var(--cd-border);border-radius:9px;overflow:hidden;margin:8px 0}
.prog i{display:block;height:100%;background:linear-gradient(90deg,var(--cd-blue),var(--cd-violet));transition:width var(--cd-transition)}
.prog.done i{background:linear-gradient(90deg,var(--cd-silver),var(--cd-gold))}
input,select,button{font:13px var(--cd-label);background:var(--cd-midnight);color:var(--cd-ivory);
border:1px solid var(--cd-border);border-radius:10px;padding:8px 10px;max-width:100%}
button{cursor:pointer;background:transparent;border-color:var(--cd-gold);color:var(--cd-gold)}
button:hover{background:#C8A96B22}
button.ghost{border-color:var(--cd-border);color:var(--cd-platinum);padding:4px 8px;font-size:11px}
form{display:flex;flex-wrap:wrap;gap:8px;align-items:center}
img{max-width:100%;border-radius:10px;border:1px solid var(--cd-border);margin-top:8px;display:block}
.row{display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap}
table{width:100%;border-collapse:collapse;font:12px var(--cd-label)}
th,td{text-align:left;padding:6px 8px;border-bottom:1px solid var(--cd-border)}
th{color:var(--cd-muted);font-weight:500;text-transform:uppercase;letter-spacing:.1em}
.hidden{display:none!important}
.chart{width:100%;height:72px;margin-top:8px;background:#03050966;border-radius:10px;border:1px solid var(--cd-border)}
footer{margin-top:48px;text-align:center;font:italic 22px var(--cd-heading);color:var(--cd-platinum)}
@media(prefers-reduced-motion:reduce){*{transition:none!important;animation:none!important}}
</style></head><body><div class="bar" id="bar"></div>
<header>
  <div class="hdr-left">
    <svg viewBox="0 0 120 120"><circle cx="60" cy="60" r="54" fill="none" stroke="#AAB7C8" stroke-width="2"/>
    <path d="M30 78 L38 46 L50 64 L60 36 L70 64 L82 46 L90 78 Z" fill="#C8A96B33" stroke="#C8A96B" stroke-width="2.4" stroke-linejoin="round"/>
    <path d="M28 86 Q44 76 60 86 Q76 76 92 86" fill="none" stroke="#D9E0E8" stroke-width="2.6"/></svg>
    <div><div class="brand">CINECLUSTER</div><div class="tag">A Cloud Dynasty venture · Beyond Boundaries, Beyond Time</div></div>
  </div>
  <div class="row">
    <span class="pill" id="sec-badge">AUTH REQUIRED</span>
    <button class="ghost hidden" id="btn-logout">Sign Out</button>
  </div>
</header>
<main>
  <section id="auth-gate" class="card" style="max-width:520px;margin:40px auto">
    <h2 style="margin-top:4px"><small>00</small><span id="auth-title">Controller Authentication</span></h2>
    <p class="k" id="auth-desc" style="text-transform:none;letter-spacing:.04em;margin-bottom:14px">
      Sign in with your administrator passcode to access cluster telemetry, AI models, and job outputs.
    </p>
    <form id="auth-form">
      <input id="auth-pass" type="password" placeholder="Admin passcode" autocomplete="current-password" style="flex:1;min-width:200px">
      <button type="submit" id="auth-submit">Sign In</button>
    </form>
    <div class="tag" id="auth-msg" style="margin-top:10px"></div>
  </section>

  <div id="app-shell" class="hidden">
    <h2><small>01</small>System Overview</h2>
    <div class="grid" id="metrics"></div>

    <h2><small>02</small>Worker Nodes</h2>
    <div class="grid" id="nodes"></div>

    <h2><small>03</small>AI Engine &amp; Backends</h2>
    <div class="grid-2" id="ai-models"></div>

    <h2><small>04</small>Commission a Job</h2>
    <div class="card">
      <form id="f">
        <select id="kind">
          <option value="image">image (distributed tiles / full)</option>
          <option value="video">video (frame sequence)</option>
        </select>
        <select id="model_id">
          <option value="procedural">procedural (deterministic fBM)</option>
          <option value="cine-neural-v1">cine-neural-v1 (ONNX neural shader)</option>
          <option value="sd-turbo-onnx">sd-turbo-onnx (diffusion — checks weights)</option>
        </select>
        <select id="partition_mode">
          <option value="tiled_exact">tiled_exact</option>
          <option value="tiled_overlap">tiled_overlap (feather blend)</option>
          <option value="full_image">full_image</option>
          <option value="video_sequence">video_sequence</option>
        </select>
        <select id="scheduler_mode">
          <option value="adaptive">scheduler: adaptive EWMA</option>
          <option value="lpt">scheduler: LPT baseline</option>
        </select>
        <input id="prompt" placeholder="Prompt conditioning (e.g. cosmic dynasty aurora)" size="30">
        <input id="w" size="5" value="640" title="width">
        <input id="h" size="5" value="360" title="height">
        <input id="n" size="4" value="8" title="tiles / frames">
        <input id="fps" size="3" value="12" title="fps (video)">
        <input id="seed" size="4" value="11" title="seed">
        <button type="submit">Commission</button>
      </form>
      <div class="tag" id="msg" style="margin-top:8px"></div>
    </div>

    <h2><small>05</small>Jobs &amp; Outputs</h2>
    <div id="jobs"></div>

    <h2><small>06</small>Security, Telemetry &amp; Audit</h2>
    <div class="grid-2">
      <div class="card">
        <div class="k">Security Posture &amp; Throughput</div>
        <div id="sec-panel" style="margin-top:8px"></div>
        <svg id="lat-chart" class="chart" viewBox="0 0 320 72" preserveAspectRatio="none"></svg>
      </div>
      <div class="card">
        <div class="k">Recent Audit Events</div>
        <div style="overflow-x:auto;margin-top:8px">
          <table><thead><tr><th>Actor</th><th>Action</th><th>Outcome</th><th>Target</th></tr></thead>
          <tbody id="audit-body"></tbody></table>
        </div>
      </div>
    </div>

    <div class="tag" style="margin-top:24px">
      * Compute time is self-reported by workers (render time only). Power/energy in Watts is NOT measured without external USB/wall instrumentation.
    </div>
  </div>
  <footer>We were never made to fit the sky.</footer>
</main>
<script>
const $=id=>document.getElementById(id);
let sessionToken=null;
let isSetupRequired=false;
const blobCache=new Map();

const esc=s=>String(s??'').replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
function card(k,v,sub=''){return \`<div class="card"><div class="k">\${esc(k)}</div><div class="v">\${esc(v)}</div>\${sub?\`<div class="k" style="margin-top:4px">\${esc(sub)}</div>\`:''}</div>\`}

async function apiFetch(url,opts={}){
  const headers=Object.assign({},opts.headers||{});
  if(sessionToken) headers['Authorization']='Bearer '+sessionToken;
  return fetch(url,Object.assign({},opts,{headers}));
}

async function checkAuth(){
  const r=await apiFetch('/api/auth/status');
  const d=await r.json();
  isSetupRequired=Boolean(d.setup_required);
  if(d.authenticated){
    $('auth-gate').classList.add('hidden');
    $('app-shell').classList.remove('hidden');
    $('btn-logout').classList.remove('hidden');
    $('sec-badge').textContent='SESSION ACTIVE';
    $('sec-badge').className='pill ok';
    tick();
  }else{
    $('auth-gate').classList.remove('hidden');
    $('app-shell').classList.add('hidden');
    $('btn-logout').classList.add('hidden');
    $('sec-badge').textContent=isSetupRequired?'FIRST-RUN SETUP':'AUTH REQUIRED';
    $('sec-badge').className='pill warn';
    $('auth-title').textContent=isSetupRequired?'First-Run Admin Setup':'Controller Authentication';
    $('auth-desc').textContent=isSetupRequired
      ?'No environment secret is configured. Choose an administrator passcode (min 8 chars) to lock this controller.'
      :'Sign in with your administrator passcode to access cluster telemetry, AI models, and job outputs.';
    $('auth-submit').textContent=isSetupRequired?'Claim Admin Access':'Sign In';
  }
}

$('auth-form').onsubmit=async e=>{
  e.preventDefault();
  const passcode=$('auth-pass').value;
  const endpoint=isSetupRequired?'/api/auth/setup':'/api/auth/login';
  const r=await fetch(endpoint,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({passcode})});
  const d=await r.json();
  if(r.ok && d.token){
    sessionToken=d.token;
    $('auth-pass').value='';
    $('auth-msg').textContent='';
    await checkAuth();
  }else{
    $('auth-msg').textContent='Error: '+(d.error||'authentication failed');
  }
};

$('btn-logout').onclick=async()=>{
  await apiFetch('/api/auth/logout',{method:'POST'});
  sessionToken=null;
  for(const u of blobCache.values()) URL.revokeObjectURL(u);
  blobCache.clear();
  await checkAuth();
};

async function loadImagePreview(jobId,imgEl){
  if(blobCache.has(jobId)){
    imgEl.src=blobCache.get(jobId);
    return;
  }
  const r=await apiFetch('/api/jobs/'+encodeURIComponent(jobId)+'/output');
  if(!r.ok) return;
  const blob=await r.blob();
  const url=URL.createObjectURL(blob);
  blobCache.set(jobId,url);
  imgEl.src=url;
}

window.downloadJob=async function(jobId,ext){
  const r=await apiFetch('/api/jobs/'+encodeURIComponent(jobId)+'/'+encodeURIComponent(ext));
  if(!r.ok) return;
  const blob=await r.blob();
  const a=document.createElement('a');
  a.href=URL.createObjectURL(blob);
  a.download=jobId+'.'+(ext==='image'?'png':ext);
  a.click();
  setTimeout(()=>URL.revokeObjectURL(a.href),3000);
};

window.revokeNode=async function(nodeId){
  await apiFetch('/api/admin/nodes/'+encodeURIComponent(nodeId)+'/revoke',{method:'POST'});
  tick();
};

window.toggleModel=async function(id,loaded){
  const act=loaded?'unload':'load';
  await apiFetch('/api/models/'+encodeURIComponent(id)+'/'+act,{method:'POST'});
  tick();
};

async function tick(){
  if(!sessionToken) return;
  try{
    const r=await apiFetch('/api/status');
    if(r.status===401){sessionToken=null;await checkAuth();return;}
    const s=await r.json(),m=s.metrics;
    $('metrics').innerHTML=
      card('Connected Workers',m.connected_devices,m.active_workers+' busy · '+m.total_cores+' cores')+
      card('RAM Capacity',(m.total_ram_mb||0)+' MB','SQLite WAL persisted')+
      card('Jobs',m.completed_jobs+' done',m.running_jobs+' running · '+m.failed_jobs+' failed')+
      card('Tasks',m.successful_tasks,m.requeues+' requeues · '+m.failed_tasks+' failed')+
      card('Throughput',m.throughput_tasks_per_min+' /m',m.generated_frames+' frames')+
      card('Compute Hours*',m.compute_hours_reported,'uptime '+m.uptime_s+'s');

    $('nodes').innerHTML=s.nodes.map(n=>\`<div class="card">
      <div class="row"><b>\${esc(n.name)}</b><span class="pill \${esc(n.state)}">\${esc(n.state)}</span></div>
      <div class="k" style="margin-top:6px">\${esc(n.platform)} · \${esc(n.cores??'?')} cores · \${esc(n.ram_mb??'?')} MB</div>
      <div class="k">GPUs: \${esc((n.gpus&&n.gpus.length)?n.gpus.join(','):'none')} · NPU: \${esc(n.npu)}</div>
      <div class="k">temp \${esc(n.temp_c??'n/a')}°C · batt \${esc(n.battery_pct??'n/a')}% \${n.charging?'(chg)':''}</div>
      <div class="k">bench \${esc(n.bench_ms??'?')}ms · ewma \${esc(n.ewma_ms_per_mpix??'?')}ms/MP</div>
      <div class="k">done \${esc(n.completed)} · fail \${esc(n.failed)} · seen \${esc(n.last_seen_s)}s</div>
      <div class="row" style="margin-top:8px"><span class="k">\${esc(n.backends.join(', '))}</span>
      \${!n.revoked?\`<button class="ghost" onclick="revokeNode('\${esc(n.id)}')">Revoke</button>\`:''}</div>
    </div>\`).join('')||'<div class="card k">No nodes paired yet</div>';

    const models=(s.ai&&s.ai.models)||[];
    $('ai-models').innerHTML=models.map(mod=>\`<div class="card">
      <div class="row"><b>\${esc(mod.name)}</b><span class="pill \${mod.installed?'ok':'warn'}">\${mod.installed?(mod.loaded?'loaded':'ready'):'weights missing'}</span></div>
      <div class="k" style="margin-top:6px">\${esc(mod.id)} · backend=\${esc(mod.backend)} · minRAM=\${esc(mod.minRamMb)}MB</div>
      <div class="k">provider=\${esc(mod.executionProvider||'none')} · license=\${esc(mod.license)}</div>
      <div class="k" style="text-transform:none;margin-top:4px">\${esc(mod.statusMessage)}</div>
      \${mod.backend==='onnx'&&mod.installed?\`<div style="margin-top:8px"><button class="ghost" onclick="toggleModel('\${esc(mod.id)}',\${mod.loaded})">\${mod.loaded?'Unload Model':'Preload Model'}</button></div>\`:''}
    </div>\`).join('');

    $('jobs').innerHTML=s.jobs.map(j=>{
      const p=j.total?100*j.done/j.total:0;
      const outKind=j.outputs.includes('image')?'image':j.outputs.includes('gif')?'gif':null;
      const coh=j.params&&j.params.temporal_coherence;
      return \`<div class="card" style="margin-bottom:12px">
        <div class="row"><b>\${esc(j.id)} · \${esc(j.model_id)}</b><span class="pill">\${esc(j.kind)} · \${esc(j.partition_mode)} · \${esc(j.status)}</span></div>
        <div class="prog \${j.status=='done'?'done':''}"><i style="width:\${p}%"></i></div>
        <div class="k">\${j.done}/\${j.total} tasks · \${j.elapsed_s}s \${j.eta_s?'(ETA '+j.eta_s+'s)':''} · sched=\${esc(j.scheduler_mode)} · per_node=\${esc(JSON.stringify(j.per_node))}</div>
        \${j.prompt?\`<div class="k" style="text-transform:none">prompt: \${esc(j.prompt)}</div>\`:''}
        \${coh?\`<div class="k">temporal coherence: adj=\${esc(coh.adjacentDelta)} dist=\${esc(coh.distantDelta)} coherent=\${esc(coh.coherent)}</div>\`:''}
        \${j.error?\`<div class="k warn">error: \${esc(j.error)}</div>\`:''}
        \${outKind?\`<img data-job="\${esc(j.id)}" alt="output"><div class="row" style="margin-top:8px">\${j.outputs.map(o=>\`<button class="ghost" onclick="downloadJob('\${esc(j.id)}','\${esc(o)}')">Download \${esc(o.toUpperCase())}</button>\`).join('')}</div>\`:''}
      </div>\`;
    }).join('');

    document.querySelectorAll('img[data-job]').forEach(el=>loadImagePreview(el.dataset.job,el));

    const sec=s.security||{};
    $('sec-panel').innerHTML=\`<div class="k">TLS: \${sec.tls_enabled?'ACTIVE ('+esc((sec.tls_fingerprint||'').slice(0,16))+'...)':'PROXY/LOCAL'} · Sessions: \${esc(sec.active_sessions)}</div>
    <div class="k">Rate-limited: \${esc(sec.rate_limited_requests)} · Auth rejected: \${esc(sec.rejected_auth_requests)} · Active conns: \${esc(sec.active_connections)}/\${esc(sec.max_connections)}</div>\`;

    const attempts=(s.recent_attempts||[]).slice(0,20).reverse();
    if(attempts.length>1){
      const maxMs=Math.max(1,...attempts.map(a=>a.render_ms||1));
      const pts=attempts.map((a,i)=>((i/(attempts.length-1))*310+5)+','+(66-((a.render_ms||1)/maxMs)*56)).join(' ');
      $('lat-chart').innerHTML=\`<polyline fill="none" stroke="#C8A96B" stroke-width="2" points="\${pts}"/>\`;
    }

    $('audit-body').innerHTML=(s.audit_events||[]).slice(0,10).map(ev=>\`<tr>
      <td>\${esc(ev.actor)}</td><td>\${esc(ev.action)}</td><td>\${esc(ev.outcome)}</td><td>\${esc(ev.target)}</td>
    </tr>\`).join('');

    const running=s.jobs.filter(j=>j.status=='running');
    $('bar').style.width=running.length?(100*running[0].done/running[0].total)+'%':'0';
  }catch(e){}
}

$('f').onsubmit=async e=>{
  e.preventDefault();
  const k=$('kind').value, n=+$('n').value, modelId=$('model_id').value;
  const params={
    width:+$('w').value,
    height:+$('h').value,
    seed:+$('seed').value,
    model_id:modelId,
    partition_mode:$('partition_mode').value,
    scheduler_mode:$('scheduler_mode').value,
    prompt:$('prompt').value
  };
  if(k==='image'){params.tiles=n;}else{params.frames=n;params.fps=+$('fps').value;}
  const r=await apiFetch('/api/jobs',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({kind:k,params})});
  const j=await r.json();
  $('msg').textContent=r.ok?'Queued '+j.job_id:('Error: '+j.error);
  tick();
};

checkAuth();
setInterval(tick,1500);
</script></body></html>`;
