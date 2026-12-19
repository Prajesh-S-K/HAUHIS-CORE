import React from 'react';
import {Camera,ShieldAlert} from 'lucide-react';
import {Card,CardHeader,CardTitle,CardDescription,CardContent} from './ui/card';
import {StatusBadge,DEVICE_INFO} from './device-cards';
import {METRICS,formatValue} from '../lib/telemetry';
export function DeviceReadings({core}){
 const d=core.state?.devices[core.selected];
 return <Card className="panel channel-panel"><CardHeader><div><CardTitle>Latest readings</CardTitle><CardDescription>{DEVICE_INFO[core.selected].name}</CardDescription></div><StatusBadge status={d?.health||'OFFLINE'}/></CardHeader><CardContent><div className="readings">{Object.entries(d?.sensors||{}).map(([k,v])=><div key={k}><span>{METRICS[k]?.label||k.replaceAll('_',' ')}</span><strong className={v==null?'unavailable':''}>{formatValue(v,METRICS[k]?.unit)}</strong></div>)}</div>{!Object.keys(d?.sensors||{}).length&&<div className="empty-state compact"><Camera size={25}/><strong>Heartbeat-only device</strong><p>Camera images are attached to inspection incidents.</p></div>}{d?.faults.length>0&&<div className="channel-fault"><ShieldAlert size={15}/><div><strong>Unavailable or invalid channels</strong><p>{d.faults.join(', ')}</p>{core.selected==='R01'&&d.faults.includes('co_raw')&&<small>The experimental CO channel is deliberately disabled in this simulator.</small>}</div></div>}<p className="small-note">{d?.age_s!=null?`${d.age_s.toFixed(1)} seconds since the last observation.`:'No observation received.'} Invalid measurements remain unavailable.</p></CardContent></Card>;
}
