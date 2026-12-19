import {METRICS,formatValue} from '../lib/telemetry';
import React,{useEffect,useState,useRef} from 'react';
import {motion,useReducedMotion} from 'motion/react';
import {Button} from './ui/button';

import {Stages} from './inspection';
import {readable} from './explore';
export function EvidenceDrawer({report,stale}){
 const [open,set]=useState(false);
 const trigger=useRef(null),close=useRef(null);
 const reduced=useReducedMotion();
 useEffect(()=>{if(open)close.current?.focus();},[open]);
 const dismiss=()=>{set(false);trigger.current?.focus();};
 const created=report.timeline.find(t=>t.kind==='INCIDENT_CREATED');
 const assessment=(created&&JSON.parse(created.detail).assessment)||report.incident.assessment;
 return <><Button ref={trigger} variant="outline" aria-expanded={open} onClick={()=>set(!open)}>Trace evidence</Button>
 {open&&<motion.aside className="trace" aria-label="Evidence trace" initial={reduced?false:{x:28,opacity:.6}} animate={{x:0,opacity:1}} transition={{duration:.18,ease:'easeOut'}} onKeyDown={e=>{if(e.key==='Escape')dismiss();}}>
 <Button ref={close} variant="outline" onClick={dismiss}>Close trace</Button>
 <h2>{report.incident.id}</h2>
 <p>{created?'At detection':'Stored assessment'} · {assessment?.hazard_state||'Unavailable'}</p>
 <ul>{assessment?.reasons?.map((s,i)=><li key={i}>{readable(s)}</li>)}</ul>
 <h3>Last readings at or before detection</h3>
 {!report.readings?.length&&<p>No archived readings available.</p>}
 {report.readings?.map(row=><section key={row.device}><strong>{row.device} · {new Date(row.received*1000).toLocaleString()}</strong>
 {Object.entries(row.sensors).filter(([k])=>METRICS[k]).map(([k,v])=><div key={k}>{METRICS[k].label} · {formatValue(v,METRICS[k].unit)}</div>)}</section>)}
 {report.missions.map(m=><section key={m.id}><strong>{m.id} · {m.status.replaceAll('_',' ')}</strong>
 <Stages mission={m} report={report} stale={stale}/>
 {report.evidence.filter(i=>i.mission_id===m.id&&i.event_id===report.incident.id).map(i=><a key={i.id} href={'/api/v1/evidence/'+encodeURIComponent(i.id)} target="_blank" rel="noreferrer"><img alt={i.id} src={'/api/v1/evidence/'+encodeURIComponent(i.id)}/>{JSON.parse(i.metadata||'{}').simulated?'Simulated image':'Camera image'} · {i.id}</a>)}</section>)}
 </motion.aside>}</>;
}
