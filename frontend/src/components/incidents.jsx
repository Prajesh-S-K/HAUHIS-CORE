import {EvidenceDrawer} from './drawer';
import React,{useState} from 'react';
import {Search,FileDown,CheckCheck,Route,Camera,Image,Upload,Clock3,FileText,ChevronRight,RefreshCw} from 'lucide-react';
import {Button} from './ui/button';
import {Card,CardHeader,CardTitle,CardDescription,CardContent} from './ui/card';
import {StatusBadge} from './device-cards';
const Replay=React.lazy(()=>import('./replay'));
export function Incidents({core}){
 const [replayId,replay]=useState(null);
 const [query,Q]=useState(''),[filter,F]=useState('ALL');
 const {state,report,loadReport,act,api}=core;
 if(state?.mode==='telemetry'){
  return <Card className="panel"><CardHeader><div><CardTitle>Incidents unavailable</CardTitle><CardDescription>LIVE S3 READ ONLY mode</CardDescription></div></CardHeader><CardContent><div className="empty-state compact"><FileText size={32}/><strong>Read-only raw telemetry only</strong><p>Risk assessment, hazard incidents, inspection missions, and camera uploads are disabled in LIVE S3 READ ONLY mode so simulated history is never mixed with real node readings.</p></div></CardContent></Card>;
 }
 const items=(state?.incidents||[]).filter(i=>(filter==='ALL'||i.status===filter)&&`${i.id} ${i.zone} ${i.status}`.toLowerCase().includes(query.toLowerCase()));
 const exportReport=()=>{const blob=new Blob([JSON.stringify(report,null,2)],{type:'application/json'}),u=URL.createObjectURL(blob),a=document.createElement('a');a.href=u;a.download=report.incident.id+'.json';a.click();URL.revokeObjectURL(u);};
 async function upload(file){
  if(!file)return;
  const mission=report.missions.find(m=>m.status==='COMPLETED')||report.missions[0];
  if(!mission)throw Error('No associated inspection mission');
  const form=new FormData();Object.entries({event_id:report.incident.id,mission_id:mission.id,device_id:'R01-CAM',image_id:'IMG-'+crypto.randomUUID()}).forEach(([k,v])=>form.append(k,v));form.append('file',file);
  const r=await fetch('/api/v1/camera/upload',{method:'POST',body:form});if(!r.ok)throw Error((await r.json()).detail);await loadReport(report.incident.id);
 }
 return <div className="incident-layout"><Card className="panel incident-index"><CardHeader><div><CardTitle>Incident history</CardTitle><CardDescription>Evidence and operator decisions, preserved.</CardDescription></div></CardHeader><CardContent><div className="search-field"><Search size={15}/><input aria-label="Search incidents" placeholder="Search incident or zone…" value={query} onChange={e=>Q(e.target.value)}/></div><label className="filter-label">Status<select aria-label="Incident status" value={filter} onChange={e=>F(e.target.value)}><option value="ALL">All incidents</option><option value="OPEN">Open</option><option value="CLOSED">Closed</option></select></label><div className="incident-list">{items.map(i=><button key={i.id} className={'incident-row '+(report?.incident?.id===i.id?'selected':'')} onClick={()=>loadReport(i.id)}><div><StatusBadge status={i.status}/><ChevronRight size={15}/></div><strong>{i.id}</strong><span>{i.zone} · {new Date(i.created*1000).toLocaleString()}</span></button>)}{!items.length&&<div className="empty-state compact"><FileText size={24}/><strong>{query?'No matching incidents':'No incidents yet'}</strong><p>Hazard detections appear here with their inspection history.</p></div>}</div></CardContent></Card>
 <Card className="panel incident-detail"><CardHeader><div><CardTitle>{report?.incident?.id||'Select an incident'}</CardTitle><CardDescription>{report?'Timeline, inspections and camera evidence':'Choose an incident to inspect its full history.'}</CardDescription></div>{report&&<Button variant="ghost" size="icon" aria-label="Refresh incident report" onClick={()=>loadReport(report.incident.id)}><RefreshCw/></Button>}</CardHeader><CardContent>{report?<>
  {core.reportFailed&&<p role="alert">Report update failed. Showing last known evidence.</p>}<div className="report-summary"><StatusBadge status={report.incident.status}/><p>{report.summary}</p></div>
  <Button onClick={()=>replay(replayId===report.incident.id?null:report.incident.id)}>{replayId===report.incident.id?'Close replay':'Replay incident'}</Button>
  {replayId===report.incident.id&&<React.Suspense fallback={<p>Loading archive…</p>}><Replay key={replayId} report={report}/></React.Suspense>}
  <div className="buttons"><EvidenceDrawer key={report.incident.id} report={report} stale={core.connectionFailed||core.reportFailed||!state?.gateway_connected}/><Button variant="outline" onClick={exportReport}><FileDown/>Export report</Button><Button variant="outline" disabled={report.incident.status!=='OPEN'} onClick={()=>act(async()=>{await api('incidents/'+report.incident.id+'/close',{confirmed:true});await loadReport(report.incident.id);})}><CheckCheck/>Confirm resolution</Button><Button variant="outline" disabled={report.incident.status!=='OPEN'} onClick={()=>act(async()=>{await api('incidents/'+report.incident.id+'/missions',{});await loadReport(report.incident.id);})}><Route/>Recommend new inspection</Button></div>
  <h3>Camera evidence <span className="count">{report.evidence.length}</span></h3>
  {report.evidence.length?<div className="evidence-grid">{report.evidence.map(im=><figure key={im.id}><a href={'/api/v1/evidence/'+encodeURIComponent(im.id)} target="_blank" rel="noreferrer" aria-label={'Open evidence '+im.id}><img src={'/api/v1/evidence/'+encodeURIComponent(im.id)} alt={'Inspection evidence '+im.id}/></a><figcaption>{JSON.parse(im.metadata||'{}').simulated&&<span className="fixture-label">SIMULATED CAMERA FIXTURE</span>}<strong>{im.id}</strong><span>Mission {im.mission_id}</span><span>SHA-256 {im.sha256.slice(0,20)}…</span></figcaption></figure>)}</div>:<div className="evidence-empty"><Image size={30}/><div><strong>Camera evidence pending / unavailable</strong><p>A completed inspection requests an image automatically.</p></div></div>}
  {state?.mode==='simulator'&&<label className="upload-field"><Upload size={17}/><span><strong>Attach simulator camera image</strong><small>JPEG or PNG · maximum 2 MB</small></span><input aria-label="Attach simulator camera image" type="file" accept="image/jpeg,image/png" onChange={e=>{const file=e.target.files?.[0];act(()=>upload(file));e.target.value='';}}/></label>}
  <h3>Inspection record</h3><div className="table-scroll"><table><thead><tr><th>Mission</th><th>Status</th></tr></thead><tbody>{report.missions.map(m=><tr key={m.id}><td><code>{m.id}</code></td><td><StatusBadge status={m.status}/></td></tr>)}</tbody></table></div>
  <h3>Incident timeline</h3><div className="timeline">{report.timeline.map(t=><div className="timeline-item" key={t.id}><span className="timeline-node"/><div><strong>{t.kind.replaceAll('_',' ')}</strong><time>{new Date(t.time*1000).toLocaleString()}</time></div><details><summary>Details</summary><pre>{JSON.stringify(JSON.parse(t.detail),null,2)}</pre></details></div>)}</div>
 </>:<div className="empty-state report-empty"><FileText size={36}/><strong>The evidence tells the story</strong><p>Review hazard explanations, mission acknowledgements, images and resolution decisions together.</p></div>}</CardContent></Card></div>;
}
