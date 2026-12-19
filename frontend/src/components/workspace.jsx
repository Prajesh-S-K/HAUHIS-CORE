import React,{useState,useEffect,useRef} from 'react';
import {METRICS,formatValue} from '../lib/telemetry';
import {Search,Pin,Volume2,VolumeX,Maximize,Minimize} from 'lucide-react';

function saved(key,fallback){
 try{return JSON.parse(localStorage.getItem('hauhis-'+key))??fallback;}catch{return fallback;}
}
function remember(key,value){
 try{localStorage.setItem('hauhis-'+key,JSON.stringify(value));}catch{}
}
function Guide({core,navigate,end}){
 const s=core.state,a=s.assessments.ZONE_A;
 const id=a?.event_id;
 const mission=s.missions.filter(m=>m.event_id===id).at(-1);
 const scenario=name=>core.act(()=>core.api('simulator/scenario',{scenario:name}));
 const blocked=core.armed||s.control.armed||core.connectionFailed||!s.gateway_connected;
 const [step,go]=useState(0);
 const steps=[
 ['Observe','Check the two fixed nodes. Normal readings do not clear an open incident.',<button disabled={blocked} onClick={()=>scenario('normal')}>Set normal readings</button>],
 ['Trigger','Introduce structural departures. Wait for the persistence rule to register a warning.',<button disabled={blocked} onClick={()=>scenario('hazard')}>Simulate hazard</button>],
 ['Investigate','Select Anomalies, Fusion and Confidence in the decision explorer.',<button onClick={()=>document.querySelector('.logic')?.scrollIntoView({block:'center'})}>Show decision</button>],
 ['Inspect','In Rover operations, reset the latch if needed, authorize the operator, then authorize the bounded route. Stay there until it finishes.',<button disabled={!id} onClick={()=>navigate('control')}>View rover operations</button>],
 ['Review','After the mission finishes, open the report and check the camera image. Use Replay incident to revisit the detection.',<button disabled={!id||blocked||mission?.status==='RUNNING'} onClick={()=>{core.loadReport(id);navigate('incidents');}}>View report</button>],
 ['Recover','Restore normal readings. Confirm resolution in the incident report once fresh data has recovered.',<button disabled={blocked} onClick={()=>scenario('normal')}>Restore readings</button>]
 ];
 const [title,hint,action]=steps[step];
 return <section className="tour"><div><strong>Simulator guide · {step+1}/6 · {title}</strong><p>{hint}</p>
 <small>{core.armed?'Disarm after inspection to continue the guide':blocked?'Scenario changes locked':a?.current_state||'Waiting'} · {mission?.status.replaceAll('_',' ')||'No mission'} · Ending the guide leaves the scenario unchanged.</small></div>
 <div className="tools">{action}<button disabled={!step||core.armed} onClick={()=>go(step-1)}>Back</button>{step<5&&<button disabled={core.armed} onClick={()=>{if(step===1)navigate('overview');go(step+1);}}>Next</button>}<button disabled={core.armed} onClick={end}>End guide</button></div></section>
}

