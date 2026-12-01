// Run: node tests/a11y.test.js — checks every main screen, light and dark, against WCAG 2.1 A/AA with axe-core.
const http=require('http'),fs=require('fs'),path=require('path');const {chromium}=require('playwright');
const root=path.join(__dirname,'..','public');const axe=fs.readFileSync(require.resolve('axe-core/axe.min.js'),'utf8');
const stub=fs.readFileSync(path.join(__dirname,'supabase-stub.js'),'utf8');
const srv=http.createServer((q,r)=>{const p=path.join(root,decodeURIComponent(q.url.split('?')[0]).replace(/^\/$/,'/index.html'));if(!fs.existsSync(p)||fs.statSync(p).isDirectory()){r.writeHead(404);return r.end();}r.writeHead(200,{'content-type':p.endsWith('.js')?'application/javascript':p.endsWith('.css')?'text/css':'text/html'});fs.createReadStream(p).pipe(r);}).listen(0);
(async()=>{const b=await chromium.launch();const all={};
for(const scheme of (process.argv[2]||'dark,light').split(',')){
const pg=await b.newPage({viewport:{width:390,height:900},colorScheme:scheme});
await pg.addInitScript(t=>{try{localStorage.setItem('threadwell-theme',t)}catch(e){}},scheme);
await pg.route(/supabase-js|cdn\.jsdelivr/,r=>r.fulfill({contentType:'application/javascript',body:stub}));
await pg.goto('http://localhost:'+srv.address().port+'/?demo=1');await pg.waitForTimeout(1500);
await pg.addScriptTag({content:axe});
await pg.evaluate(async()=>{const ds=n=>{const d=new Date();d.setDate(d.getDate()-n);return toDs(d)};
await applyMyChartData({notes:[],meds:[],results:[{name:'Duke',ok:true}],labs:[{name:'A1c',date:ds(100),value:'8.1',num:8.1,unit:'%',flag:'high',source:'Duke'},{name:'A1c',date:ds(5),value:'7.4',num:7.4,unit:'%',flag:'high',range:'4–5.6',source:'Duke'},{name:'K',date:ds(5),value:'3.1',num:3.1,flag:'low',source:'Duke'},{name:'LDL',date:ds(200),value:'160',num:160,flag:'high',source:'Duke'},{name:'LDL',date:ds(9),value:'95',num:95,source:'Duke'}],conditions:[{name:'Diabetes',status:'active',since:'2020-01-01',source:'Duke'},{name:'Old',status:'resolved',source:'Duke'}],allergies:[{name:'Penicillin',reaction:'Hives',source:'Duke'}]});
ensureExtras();state.visitNotes.push({id:'mc_t',date:ds(15),doctor:'Dr',note:'Visit',seen:true,undone:false,changes:[{medId:'',medName:'Topiramate',from:'25 mg',to:'50 mg',applied:true,undone:false}]});});
for(const v of ['home','log','trends','insights','appointments','report','library','feedback','fitness','meds']){
  await pg.evaluate(v=>{try{switchView(v)}catch(e){}},v);await pg.waitForTimeout(250);
  const res=await pg.evaluate(async()=>{const r=await axe.run(document,{runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21a','wcag21aa']},resultTypes:['violations']});
    return r.violations.map(x=>({id:x.id,impact:x.impact,help:x.help,nodes:x.nodes.filter(n=>{const el=document.querySelector(n.target[0]);return el&&el.offsetParent!==null||n.target[0]==='html';}).map(n=>n.target.join(' ')+' :: '+(n.failureSummary||'').split('\n').slice(1,2).join('').slice(0,140))}))
      .filter(x=>x.nodes.length);});
  for(const x of res){const k=scheme+' '+x.id+' ('+x.impact+'): '+x.help; all[k]=all[k]||new Set(); x.nodes.forEach(n=>all[k].add(v+' | '+n));}
}
for(const st of ['consent','survey','week4']){
  await pg.evaluate(async st=>{await openSettings();pilotState=st==='consent'?{enabled:true,enrolled:false,researcher:'R',contact:'c'}:{enabled:true,enrolled:true,baseline_done:st==='week4',week4_done:false,consented_at:new Date(Date.now()-(st==='week4'?29:1)*864e5).toISOString()};showSetPane('study');},st);
  await pg.waitForTimeout(200);
  const res=await pg.evaluate(async()=>{const r=await axe.run(document.getElementById('accountOverlay'),{runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21a','wcag21aa']},resultTypes:['violations']});return r.violations.map(x=>({id:x.id,impact:x.impact,help:x.help,nodes:x.nodes.map(n=>n.target.join(' ')+' :: '+(n.failureSummary||'').split('\n').slice(1,2).join('').slice(0,140))}));});
  for(const x of res){const k=scheme+' '+x.id+' ('+x.impact+'): '+x.help; all[k]=all[k]||new Set(); x.nodes.forEach(n=>all[k].add('study-'+st+' | '+n));}
  await pg.evaluate(()=>{document.getElementById('accountOverlay').classList.add('hidden');});
}
}
for(const [k,s] of Object.entries(all)){console.log('\n## '+k+' — '+s.size);[...s].slice(0,12).forEach(n=>console.log('  '+n));}
const n=Object.keys(all).length;console.log(n?'\n'+n+' accessibility problem types found':'Accessibility: 0 WCAG 2.1 AA violations on 10 screens, light and dark');process.exitCode=n?1:0;
await b.close();srv.close();})();
