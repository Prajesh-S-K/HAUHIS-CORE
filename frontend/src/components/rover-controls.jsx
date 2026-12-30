import {LiveStages} from './inspection';
import React from 'react';
import {ArrowUp,ArrowDown,ArrowLeft,ArrowRight,ArrowUpRight,LockKeyhole,Unlock,RotateCcw,OctagonX,Route,Camera,ShieldAlert,Radio} from 'lucide-react';
import {Card,CardHeader,CardTitle,CardDescription,CardContent} from './ui/card';
import {Button} from './ui/button';
import {StatusBadge} from './device-cards';
const DIRECTIONS=[['FORWARD',ArrowUp],['LEFT',ArrowLeft],['BACKWARD',ArrowDown],['RIGHT',ArrowRight]];
export function RoverControls({core}){
 const {state,armed,operatorKey,setOperatorKey,act,api,arm,stop,command,held}=core;
 const [manualRoverEnabled,setManualRoverEnabled]=React.useState(false);
 React.useEffect(()=>{
  if(state?.mode==='telemetry'){
   setManualRoverEnabled(false);
   return undefined;
  }
  const controller=new AbortController();
  let active=true;
  (async()=>{
   try{
    const res=await fetch('/api/v1/manual-rover/config',{cache:'no-store',signal:controller.signal});
    if(!res?.ok){
     if(active)setManualRoverEnabled(false);
     return;
    }
    const data=await res.json();
    if(active)setManualRoverEnabled(data?.enabled===true);
   }catch{
    if(active)setManualRoverEnabled(false);
   }
  })();
  return()=>{active=false;controller.abort();};
 },[state?.mode]);
 if(state?.mode==='telemetry'){
  return <Card className="panel"><CardHeader><div><CardTitle>Rover operations unavailable</CardTitle><CardDescription>LIVE S3 READ ONLY mode</CardDescription></div><span className="control-icon"><LockKeyhole size={22}/></span></CardHeader><CardContent><div className="route-notice"><ShieldAlert size={18}/><div><strong>Read-only telemetry mode</strong><p>R01 rover and R01-CAM camera are unavailable. Reset, operator authorization, manual drive, bounded inspections, WebSocket control, and stop commands are disabled both in the UI and on the server.</p></div></div></CardContent></Card>;
 }
 const latched=state?.control.emergency_latched;
 return <div className="rover-layout">
  <Card className="panel"><CardHeader><div><CardTitle>{latched?'Emergency latch active':armed?'Operator authorized':'Motion locked'}</CardTitle><CardDescription>R01 · deliberate authorization required</CardDescription></div><span className={'control-icon '+(armed?'authorized':'')} >{armed?<Unlock size={22}/>:<LockKeyhole size={22}/>}</span></CardHeader><CardContent>
   <div className={'control-state '+(latched?'latched':armed?'authorized':'')}><span className="status-dot"/>{latched?'Reset the emergency latch to begin':armed?'Active operator connection':'Movement is not authorized'}</div>
   {state?.mode==='hardware'&&<label className="field">Operator key<input type="password" value={operatorKey} onChange={e=>setOperatorKey(e.target.value)} autoComplete="off"/></label>}
   <div className="control-actions"><Button variant="outline" onClick={()=>act(()=>api('control/reset',{}))}><RotateCcw/>Reset latch</Button><Button disabled={armed||latched||!state} onClick={arm}><Unlock/>Authorize operator</Button></div>
   <div className="drive" aria-label="Held manual driving controls">{DIRECTIONS.map(([d,Icon])=><Button variant="outline" disabled={!armed} key={d} className={'drive-key '+d.toLowerCase()} aria-label={`Hold ${d}`} onPointerDown={e=>{if(e.button!==0)return;e.preventDefault();e.currentTarget.setPointerCapture(e.pointerId);held.current=d;command({action:'MOVE',direction:d,speed_pct:20,ttl_ms:300});}} onPointerUp={()=>stop()} onPointerCancel={()=>stop()} onLostPointerCapture={()=>{if(held.current)stop();}}><Icon/><span>{d}</span></Button>)}<div className="drive-center"><span>R01</span><small>20% speed</small></div></div>
   <Button variant="outline" className="stop-button" onClick={()=>stop()}><OctagonX/>STOP & disarm</Button>
   <div className="control-facts"><div><strong>100 ms</strong><span>MOVE refresh</span></div><div><strong>≤300 ms</strong><span>Command lifetime</span></div><div><strong>1 second</strong><span>Operator timeout</span></div></div>
   <p className="small-note"><ShieldAlert size={15}/>Hold a direction to drive. Release, blur, hidden tab or disconnect stops and disarms. Re-arm deliberately. Unavailable bumper data blocks movement.</p>
  </CardContent></Card>
  <div className="mission-column">
   {manualRoverEnabled&&<Card className="panel mb-6" aria-label="Live hotspot rover"><CardHeader><div><CardTitle>Live hotspot rover</CardTitle><CardDescription>Separate from simulator controls</CardDescription></div><span className="neutral-badge">Hotspot V2</span></CardHeader><CardContent>
    <div className="route-notice"><Radio size={18}/><div><strong>Manual driving &amp; supervised timed sequences</strong><p>Opens the standalone live rover controller in this tab. Simulator controls and authorization remain separate.</p></div></div>
    <div className="mt-3"><Button asChild variant="outline" size="sm"><a href="/rover-v2/">Open live rover controller<ArrowUpRight/></a></Button></div>
   </CardContent></Card>}
   <Card className="panel"><CardHeader><div><CardTitle>Inspection missions</CardTitle><CardDescription>Recommended by evidence. Authorized by you.</CardDescription></div><span className="neutral-badge">{state?.missions.length||0} total</span></CardHeader><CardContent>
   <div className="route-notice"><Route size={18}/><div><strong>ROUTE_A · bounded demonstration</strong><p>20% speed · maximum 8 seconds · unverified position. Selecting Authorize bounded inspection explicitly authorizes this supervised timed route.</p></div></div>
   {!state?.missions.length&&<div className="empty-state compact"><Route size={27}/><strong>No inspection recommended</strong><p>A detected hazard creates a mission awaiting your authorization.</p></div>}
   <div className="mission-list">{[...(state?.missions||[])].reverse().map((m,index)=><article className="mission" key={m.id}><div className="mission-top"><span className="mission-symbol"><Route size={17}/></span><StatusBadge status={m.status}/></div><strong>{m.id}</strong><small>{m.event_id}</small><p><Camera size={13}/>Environmental inspection + camera evidence</p>{m.status==='AWAITING_AUTHORIZATION'&&<Button disabled={!armed} onClick={()=>command({action:'START_MISSION',mission_id:m.id,confirm_bounded_demo:true})}><Unlock/>Authorize bounded inspection</Button>}{index===0&&<LiveStages mission={m} core={core}/>}</article>)}</div>
  </CardContent></Card><div className="small-note"><ShieldAlert size={17}/><span>Local obstacle checks, rover watchdog and physical cutoff remain required. No verified rover localization is claimed.</span></div></div>
 </div>;
}
