import React,{useEffect,useState} from 'react';
export function Stages({mission,report,stale}){
 const records=report?.incident.id===mission.event_id?report:null;
 const has=kind=>records?.timeline.some(t=>t.kind===kind&&JSON.parse(t.detail).mission_id===mission.id);
 const images=records?.evidence.filter(i=>i.mission_id===mission.id&&i.event_id===mission.event_id)||[];
 const steps=[['Proposed',true],['Authorized',has('MISSION_AUTHORIZED')],['Inspection complete',mission.status==='COMPLETED'],['Camera requested',has('CAMERA_REQUESTED')],['Evidence received',images.length>0]];
 return <div className="stage-track">
 <ol aria-label="Inspection progress">{steps.map(([label,done],index)=><li key={label} data-done={!!done}>
 <span aria-hidden="true">{done?'✓':index+1}</span><span className="sr-only">{done?'Recorded':'Unconfirmed'} </span>{index===2&&mission.status==='RUNNING'?'Inspection running':label}</li>)}</ol>
 {stale&&<small>Last known record · updates unavailable</small>}
 {['ABORTED','FAILED','CANCELLED'].includes(mission.status)&&<small>Inspection stopped · no automatic restart</small>}
 </div>
}

export function LiveStages({mission,core}){
 const [record,set]=useState(null);
 const [failed,fail]=useState(false);
 const id=mission.event_id;
 useEffect(()=>{
  let closed=false,timer,controller;
  async function read(){
   controller=new AbortController();
   const timeout=setTimeout(()=>controller.abort(),3500);
   try{
    const res=await fetch('/api/v1/incidents/'+encodeURIComponent(id),{signal:controller.signal});
    if(!res.ok)throw Error();
    const value=await res.json();
    if(value.incident.id!==id)throw Error();
    if(!closed){set(value);fail(false);}
   }catch{if(!closed)fail(true);}
   finally{clearTimeout(timeout);if(!closed)timer=setTimeout(read,1000);}
  }
  read();
  return ()=>{closed=true;clearTimeout(timer);controller?.abort();};
 },[id]);
 return <Stages mission={mission} report={record} stale={failed||core.connectionFailed||!core.state.gateway_connected}/>;
}

