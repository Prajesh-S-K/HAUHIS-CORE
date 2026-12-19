import React,{useEffect,useState,useMemo} from 'react';
import {METRICS,formatValue} from '../lib/telemetry';
import {Spark,readable} from './explore';

export default function Replay({report}){
 const id=report.incident.id;
 const [rows,set]=useState(null),[cursor,seek]=useState(0),[playing,play]=useState(false);
 const [metric,change]=useState('displacement_pct');
 useEffect(()=>{
  const controller=new AbortController();
  fetch('/api/v1/incidents/'+encodeURIComponent(id)+'/replay',{signal:controller.signal})
   .then(r=>{if(!r.ok)throw Error();return r.json();})
   .then(set).catch(()=>{if(!controller.signal.aborted)set(false);});
  return ()=>controller.abort();
 },[id]);
 const frames=useMemo(()=>[...(rows||[]),...report.timeline.filter(t=>t.kind!=='ACK')].sort((a,b)=>a.time-b.time),[rows,report.timeline]);
 useEffect(()=>{
  if(!playing)return;
  if(cursor>=frames.length-1){play(false);return;}
  const timer=setTimeout(()=>seek(cursor+1),550);
  return ()=>clearTimeout(timer);
 },[playing,cursor,frames.length]);
 const frame=frames[cursor];
 const go=i=>{play(false);seek(i);};
 const detail=frame?.detail?JSON.parse(frame.detail):{};
 const image=report.evidence.find(i=>i.id===detail.image_id&&i.event_id===id);
 return <section className="archive"><h3>Recorded incident · read only</h3>
 <p>Fixed nodes · 30 s before to 60 s after detection, up to 180 samples per node. Events include later milestones. Playback advances one record at a time.</p>
 {rows===false&&<p role="alert">Readings unavailable. Showing recorded events only.</p>}
 {rows===null?<p>Loading readings…</p>:!frame?<p>No recorded frames available.</p>:<>
 <div className="layers"><button disabled={!cursor} onClick={()=>go(cursor-1)}>Previous</button>
 <button onClick={()=>{if(cursor===frames.length-1)seek(0);play(!playing);}}>{playing?'Pause':'Play records'}</button>
 <button disabled={cursor===frames.length-1} onClick={()=>go(cursor+1)}>Next</button>
 <select aria-label="Replay sensor" value={metric} onChange={e=>change(e.target.value)}>{Object.entries(METRICS).slice(0,8).map(([k,v])=><option key={k} value={k}>{v.label}</option>)}</select></div>
 <input type="range" aria-label="Historical record" min="0" max={frames.length-1} value={cursor} onChange={e=>go(Number(e.target.value))}/>
 <div className="replay-lines">{['N01','N02'].map(device=>{
  const samples=frames.slice(0,cursor+1).filter(f=>f.device===device).slice(-40).map(f=>({...f,received:f.time}));
  const last=samples.at(-1);
  return <div key={device}><strong>{device} · {formatValue(last?.sensors[metric],METRICS[metric].unit)}</strong>
   <Spark history={samples} metric={metric} stale={3}/><small>{last?'Recorded '+new Date(last.time*1000).toLocaleTimeString():'No sample yet'}</small></div>
 })}</div>
 <time>{new Date(frame.time*1000).toLocaleString()}</time>
 <h3>{frame.kind?frame.kind.replaceAll('_',' '):frame.device+' · '+formatValue(frame.sensors[metric],METRICS[metric].unit)}</h3>
 {detail.assessment?.reasons?.map((r,i)=><p key={i}>{readable(r)}</p>)}
 {detail.mission_id&&<code>{detail.mission_id}</code>}
 {image&&<a href={'/api/v1/evidence/'+encodeURIComponent(image.id)} target="_blank" rel="noreferrer"><img src={'/api/v1/evidence/'+encodeURIComponent(image.id)} alt={'Recorded '+image.id}/>{JSON.parse(image.metadata||'{}').simulated?'Simulated image':'Camera evidence'} · {image.id}</a>}
 <div className="steps">{frames.map((f,i)=>f.kind&&<button key={f.id} aria-pressed={cursor===i} onClick={()=>go(i)}>{f.kind.replaceAll('_',' ')} · {new Date(f.time*1000).toLocaleTimeString()}</button>)}</div>
 </>}</section>
}
