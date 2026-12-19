import React,{useState,useMemo} from 'react';
import {METRICS,formatValue,chartData} from '../lib/telemetry';

export const readable=s=>s.replace(/\b[a-z]+_\w+\b/g,k=>METRICS[k]?.label||k.replaceAll('_',' '));
export function Spark({history,metric,stale}){
 const path=useMemo(()=>{
  const data=chartData(history.slice(-40),metric,stale);
  const values=data.map(p=>p.value).filter(Number.isFinite);
  if(values.length<2)return '';
  const low=Math.min(...values),span=Math.max(...values)-low;
  const start=data[0].time,duration=data.at(-1).time-start;
  return data.map((p,i)=>p.value==null?'':(data[i-1]?.value==null?'M':'L')+
   (duration?146*(p.time-start)/duration:0)+','+(span?32-28*(p.value-low)/span:18)).join(' ');
 },[history,metric,stale]);
 return path?<svg width="146" height="36" viewBox="0 0 146 36" aria-label="Recent trend" role="img"><path d={path} stroke="currentColor" strokeWidth="2" fill="none"/></svg>:<small>Trend unavailable</small>;
}
export function Explorer({core}){
 const [step,set]=useState(0);
 const s=core.state,a=s?.assessments.ZONE_A;
 if(!a)return null;
 const missions=s.missions.filter(m=>m.event_id===a.event_id);
 const stages=[
 ['Validation','Which inputs can we use?',Object.entries(s.devices).map(([id,d])=>id+' · '+d.health+(d.faults.length?' · '+d.faults.map(readable).join(', '):''))],
 ['Anomalies','What crossed a threshold?',[(s.rules.min_samples+' samples over '+s.rules.persistence_s+' s required for persistence'),...(s.anomalies||[]).map(x=>x.device+' · '+readable(x.sensor)+' · '+x.ratio+'× threshold · '+(x.severe?'severe':x.persistent?'persistent':'pending'))]],
 ['Fusion','Which nodes contributed?',[(a.contributing_devices||[]).join(' + ')||'No current contributors','Nearby support within '+s.rules.nearby_m+' m and '+s.rules.correlation_s+' s']],
 ['Risk','How serious is the indication?',[a.hazard_state+' · '+a.risk_score+'/100 · demo index','Current readings · '+a.current_state,'The highest warning remains until resolution.']],
 ['Confidence','What supports the assessment?',[a.confidence_score+'/100 · data health '+a.data_health,...a.reasons.map(readable)]],
 ['Inspection','What was recommended?',missions.map(m=>m.id+' · '+m.status.replaceAll('_',' '))],
 ['Evidence','Where is the record?',[a.event_id||'No associated incident','Incident history links the observations, inspection and camera records.']]
 ];
 return <section className="logic"><h2>How the console reached its decision</h2>
 <div className="steps">{stages.map(([label],i)=><button key={label} aria-pressed={step===i} onClick={()=>set(i)}><code>0{i+1}</code> {label}</button>)}</div>
 <div aria-live="polite">{(core.connectionFailed||!s.gateway_connected)&&<strong>Last known assessment · disconnected</strong>}<h3>{stages[step][1]}</h3>
 {stages[step][2].length?stages[step][2].map((v,i)=><p key={i}>{v}</p>):<p>No inspection proposed.</p>}</div></section>
}
