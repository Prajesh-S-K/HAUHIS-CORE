import React from 'react';
import {Camera,ShieldAlert} from 'lucide-react';
import {Card,CardHeader,CardTitle,CardDescription,CardContent} from './ui/card';
import {StatusBadge,DEVICE_INFO} from './device-cards';
import {METRICS,formatValue,formatVector} from '../lib/telemetry';
const VECTOR_UNITS={accel_g:'g',gyro_dps:'°/s'};
export function DeviceReadings({core}){
 const d=core.state?.devices[core.selected];
 const isUnavailable=Boolean(d?.unavailable||d?.health==='UNAVAILABLE');
 const telemetry=core.state?.mode==='telemetry';
 const renderValue=(k,v)=>VECTOR_UNITS[k]?formatVector(v,VECTOR_UNITS[k]):formatValue(v,METRICS[k]?.unit);
 const isEmpty=(v)=>v==null||(typeof v==='object'&&Object.values(v).every(x=>x==null));
 return <Card className="panel channel-panel"><CardHeader><div><CardTitle>Latest readings</CardTitle><CardDescription>{DEVICE_INFO[core.selected].name}{telemetry&&d?.expected_node_id?` · ${d.expected_node_id} · pkt ${d.seq??'—'}`:''}</CardDescription></div><StatusBadge status={d?.health||'OFFLINE'}/></CardHeader><CardContent>{isUnavailable?<div className="empty-state compact"><ShieldAlert size={25}/><strong>Unavailable in LIVE S3 READ ONLY mode</strong><p>Rover R01 and camera R01-CAM are not polled in read-only ESP32-S3 telemetry mode.</p></div>:<><div className="readings">{Object.entries(d?.sensors||{}).map(([k,v])=><div key={k}><span>{METRICS[k]?.label||k.replaceAll('_',' ')}</span><strong className={isEmpty(v)?'unavailable':''}>{renderValue(k,v)}</strong></div>)}</div>{!Object.keys(d?.sensors||{}).length&&<div className="empty-state compact"><Camera size={25}/><strong>{telemetry?'No packet received yet':'Heartbeat-only device'}</strong><p>{telemetry?'Waiting for valid GET response from the S3 gateway.':'Camera images are attached to inspection incidents.'}</p></div>}{d?.faults?.length>0&&<div className="channel-fault"><ShieldAlert size={15}/><div><strong>Unavailable or invalid channels</strong><p>{d.faults.join(', ')}</p>{core.selected==='R01'&&d.faults.includes('co_raw')&&<small>The experimental CO channel is deliberately disabled in this simulator.</small>}</div></div>}{d?.last_error&&<div className="channel-fault"><ShieldAlert size={15}/><div><strong>Last poll error ({d.last_error.kind||'ERROR'})</strong><p>{d.last_error.error}</p></div></div>}<p className="small-note">{d?.age_s!=null?`${d.age_s.toFixed(1)} seconds since the last valid packet.`:'No observation received.'} Invalid or uncalibrated measurements remain unavailable.</p></>}</CardContent></Card>;
}
