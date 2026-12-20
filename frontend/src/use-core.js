import {useEffect,useRef,useState} from 'react';

export function useCore(){
 const [state,S]=useState(null),[error,E]=useState(''),[selected,Sel]=useState('N01'),[history,H]=useState([]),[report,R]=useState(null),[rules,Rules]=useState(''),[key,K]=useState(''),[armed,A]=useState(false);
 const [connectionFailed,ConnectionFailed]=useState(false);
 const [historyFailed,hFail]=useState(false),[reportFailed,rFail]=useState(false);
 const [metric,Metric]=useState('displacement_pct');
 const socket=useRef(null),held=useRef(null),generation=useRef(0),busy=useRef(false),modeRef=useRef(null);
 const api=async(path,body,method='POST')=>{if(modeRef.current==='telemetry'&&method!=='GET')throw Error('Read-only S3 telemetry mode: mutations disabled');const r=await fetch('/api/v1/'+path,{method,headers:{'Content-Type':'application/json','X-Operator-Key':key},body:body===undefined?undefined:JSON.stringify(body)});const v=await r.json();if(!r.ok)throw Error(v.detail||'Request failed');return v;};
 const refresh=async()=>{try{const r=await fetch('/api/v1/state');if(!r.ok)throw Error('Backend unavailable');const next=await r.json();modeRef.current=next.mode;if(next.mode==='telemetry'||next.mode==='demo')Metric(m=>m==='displacement_pct'?'temperature_c':m);S(next);ConnectionFailed(false);}catch(e){ConnectionFailed(true);E(e.message);if(modeRef.current!=='telemetry'&&modeRef.current!=='demo')stop();}};
 const stop=(emergency=false)=>{if(modeRef.current==='telemetry')return;generation.current++;held.current=null;A(false);const w=socket.current;socket.current=null;if(w){if(w.readyState===1)w.send(JSON.stringify({action:emergency?'EMERGENCY_STOP':'STOP'}));w.close();}fetch('/api/v1/control/stop',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({emergency})}).catch(()=>{});};
 useEffect(()=>{refresh();const timer=setInterval(refresh,500);const blur=()=>{if(modeRef.current!=='demo')stop();};const visibility=()=>{if(document.hidden&&modeRef.current!=='demo')stop();};window.addEventListener('blur',blur);window.addEventListener('pagehide',blur);document.addEventListener('visibilitychange',visibility);return()=>{clearInterval(timer);window.removeEventListener('blur',blur);window.removeEventListener('pagehide',blur);document.removeEventListener('visibilitychange',visibility);stop();};},[]);
 useEffect(()=>{
   H([]);hFail(false);
   return pollRecord('history/'+selected,1500,H,hFail);
 },[selected]);
 useEffect(()=>{const move=setInterval(()=>{const w=socket.current;if(held.current&&w?.readyState===1&&!document.hidden)w.send(JSON.stringify({action:'MOVE',direction:held.current,speed_pct:20,ttl_ms:300}));},100);
 const heartbeat=setInterval(()=>{const w=socket.current;if(w?.readyState===1&&!document.hidden&&document.hasFocus())w.send(JSON.stringify({action:'OPERATOR_HEARTBEAT'}));},200);return()=>{clearInterval(move);clearInterval(heartbeat);};},[]);
 async function arm(){if(modeRef.current==='telemetry'){E('Read-only S3 telemetry mode: control disabled');return;}if(busy.current)return;busy.current=true;const gen=++generation.current;try{const v=await api('control/arm',{});if(gen!==generation.current)return;const w=new WebSocket(`${location.protocol==='https:'?'wss':'ws'}://${location.host}/api/v1/control/ws`);socket.current=w;w.onopen=()=>{if(gen!==generation.current){w.close();return;}w.send(JSON.stringify({session:v.session}));};w.onmessage=e=>{const m=JSON.parse(e.data);if(m.error){E(m.error);stop();}else if(m.status==='AUTHORIZED')A(true);};w.onclose=()=>{if(socket.current===w){socket.current=null;held.current=null;A(false);}};w.onerror=()=>{E('Operator connection lost');stop();};}catch(e){E(e.message);}finally{busy.current=false;}}
 const act=async(fn)=>{E('');try{await fn();await refresh();}catch(e){E(e.message);}};
 const command=(m)=>{if(modeRef.current==='telemetry'){E('Read-only S3 telemetry mode: commands disabled');return;}if(socket.current?.readyState===1&&armed)socket.current.send(JSON.stringify(m));else E('Arm operator control first');};
 const [reportId,selectReport]=useState(null);
 const request=useRef(0);
 const loadReport=async id=>{
   const version=++request.current;
   selectReport(null);
   if(report?.incident.id!==id)R(null);
   try{
     const result=await readRecord('incidents/'+id,AbortSignal.timeout(5000));
     if(version===request.current){R(result);rFail(false);selectReport(id);}
   }catch(e){if(version===request.current){rFail(true);E(e.message);selectReport(id);}}
 };
 useEffect(()=>{
   if(!reportId)return;
   const version=request.current;
   return pollRecord('incidents/'+reportId,2000,v=>{if(version===request.current)R(v);},rFail,true);
 },[reportId]);
 return {state,error,historyFailed,reportFailed,connectionFailed,setError:E,selected,setSelected:Sel,history,report,setReport:R,rules,setRules:Rules,
   operatorKey:key,setOperatorKey:K,armed,metric,setMetric:Metric,held,api,refresh,stop,arm,act,command,loadReport};
}

async function readRecord(path,signal){
 const response=await fetch('/api/v1/'+path,{signal});
 if(!response.ok)throw Error('Record unavailable');
 return response.json();
}
function pollRecord(path,delay,save,failed,defer=false){
 let closed=false,timer,controller;
 async function read(){
  controller=new AbortController();
  const timeout=setTimeout(()=>controller.abort(),4000);
  try{
   const rows=await readRecord(path,controller.signal);
   if(!closed){save(rows);failed(false);}
  }catch{if(!closed)failed(true);}
  finally{clearTimeout(timeout);if(!closed)timer=setTimeout(read,delay);}
 }
 if(defer)timer=setTimeout(read,delay);else read();
 return ()=>{closed=true;clearTimeout(timer);controller?.abort();};
}
