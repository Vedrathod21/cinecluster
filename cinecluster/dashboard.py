"""Single-file, offline-first dashboard (no external fonts/scripts) styled with
the Cloud Dynasty design tokens. Respects prefers-reduced-motion."""
HTML = r"""<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>CINECLUSTER · Cloud Dynasty</title><style>
:root{--cd-black:#030509;--cd-midnight:#080F1D;--cd-surface:#101827;--cd-ivory:#F4F3EF;
--cd-muted:#929CAB;--cd-silver:#D9E0E8;--cd-platinum:#AAB7C8;--cd-gold:#C8A96B;--cd-blue:#315D91;
--cd-violet:#6550A0;--cd-border:#252F3D;--cd-heading:"Cormorant Garamond",Georgia,serif;
--cd-body:"Manrope",system-ui,sans-serif;--cd-label:"IBM Plex Mono",ui-monospace,monospace;
--cd-radius:14px;--cd-transition:400ms ease}
*{box-sizing:border-box}body{margin:0;background:radial-gradient(1200px 600px at 70% -10%,#0d1a33 0,var(--cd-black) 60%) fixed;
color:var(--cd-ivory);font:15px/1.55 var(--cd-body)}
header{position:sticky;top:0;z-index:5;display:flex;align-items:center;gap:12px;padding:12px 20px;
background:#080F1Dcc;backdrop-filter:blur(12px);border-bottom:1px solid var(--cd-border)}
header svg{width:38px;height:38px}.brand{font-family:var(--cd-heading);font-size:24px;letter-spacing:.14em}
.tag{font:11px var(--cd-label);letter-spacing:.22em;text-transform:uppercase;color:var(--cd-muted)}
.bar{position:fixed;top:0;left:0;height:2px;background:linear-gradient(90deg,var(--cd-blue),var(--cd-violet),var(--cd-gold));width:0;z-index:9;transition:width var(--cd-transition)}
main{max-width:1100px;margin:0 auto;padding:24px 16px 80px}
h2{font:500 28px var(--cd-heading);margin:32px 0 12px;letter-spacing:.04em}
h2 small{font:11px var(--cd-label);letter-spacing:.22em;color:var(--cd-gold);margin-right:10px}
.grid{display:grid;gap:12px;grid-template-columns:repeat(auto-fit,minmax(150px,1fr))}
.card{background:linear-gradient(160deg,#101827cc,#080F1Dcc);border:1px solid var(--cd-border);
border-radius:var(--cd-radius);padding:14px 16px;transition:transform var(--cd-transition),border-color var(--cd-transition)}
.card:hover{transform:translateY(-2px);border-color:var(--cd-platinum)}
.k{font:11px var(--cd-label);letter-spacing:.18em;text-transform:uppercase;color:var(--cd-muted)}
.v{font:500 30px var(--cd-heading);color:var(--cd-silver)}
.pill{display:inline-block;padding:1px 10px;border:1px solid var(--cd-border);border-radius:99px;font:11px var(--cd-label);letter-spacing:.1em}
.idle{color:#7fd1a8}.busy{color:var(--cd-gold)}.throttled{color:#e08a6b}.offline{color:var(--cd-muted)}
.prog{height:6px;background:var(--cd-border);border-radius:9px;overflow:hidden;margin:8px 0}
.prog i{display:block;height:100%;background:linear-gradient(90deg,var(--cd-blue),var(--cd-violet));transition:width var(--cd-transition)}
.prog.done i{background:linear-gradient(90deg,var(--cd-silver),var(--cd-gold))}
input,select,button{font:13px var(--cd-label);background:var(--cd-midnight);color:var(--cd-ivory);
border:1px solid var(--cd-border);border-radius:10px;padding:8px 10px;max-width:100%}
button{cursor:pointer;background:transparent;border-color:var(--cd-gold);color:var(--cd-gold)}
button:hover{background:#C8A96B22}
form{display:flex;flex-wrap:wrap;gap:8px;align-items:center}
img{max-width:100%;border-radius:10px;border:1px solid var(--cd-border);margin-top:8px}
.row{display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap}
footer{margin-top:48px;text-align:center;font:italic 22px var(--cd-heading);color:var(--cd-platinum)}
@media(prefers-reduced-motion:reduce){*{transition:none!important;animation:none!important}}
</style></head><body><div class="bar" id="bar"></div>
<header><svg viewBox="0 0 120 120"><circle cx="60" cy="60" r="54" fill="none" stroke="#AAB7C8" stroke-width="2"/>
<path d="M30 78 L38 46 L50 64 L60 36 L70 64 L82 46 L90 78 Z" fill="#C8A96B33" stroke="#C8A96B" stroke-width="2.4" stroke-linejoin="round"/>
<path d="M28 86 Q44 76 60 86 Q76 76 92 86" fill="none" stroke="#D9E0E8" stroke-width="2.6"/></svg>
<div><div class="brand">CINECLUSTER</div><div class="tag">A Cloud Dynasty venture · Beyond Boundaries, Beyond Time</div></div></header>
<main>
<h2><small>01</small>Impact</h2><div class="grid" id="metrics"></div>
<h2><small>02</small>Nodes</h2><div class="grid" id="nodes"></div>
<h2><small>03</small>Commission a job</h2><div class="card"><form id="f">
<select id="kind"><option value="image">image (tiles)</option><option value="video">video (frames)</option></select>
<input id="w" size="5" value="640" title="width"><input id="h" size="5" value="360" title="height">
<input id="n" size="4" value="8" title="tiles / frames"><input id="seed" size="4" value="1" title="seed">
<input id="secret" type="password" placeholder="admin secret" size="14"><button>Submit</button></form>
<div class="tag" id="msg" style="margin-top:8px"></div></div>
<h2><small>04</small>Jobs</h2><div id="jobs"></div>
<div class="tag" style="margin-top:24px">* compute time is self-reported by workers (render time only), not independently measured. Energy is not measured.</div>
<footer>We were never made to fit the sky.</footer></main>
<script>
const $=id=>document.getElementById(id);let shown={};
const esc=s=>String(s).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
function card(k,v){return `<div class="card"><div class="k">${k}</div><div class="v">${v}</div></div>`}
async function tick(){try{const s=await (await fetch('/api/status')).json(),m=s.metrics;
$('metrics').innerHTML=card('Connected devices',m.connected_devices)+card('Successful tasks',m.successful_tasks)
+card('Generated frames',m.generated_frames)+card('Compute hours*',m.compute_hours_reported)+card('Requeues',m.requeues);
$('nodes').innerHTML=s.nodes.map(n=>`<div class="card"><div class="row"><b>${esc(n.name)}</b><span class="pill ${n.state}">${n.state}</span></div>
<div class="k">${esc(n.platform)} · ${n.cores??'?'} cores · ${n.ram_mb??'?'} MB</div>
<div class="k">temp ${n.temp_c??'n/a'}°C · batt ${n.battery_pct??'n/a'}% · bench ${n.bench_ms??'?'} ms</div>
<div class="k">done ${n.completed} · failed ${n.failed}</div></div>`).join('')||'<div class="card k">No nodes paired yet</div>';
$('jobs').innerHTML=s.jobs.map(j=>{const p=j.total?100*j.done/j.total:0,o=j.outputs.includes('image')?'image':j.outputs.includes('gif')?'gif':null;
return `<div class="card" style="margin-bottom:12px"><div class="row"><b>${j.id}</b><span class="pill">${j.kind} · ${j.status}</span></div>
<div class="prog ${j.status=='done'?'done':''}"><i style="width:${p}%"></i></div>
<div class="k">${j.done}/${j.total} tasks · ${j.elapsed_s}s · ${esc(JSON.stringify(j.per_node))}</div>
${o?`<img src="/api/jobs/${j.id}/output" alt="output">`:''}</div>`}).join('');
const r=s.jobs.filter(j=>j.status=='running');$('bar').style.width=r.length?(100*r[0].done/r[0].total)+'%':'0';
}catch(e){}}
$('f').onsubmit=async e=>{e.preventDefault();const k=$('kind').value,n=+$('n').value,
params={width:+$('w').value,height:+$('h').value,seed:+$('seed').value};params[k=='image'?'tiles':'frames']=n;
const r=await fetch('/api/jobs',{method:'POST',headers:{'Authorization':'Bearer '+$('secret').value,'Content-Type':'application/json'},
body:JSON.stringify({kind:k,params})});const j=await r.json();$('msg').textContent=r.ok?'Queued '+j.job_id:('Error: '+j.error);tick()};
tick();setInterval(tick,1000);
</script></body></html>"""