export function WorkspaceTools({core,page,navigate,nav,drawer}){
 const [search,show]=useState(false),[query,type]=useState(''),[guide,tour]=useState(false);
 const [pins,pin]=useState(()=>{const v=saved('pins',[]);return Array.isArray(v)?v.filter(p=>typeof p==='string'&&Object.hasOwn(METRICS,p.split(':')[1])).slice(0,6):[];});
 const [split,size]=useState(()=>Math.min(66,Math.max(40,Number(saved('split',58))||58)));
 const [focus,zoom]=useState('all'),[exhibit,display]=useState(false),[sound,mute]=useState(false);
 const audio=useRef(null),previous=useRef(null),launcher=useRef(null),input=useRef(null);
 const s=core.state,condition=s?.assessments.ZONE_A?.hazard_state;
 const simulator=s?.mode==='simulator';
 const current=core.selected+':'+core.metric;
 const overview=page==='overview';
 const close=()=>{show(false);launcher.current?.focus();};
 useEffect(()=>{
  const root=document.querySelector('.app-shell');
  root.dataset.focus=overview?focus:'all';root.style.setProperty('--plan-share',split+'%');
  root.classList.toggle('exhibition',exhibit);
 },[overview,focus,split,exhibit]);
 useEffect(()=>{if(page!=='overview')zoom('all');show(false);},[page]);
 useEffect(()=>{if(search)input.current?.focus();else type('');},[search]);
 useEffect(()=>{
  function key(e){
   if(drawer)return;
   if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='k'){e.preventDefault();if(!core.armed){if(search)close();else show(true);};}
   if(e.key==='Escape'&&!e.defaultPrevented&&!e.target?.closest?.('.trace')){if(search)close();else if(focus!=='all')zoom('all');else if(!document.fullscreenElement)display(false);}
  }
  window.addEventListener('keydown',key);return()=>window.removeEventListener('keydown',key);
 },[drawer,core.armed,search,focus]);
 useEffect(()=>{const sync=()=>display(Boolean(document.fullscreenElement));document.addEventListener('fullscreenchange',sync);return()=>document.removeEventListener('fullscreenchange',sync);},[]);
 async function screenMode(){
  if(exhibit){display(false);if(document.fullscreenElement)await document.exitFullscreen().catch(()=>{});}
  else{display(true);try{await document.documentElement.requestFullscreen?.();}catch{/* In-page presentation remains available. */}}
 }
 function tone(hz){
  const ctx=audio.current;if(!ctx||ctx.state!=='running')return;
  const osc=ctx.createOscillator(),gain=ctx.createGain();
  osc.frequency.value=hz;osc.connect(gain);gain.connect(ctx.destination);
  gain.gain.setValueAtTime(.045,ctx.currentTime);gain.gain.exponentialRampToValueAtTime(.001,ctx.currentTime+.25);
  osc.start();osc.stop(ctx.currentTime+.26);
 }
 async function toggle(){
  if(sound){mute(false);return;}
  try{audio.current??=new AudioContext();await audio.current.resume();tone(550);mute(true);}
  catch{core.setError('Audio unavailable in this browser.');}
 }
 useEffect(()=>()=>{audio.current?.close();},[]);
 const completed=s?.missions.filter(m=>m.status==='COMPLETED').at(-1)?.id;
 const event=s?.assessments.ZONE_A?.event_id;
 useEffect(()=>{
  if(!condition||core.connectionFailed)return;
  const prev=previous.current;
  if(sound&&prev){
   if(['WARNING','CRITICAL'].includes(condition)&&(condition!==prev.condition||prev.event!==event))tone(820);
   else if(completed&&prev.completed!==completed)tone(430);
  }
  previous.current={condition,completed,event};
 },[condition,completed,event,sound,core.connectionFailed]);
 function update(list){pin(list);remember('pins',list);}
 function select(id,key){core.setSelected(id);core.setMetric(key);navigate('overview');zoom('trends');}
 const results=search?[...nav.map(n=>[n.label,()=>navigate(n.id)]),...Object.keys(s?.devices||{}).map(id=>[id+' · Device readings',()=>{core.setSelected(id);navigate('devices');}]),...Object.entries(METRICS).map(([k,v])=>[core.selected+' · '+v.label,()=>select(core.selected,k)]),...(s?.incidents||[]).map(i=>[i.id+' · '+i.status,()=>{core.loadReport(i.id);navigate('incidents');}])].filter(([label])=>label.toLowerCase().includes(query.toLowerCase())).slice(0,30):[];
 return <>
 <div className="tools station">
 <button ref={launcher} disabled={core.armed} aria-expanded={search} onClick={()=>show(!search)}><Search/>Find <kbd>⌘ / Ctrl K</kbd></button>
 {overview&&<><select aria-label="Focus view" value={focus} onChange={e=>zoom(e.target.value)}><option value="all">Full overview</option><option value="map">Focus map</option><option value="trends">Focus trends</option><option value="logic">Focus decision</option></select>
 <label className="divider">Map width<input type="range" min="40" max="66" value={split} disabled={focus!=='all'} onChange={e=>{size(+e.target.value);remember('split',+e.target.value);}}/></label></>}
 {(overview||page==='devices')&&<button disabled={!pins.includes(current)&&(pins.length>=6||!Number.isFinite(s?.devices[core.selected]?.sensors[core.metric]))} title={core.selected+' · '+METRICS[core.metric].label} onClick={()=>update(pins.includes(current)?pins.filter(v=>v!==current):[...pins,current])}><Pin/>{pins.includes(current)?'Unpin':'Pin'} {core.selected} · {METRICS[core.metric].label}</button>}
 {simulator&&!guide&&<button disabled={core.armed} onClick={()=>{zoom('all');navigate('overview');tour(true);}}>Start guide</button>}
 <button aria-pressed={sound} onClick={toggle}>{sound?<Volume2/>:<VolumeX/>} Sound {sound?'on':'off'}</button>
 <button disabled={core.armed} onClick={screenMode}>{exhibit?<Minimize/>:<Maximize/>}{exhibit?'Exit exhibition':'Exhibition'}</button>
 </div>
 {search&&<section className="finder" aria-label="Quick search" onBlur={e=>{if(!e.currentTarget.contains(e.relatedTarget)&&e.relatedTarget!==launcher.current)show(false);}}>
 <input ref={input} aria-label="Find pages, sensors or incidents" placeholder="Find pages, sensors or incidents" value={query} onChange={e=>type(e.target.value)} onKeyDown={e=>{if(e.key==='Enter'&&results.length){show(false);results[0][1]();}if(e.key==='ArrowDown'){e.preventDefault();e.target.nextElementSibling?.focus();}}}/>
 {results.map(([label,run])=><button key={label} onClick={()=>{show(false);run();}}>{label}</button>)}{!results.length&&<p>No matches</p>}</section>}
 {guide&&simulator&&<Guide core={core} navigate={navigate} end={()=>tour(false)}/>}
 {overview&&pins.length>0&&<div className="tools pins">{pins.map(p=>{
 const [id,key]=p.split(':'),d=s?.devices[id],m=METRICS[key];
 return <div key={p}><button onClick={()=>select(id,key)}>{id} · {m.label} <strong>{formatValue(d?.sensors[key],m.unit)}</strong> {core.connectionFailed||!s?.gateway_connected?'STALE':d?.health||'OFFLINE'}</button><button aria-label={'Remove '+p} onClick={()=>update(pins.filter(v=>v!==p))}>×</button></div>;
 })}</div>}
 </>
}
