import {WorkspaceTools} from './components/workspace';
import {Explorer,readable} from './components/explore';
import React,{useEffect,useRef,useState} from 'react';
import {ArrowUpRight,ChevronRight,FileText,Menu,Monitor,Moon,Move,OctagonX,PanelLeftClose,PanelLeftOpen,Radio,Settings2,ShieldAlert,Sun,Wifi,WifiOff,X,LocateOff} from 'lucide-react';
import {useCore} from './use-core';
import {useTheme} from './components/theme-provider';
import {ConnectionsMenu} from './components/connections-menu';
import {Button} from './components/ui/button';
import {DeviceCards,StatusBadge} from './components/device-cards';
import {DeviceReadings} from './components/device-readings';
import {SensorChart} from './components/sensor-chart';
import {ZoneMap} from './components/zone-map';
import {RoutePlanner} from './components/route-planner';
import {DemoDispatchPanel} from './components/demo-dispatch';
import {RoverControls} from './components/rover-controls';
const Incidents=React.lazy(()=>import('./components/incidents').then(m=>({default:m.Incidents})));
import {Engineering} from './components/engineering';
const NAV=[{id:'overview',label:'Overview',icon:Radio},{id:'devices',label:'Devices & sensors',icon:Radio},{id:'control',label:'Rover operations',icon:Move},{id:'incidents',label:'Incident history',icon:FileText},{id:'engineering',label:'Engineering',icon:Settings2}];
const DETAILS={overview:['Underground operations','Zone conditions, evidence and inspection authority.'],devices:['Devices & sensors','Select a device to examine its validated observations.'],control:['Rover operations','Movement stays under deliberate operator authority.'],incidents:['Incident history','A record of the condition, the inspection and the decision.'],engineering:['Engineering','Exercise the simulator. Inspect and configure the rules.']};
function initialPage(){const p=location.hash.slice(1);return NAV.some(n=>n.id===p)?p:'overview';}
export function ThemeToggle(){
 const {theme,setTheme}=useTheme();
 return <div className="theme-toggle" role="group" aria-label="Colour theme">{[['light',Sun],['dark',Moon],['system',Monitor]].map(([name,Icon])=><Button key={name} variant="ghost" size="icon" aria-label={`${name[0].toUpperCase()+name.slice(1)} theme`} aria-pressed={theme===name} title={`${name[0].toUpperCase()+name.slice(1)} theme`} onClick={()=>setTheme(name)}><Icon/></Button>)}</div>;
}
function IncidentFocus({core,navigate}){
 const telemetry=core.state?.mode==='telemetry',demo=core.state?.mode==='demo';
 if(telemetry||demo){
  const n01=core.state?.devices?.N01,n02=core.state?.devices?.N02;
  return <aside className="incident-focus" aria-labelledby="incident-focus-title">
   <div className="focus-title"><h2 id="incident-focus-title">{demo?'Live demo telemetry':'Raw S3 telemetry'}</h2><StatusBadge status={demo?(core.state?.demo?.armed?'ARMED':'DISARMED'):'READ_ONLY'}/></div>
   <h3>{demo?'REAL S3 + WIRELESS ROVER':'LIVE S3 READ ONLY'}</h3>
   <p className="focus-description">{demo?'Direct HTTP GET observations from /latest/N01 and /latest/N02 paired with deliberate armed wireless dispatch to rover E1 (R01).':'Direct HTTP GET observations from /latest/N01 and /latest/N02. Uncalibrated raw readings only — risk scoring, hazard latching, incidents, rover R01 and camera are disabled in this mode.'}</p>
   <dl className="condition-facts">{[['N01',n01],['N02',n02]].map(([id,d])=><div key={id}><dt>{id} ({d?.expected_node_id||'—'})</dt><dd>{d?.health||'OFFLINE'} · pkt {d?.seq??'—'}</dd></div>)}<div><dt>Gateway</dt><dd>{core.state?.gateway_connected?'Reachable':'Unreachable'}</dd></div><div><dt>Rover R01</dt><dd>{demo?(core.state?.demo?.rover_connected?'Connected':'Offline'):'UNAVAILABLE'}</dd></div></dl>
   <div className="focus-action"><Button variant="outline" className="wide" onClick={()=>navigate('devices')}>Inspect raw channels & vectors<ArrowUpRight/></Button><p>{demo?'Physical dispatch requires deliberate Arm Demo and keeps emergency cutoff active.':'Control commands, WebSocket, mutations and gateway POSTs are blocked server-side and in the UI.'}</p></div>
  </aside>;
 }
 const a=core.state?.assessments?.ZONE_A;
 const incident=core.state?.incidents.find(i=>i.id===a?.event_id);
 const pending=core.state?.missions.filter(m=>m.status==='AWAITING_AUTHORIZATION')||[];
 const normal=a?.hazard_state==='NORMAL';
 return <aside className="incident-focus" aria-labelledby="incident-focus-title">
  <div className="focus-title"><h2 id="incident-focus-title">Current condition</h2><StatusBadge status={a?.hazard_state||'UNKNOWN'}/></div>
  <h3>{!a?'Waiting for observations':normal?'No sustained hazard detected':a.current_state==='NORMAL'?'Previous hazard remains open':a.hazard_state==='CRITICAL'?'Severe indication detected':'Inspection evidence needed'}</h3>
  <p className="focus-description">{!a?'The gateway has not yet supplied a validated assessment.':normal?'Continue monitoring the fixed-node observations.':a.current_state==='NORMAL'?'Fresh readings have recovered. The incident still requires operator resolution.':'Review the contributing observations before authorizing a bounded inspection.'}</p>
  <dl className="assessment-index"><div><dt>Risk index</dt><dd>{a?.risk_score??'—'}<span>/100</span></dd></div><div><dt>Evidence confidence</dt><dd>{a?.confidence_score??'—'}<span>/100</span></dd></div></dl>
  <p className="demo-index-note">Separate demonstration indices. Not accident probabilities.</p>
  <div className="evidence-reasons"><h4>Assessment evidence</h4><ul>{a?.reasons.map((reason,i)=><li key={i}>{readable(reason)}</li>)||<li>Awaiting gateway telemetry.</li>}</ul></div>
  <dl className="condition-facts"><div><dt>Data health</dt><dd>{a?.data_health||'UNKNOWN'}</dd></div><div><dt>Current observations</dt><dd>{a?.current_state||'UNKNOWN'}</dd></div></dl>
  <div className="focus-action">{incident?<><span className="incident-reference"><FileText size={15}/><code>{incident.id}</code></span><Button className="wide" onClick={()=>{core.loadReport(incident.id);navigate('incidents');}}>Review incident evidence<ArrowUpRight/></Button></>:<Button variant="outline" className="wide" onClick={()=>navigate('engineering')}>Open simulator lab<ArrowUpRight/></Button>}{pending.length>0&&<Button variant="outline" className="wide" onClick={()=>navigate('control')}>Review inspection missions<ArrowUpRight/></Button>}<p>{core.state?.control.emergency_latched?'Rover emergency stop is latched. Reset and authorization are required.':'Physical movement always requires deliberate operator authorization.'}</p></div>
 </aside>;
}
function OperationsStatus({core}){
 const telemetry=core.state?.mode==='telemetry',demo=core.state?.mode==='demo';
 const nodes=Object.keys(core.state?.rules.nodes||{}),fresh=core.connectionFailed?0:nodes.filter(d=>core.state.devices[d]?.health==='OK').length;
 const a=core.state?.assessments?.ZONE_A,control=core.state?.control;
 return <div className="operations-status"><div><span>Area under observation</span><strong>ZONE A</strong></div><div><span>Fixed nodes / healthy</span><strong>{fresh} <small>/ {nodes.length||2}</small></strong></div><div><span>Rover authority</span><strong className={(core.armed||core.state?.demo?.armed)?'authority-live':''}>{telemetry?'READ ONLY':control?.emergency_latched?'STOP LATCHED':(demo?core.state?.demo?.armed:core.armed)?'AUTHORIZED':'DISARMED'}</strong></div><div><span>Zone condition</span><strong>{demo?(core.state?.demo?.offline_nodes?.length?'NODE LOST':'Live demo'):telemetry?'Raw telemetry':a?.hazard_state||"Waiting"}</strong></div></div>;
}
function Overview({core,navigate}){
 const recent=(core.state?.diagnostics||[]).filter(d=>['INCIDENT_CREATED','IMAGE_ATTACHED','MISSION_AUTHORIZED','INCIDENT_CLOSED','GATEWAY_RESTART'].includes(d.kind)).slice(0,3);
 return <><OperationsStatus core={core}/><DemoDispatchPanel core={core}/><RoutePlanner core={core}/><div className="operations-desk"><ZoneMap core={core} onInspect={()=>navigate('devices')}/><IncidentFocus core={core} navigate={navigate}/></div><Explorer core={core}/><div className="observation-desk"><div><DeviceCards core={core}/><section className="watch-log"><div><h2>Recent activity</h2><Button variant="ghost" size="sm" onClick={()=>navigate('incidents')}>Incident history<ArrowUpRight/></Button></div>{recent.length?<ol>{recent.map(d=><li key={d.id}><time>{new Date(d.time*1000).toLocaleTimeString()}</time><button onClick={()=>{const id=JSON.parse(d.detail).event_id;if(id)core.loadReport(id);navigate('incidents')}}>{d.kind.replaceAll('_',' ')}</button></li>)}</ol>:<p>No incident activity recorded. Incoming observations remain available in Devices & sensors.</p>}</section></div><SensorChart core={core}/></div></>;
}
export default function App(){
 const core=useCore();
 const [page,setPage]=useState(initialPage),[collapsed,Collapse]=useState(false),[mobile,Mobile]=useState(()=>window.matchMedia('(max-width: 900px)').matches),[sidebarOpen,Open]=useState(false);
 const menuRef=useRef(null),asideRef=useRef(null);
 const {state,error,stop}=core;
 useEffect(()=>{const mq=window.matchMedia('(max-width: 900px)'),onChange=e=>{Mobile(e.matches);Open(false);};mq.addEventListener('change',onChange);return()=>mq.removeEventListener('change',onChange);},[]);
 useEffect(()=>{const onHash=()=>setPage(initialPage());window.addEventListener('hashchange',onHash);return()=>window.removeEventListener('hashchange',onHash);},[]);
 useEffect(()=>{if(page!=='control'&&core.armed)stop();},[page]);
 useEffect(()=>{
  if(!mobile||!sidebarOpen)return;
  const items=()=>[...asideRef.current.querySelectorAll('a,button:not([disabled])')];items()[0]?.focus();
  const keydown=e=>{if(e.key==='Escape'){Open(false);menuRef.current?.focus();}if(e.key==='Tab'){const list=items(),first=list[0],last=list.at(-1);if(e.shiftKey&&document.activeElement===first){e.preventDefault();last?.focus();}else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first?.focus();}}};
  window.addEventListener('keydown',keydown);return()=>window.removeEventListener('keydown',keydown);
 },[mobile,sidebarOpen]);
 function navigate(id){if(id!==page&&core.armed)stop();setPage(id);location.hash=id;Open(false);window.scrollTo({top:0,behavior:'instant'});}
 const openIncidents=state?.incidents.filter(i=>i.status==='OPEN').length||0;
 const connected=Boolean(state?.gateway_connected&&!core.connectionFailed),hardware=state?.mode==='hardware',telemetry=state?.mode==='telemetry',demo=state?.mode==='demo';
 return <div className={'app-shell '+(collapsed&&!mobile?'sidebar-collapsed':'')}>
  <a className="skip-link" href="#main-content" onClick={e=>{e.preventDefault();document.getElementById('main-content')?.focus();}}>Skip to main content</a>
  {mobile&&sidebarOpen&&<button className="sidebar-backdrop" aria-label="Dismiss navigation" onClick={()=>{Open(false);menuRef.current?.focus();}}/>}
  <aside ref={asideRef} className={'sidebar '+(sidebarOpen?'mobile-open':'')} inert={mobile&&!sidebarOpen} aria-label="Application sidebar">
   <div className="brand-line"><a className="brand" href="#overview" onClick={e=>{e.preventDefault();navigate('overview');}} aria-label="HAUHIS command centre"><svg width="30" height="30" viewBox="0 0 30 30" aria-hidden="true"><path d="M2 5H28M6 14H24M10 23H20" stroke="currentColor" strokeWidth="3" fill="none"/></svg><div><strong>HAUHIS</strong><span>CORE / C01</span></div></a>{mobile&&<Button variant="ghost" size="icon" aria-label="Close navigation" onClick={()=>{Open(false);menuRef.current?.focus();}}><X/></Button>}</div>
   <nav id="main-navigation" aria-label="Main navigation">{NAV.map(({id,label,icon:Icon})=><a key={id} href={'#'+id} className={page===id?'active':''} aria-current={page===id?'page':undefined} title={collapsed?label:undefined} onClick={e=>{e.preventDefault();navigate(id);}}><Icon size={18}/><span>{label}</span>{id==='incidents'&&openIncidents>0&&<b aria-label={`${openIncidents} open incidents`}>{openIncidents}</b>}</a>)}</nav>
   <div className="sidebar-bottom">{mobile&&<Button variant="destructive" className="drawer-emergency" disabled={telemetry} aria-label={telemetry?'Controls disabled in read-only telemetry mode':'EMERGENCY STOP'} onClick={()=>stop(true)}><OctagonX/>{telemetry?'READ ONLY':'EMERGENCY STOP'}</Button>}<div className="network-identity"><span className="status-dot"/><strong>{telemetry?'Live S3 telemetry':hardware?'Hardware session':'Prototype laboratory'}</strong><p>{telemetry?'Read-only GET · /latest/N01, N02':hardware?'Authorized local network':'Isolated devices / local only'}</p></div><div className="sidebar-footer"><span>HAUHIS-CORE</span><span>v1.0</span></div></div>
  </aside>
  <div className="workspace" inert={mobile&&sidebarOpen}><header className="topbar"><div className="breadcrumb"><Button ref={menuRef} variant="ghost" size="icon" aria-label={mobile?(sidebarOpen?'Close navigation':'Open navigation'):(collapsed?'Expand sidebar':'Collapse sidebar')} aria-controls="main-navigation" aria-expanded={mobile?sidebarOpen:!collapsed} onClick={()=>mobile?Open(!sidebarOpen):Collapse(!collapsed)}>{mobile?<Menu/>:collapsed?<PanelLeftOpen/>:<PanelLeftClose/>}</Button><span>C01</span><ChevronRight size={12}/><strong>{NAV.find(n=>n.id===page).label}</strong></div><div className="topbar-actions"><ConnectionsMenu core={core}/><ThemeToggle/><Button variant="destructive" className="emergency" disabled={telemetry} aria-label={telemetry?'Controls disabled in read-only telemetry mode':'EMERGENCY STOP'} onClick={()=>stop(true)}><OctagonX/><span>{telemetry?'READ ONLY':'EMERGENCY STOP'}</span></Button></div></header>
   <main id="main-content" tabIndex="-1" className="main-content"><div className="page-heading"><div><h1>{DETAILS[page][0]}</h1><p>{DETAILS[page][1]}</p></div><div className="session-info"><div className={'mode-pill '+(telemetry?'telemetry':(hardware||demo)?'hardware':'')}><span className="status-dot"/>{state?(demo?'LIVE DEMO DISPATCH':telemetry?'LIVE S3 READ ONLY':hardware?'REAL HARDWARE':'ISOLATED SIMULATOR'):'CONNECTING'}</div><span className={'connection '+(connected?'':'disconnected')}>{connected?<Wifi size={14}/>:<WifiOff size={14}/>}Gateway {(telemetry||demo)?(connected?'reachable':'unreachable'):(connected?'connected':'unavailable')}</span></div></div>
    <WorkspaceTools core={core} page={page} navigate={navigate} nav={NAV} drawer={sidebarOpen}/>
    {error&&<div role="alert" className="error"><ShieldAlert size={18}/><span>{error}</span><Button variant="ghost" size="icon" aria-label="Dismiss error" onClick={()=>core.setError('')}><X/></Button></div>}
    {page==='overview'&&<Overview core={core} navigate={navigate}/>}
    {page==='devices'&&<><div className="device-page-desk"><DeviceCards core={core}/><DeviceReadings core={core}/></div><div className="device-analysis-desk"><SensorChart core={core}/><ZoneMap core={core} onInspect={()=>document.getElementById('sensors')?.scrollIntoView({block:'start'})}/></div></>}
    {page==='control'&&<RoverControls core={core}/>}
    {page==='incidents'&&<React.Suspense fallback={<p>Opening incident records…</p>}><Incidents core={core}/></React.Suspense>}
    {page==='engineering'&&<><Engineering core={core}/>{hardware&&<label className="field hardware-key">Operator key<input type="password" value={core.operatorKey} onChange={e=>core.setOperatorKey(e.target.value)} autoComplete="off"/></label>}</>}
    <footer><span>HAUHIS-CORE / laboratory prototype</span><span>Demo rules · no calibrated accident probabilities · rover localization unverified</span></footer>
   </main>
  </div>
 </div>;
}
