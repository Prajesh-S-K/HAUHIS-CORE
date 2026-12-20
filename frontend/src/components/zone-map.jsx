import React,{useState} from 'react';
import {Spark} from './explore';
import {ArrowUpRight,LocateOff} from 'lucide-react';
import {METRICS,formatValue} from '../lib/telemetry';
import {StatusBadge} from './device-cards';
import {Button} from './ui/button';
export function ZoneMap({core,onInspect}){
 const nodes=core.state?.rules.nodes||{},selected=nodes[core.selected]?core.selected:null;
 const observation=selected?core.state?.devices[selected]:null;
 const unavailable=core.connectionFailed||core.state?.gateway_connected===false;
 const [layer,change]=useState(()=>core.state?.mode==='telemetry'?'temperature_c':'displacement_pct');
 React.useEffect(()=>{if(core.state?.mode==='telemetry'&&layer==='displacement_pct')change('temperature_c');},[core.state?.mode]);
 const [view,pan]=useState(null);
 const spec=METRICS[layer];
 const status=id=>unavailable?'Last known':core.state?.assessments.ZONE_A?.contributing_devices?.includes(id)?'Contributing':'';
 const shift=(x,y)=>pan(([a,b])=>[Math.max(0,Math.min(300,a+x)),Math.max(0,Math.min(160,b+y))]);
 return <section className="zone-plan" aria-labelledby="zone-plan-title">
  <div className="plan-title"><div><h2 id="zone-plan-title">Zone A <span>/ monitoring plan</span></h2><p>Configured fixed nodes · illustrative tunnel outline</p></div><span className="plan-key">PLAN / A</span></div>
  <div className="layers"><select aria-label="Map sensor layer" value={layer} onChange={e=>{change(e.target.value);core.setMetric(e.target.value);}}>
 {['displacement_pct','temperature_c','gas_deviation_pct','vibration_rms_g','roll_deg','pitch_deg','humidity_pct'].map(k=><option key={k} value={k}>{METRICS[k].label}</option>)}</select>
 <button onClick={()=>pan(view?null:[140,12])}>{view?'Reset view':'Zoom in'}</button>
 {view&&[['Left',-60,0],['Right',60,0],['Up',0,-50],['Down',0,50]].map(([label,x,y])=><button key={label} onClick={()=>shift(x,y)}>{label}</button>)}</div>
 <div className="survey-canvas"><svg viewBox={view?view.join(' ')+' 500 270':'0 0 800 430'} role="group" aria-label="Configured fixed-node map; rover position unverified">
   <defs><pattern id="survey-grid" width="100" height="100" patternUnits="userSpaceOnUse" x="90" y="40"><path d="M100 0H0V100" fill="none" stroke="var(--survey-grid)" strokeWidth="1"/></pattern></defs>
   <rect x="90" y="40" width="600" height="300" fill="url(#survey-grid)"/>
   <path d="M90 40V340H690" stroke="var(--survey-axis)" fill="none"/>
   {[0,1,2,3,4,5,6].map(x=><g key={x}><path d={`M${90+x*100} 340v7`} stroke="var(--survey-axis)"/><text x={90+x*100} y="367" textAnchor="middle" className="axis-label">{x}</text></g>)}
   {[0,1,2,3].map(y=><g key={y}><path d={`M83 ${340-y*100}h7`} stroke="var(--survey-axis)"/><text x="67" y={345-y*100} textAnchor="end" className="axis-label">{y}</text></g>)}
   <text x="725" y="367" className="axis-label">m</text><text x="55" y="27" className="axis-label">m</text>
   <path d="M160 305H655V140H195" fill="none" stroke="var(--tunnel-edge)" strokeWidth="69" strokeLinejoin="round"/>
   <path d="M160 305H655V140H195" fill="none" stroke="var(--tunnel-fill)" strokeWidth="65" strokeLinejoin="round"/>
   <path d="M160 305H655V140H195" fill="none" stroke="var(--survey-axis)" strokeDasharray="4 10" strokeWidth="1"/>
   <path d="M158 271v68M176 271v68" fill="none" stroke="var(--survey-axis)" strokeWidth="1"/>
   <text x="215" y="312" className="survey-caption">ILLUSTRATIVE PASSAGE</text>
   {Object.entries(nodes).map(([id,n])=>{
    const o=core.state?.devices[id],health=unavailable?'STALE':o?.health||'OFFLINE';
    const x=90+n.x*100,y=340-n.y*100,isSelected=core.selected===id;
    return <g key={id} className={'survey-node '+(isSelected?'selected':'')} role="button" tabIndex="0" aria-label={`Inspect ${id} on map`} aria-pressed={isSelected} transform={`translate(${x},${y})`} onClick={()=>core.setSelected(id)} onKeyDown={e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();core.setSelected(id);}}}>
     <rect x="-26" y="-26" width="52" height="52" rx="3" className={'node-marker '+(health==='OK'?'node-ok':'node-fault')}/><path d="M-9 0H9M0-9V9" className="node-cross"/>
     <text x="0" y="-46" textAnchor="middle" className="node-name">{id}</text><text x="0" y="58" textAnchor="middle" className="node-coordinates">{n.x.toFixed(1)}, {n.y.toFixed(1)} m</text>
     <text x="0" y="79" textAnchor="middle" className="node-health">{health==="OK"?"Online":health}</text>
    <text textAnchor="middle" y="106" className="map-value" fill={status(id)?'var(--warning)':'var(--foreground)'}>{formatValue(o?.sensors[layer],spec.unit)}</text>
     </g>;
   })}
   <text x="90" y="405" className="survey-caption">FIXED-NODE GEOMETRY</text><text x="690" y="405" textAnchor="end" className="survey-caption">SELECT A NODE TO INSPECT</text>
  </svg></div>
  <div className="compact-node-register node-strip" aria-label="Configured node coordinates">{Object.entries(nodes).map(([id,n])=><button key={id} type="button" aria-label={`Select ${id} configured node`} aria-pressed={core.selected===id} onClick={()=>core.setSelected(id)}><strong>{id}</strong><b>{status(id)}</b><span>{n.x.toFixed(1)}, {n.y.toFixed(1)} m</span><StatusBadge status={unavailable?'STALE':core.state?.devices[id]?.health==='OK'?'ONLINE':core.state?.devices[id]?.health||'OFFLINE'}/></button>)}</div>
  <div className="plan-selection"><div><span className="selection-marker"/><strong>{selected||'Fixed nodes'}</strong><span>{selected?formatValue(observation?.sensors[layer],spec.unit):'Select N01 or N02'}</span></div>{selected&&<StatusBadge status={unavailable?'STALE':observation?.health||'OFFLINE'}/>}{selected&&<Spark history={core.history} metric={layer} stale={core.state.rules.stale_s}/>}
 <Button variant="ghost" size="sm" onClick={()=>{core.setMetric(layer);onInspect?.();}} disabled={!onInspect}>Inspect readings<ArrowUpRight/></Button></div>
  {selected&&<div className="node-detail"><strong>{spec.label}</strong> · {core.historyFailed||unavailable?'Last known readings':'Recent readings'} · Baseline {formatValue(core.state.rules.baseline[layer],spec.unit)}
 <details><summary>Compare N01 and N02</summary>{Object.entries(nodes).map(([id])=><p key={id}>{id} · {formatValue(core.state.devices[id]?.sensors[layer],spec.unit)} · {unavailable?'STALE':core.state.devices[id]?.health}</p>)}</details></div>}
  <div className="map-note"><LocateOff size={15}/><p>Rover position unknown. The outline is schematic; it does not show a measured rover route.</p></div>
 </section>;
}
