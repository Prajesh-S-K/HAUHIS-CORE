import React from 'react';
import {Radio,Move,Camera,ArrowUpRight} from 'lucide-react';
import {METRICS,formatValue} from '../lib/telemetry';
export const DEVICE_INFO={N01:{name:'Fixed monitor 01',role:'Structural & environment',icon:Radio,metric:'displacement_pct'},N02:{name:'Fixed monitor 02',role:'Structural & environment',icon:Radio,metric:'displacement_pct'},R01:{name:'Inspection rover',role:'Mobile inspection',icon:Move,metric:'distance_cm'},'R01-CAM':{name:'Rover camera',role:'Visual evidence',icon:Camera}};
export function StatusBadge({status='UNKNOWN'}){
 return <span className={'status-badge status-'+status.toLowerCase()}><span className="status-dot"/>{status.replaceAll('_',' ')}</span>;
}
export function DeviceCards({core}){
 const telemetry=core.state?.mode==='telemetry';
 return <section className="network-ledger" aria-labelledby="network-ledger-title"><div className="ledger-title"><h2 id="network-ledger-title">Device register</h2><span>{telemetry?'LIVE S3 READ ONLY · N01/N02':'4 devices / local network'}</span></div><div className="table-scroll"><table><thead><tr><th>Device</th><th>Observation</th><th>Health</th><th>Last received</th></tr></thead><tbody>{Object.entries(DEVICE_INFO).map(([id,info])=>{
  const d=core.state?.devices[id];
  const metric=telemetry&&info.metric==='displacement_pct'?'temperature_c':info.metric;
  const spec=METRICS[metric];
  const isUnavailable=Boolean(d?.unavailable||d?.health==='UNAVAILABLE');
  const health=isUnavailable?'UNAVAILABLE':core.connectionFailed?'STALE':d?.health||'OFFLINE';
  return <tr key={id} className={core.selected===id?'selected':''}><td><button className="register-device" aria-label={`Select ${id}, ${info.name}, ${health}`} aria-pressed={core.selected===id} onClick={()=>core.setSelected(id)}><strong>{id}</strong><span>{info.name}</span><ArrowUpRight size={15}/></button></td><td><strong className="register-value">{isUnavailable?'Unavailable':metric?formatValue(d?.sensors?.[metric],spec.unit):health==='OK'?'Heartbeat':'Unavailable'}</strong><span className="cell-detail">{isUnavailable?'Disabled in S3 read-only':spec?.label||'Camera link'}</span></td><td><StatusBadge status={health}/>{!isUnavailable&&d?.faults?.length>0&&<span className="cell-detail">{d.faults.length} unavailable</span>}</td><td className="receipt-age">{d?.age_s!=null?`${d.age_s.toFixed(1)} s`:'—'}</td></tr>;
 })}</tbody></table></div></section>;
}
