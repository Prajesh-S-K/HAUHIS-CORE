import React,{useMemo} from 'react';
import {ResponsiveContainer,LineChart,Line,CartesianGrid,XAxis,YAxis,Tooltip,ReferenceLine} from 'recharts';
import {Activity,ArrowDown,ArrowUp,Radio,Search} from 'lucide-react';
import {Card,CardHeader,CardTitle,CardDescription,CardContent} from './ui/card';
import {METRICS,chartData,chartDomain,formatValue} from '../lib/telemetry';

function ChartTooltip({active,payload,label,unit}){
  if(!active||!payload?.length)return null;
  const value=payload.find(p=>p.dataKey==='value')?.value;
  return <div className="chart-tooltip"><time>{new Date(label).toLocaleTimeString()}</time><strong>{formatValue(value,unit)}</strong><span>Validated observation</span></div>;
}
export function SensorChart({core}){
  const {state,selected,setSelected,metric,setMetric,history}=core;
  const [compare,choose]=React.useState('');
  const second=compare!==metric?METRICS[compare]:null;
  const paired=useMemo(()=>second?chartData(history,compare,state?.rules.stale_s):[],[history,compare,second,state?.rules.stale_s]);
  const spec=METRICS[metric];
  const health=state?.devices[selected]?.health;
  const stale=core.historyFailed||['STALE','OFFLINE'].includes(health)||Boolean(core.connectionFailed)||state?.gateway_connected===false;
  const freshness=!state?'Waiting':stale?'Last known data':'Updating';
  const data=useMemo(()=>chartData(history,metric,state?.rules.stale_s),[history,metric,state?.rules.stale_s]);
  const isTelemetry=state?.mode==='telemetry';
  const baseline=isTelemetry?undefined:state?.rules.baseline[metric],delta=isTelemetry?undefined:state?.rules.delta[metric];
  const domain=chartDomain(data,metric,baseline,delta);
  const valid=data.map(p=>p.value).filter(v=>typeof v==='number');
  const latest=data.at(-1)?.value;
  const thresholds=Number.isFinite(baseline)&&Number.isFinite(delta)?[baseline-delta,baseline+delta].filter(v=>v>=domain[0]&&v<=domain[1]):[];
  const incidents=(state?.incidents||[]).filter(i=>i.created*1000>=data[0]?.time&&i.created*1000<=data.at(-1)?.time);
  const markers=incidents.map(i=><ReferenceLine key={i.id} x={i.created*1000} stroke="var(--danger)" strokeDasharray="2 3"/>);
  return <Card className="panel chart-panel" id="sensors">
    <CardHeader><div><CardTitle>Sensor trends</CardTitle><CardDescription>Validated observations · last 120 samples</CardDescription></div><span className={"live-label "+(stale?"stale":"")}><span className="status-dot"/>{freshness}</span></CardHeader>
    <CardContent>
      <div className="chart-controls"><label>Device<select aria-label="Chart device" value={selected} onChange={e=>setSelected(e.target.value)}>{['N01','N02','R01','R01-CAM'].map(d=><option key={d} value={d}>{d}</option>)}</select></label><label>Sensor<select aria-label="Chart sensor" value={metric} onChange={e=>setMetric(e.target.value)}>{Object.entries(METRICS).map(([m,s])=><option key={m} value={m}>{s.label} ({s.unit})</option>)}</select></label></div>
      <label className="compare-select">Compare sensor<select value={second?compare:''} onChange={e=>choose(e.target.value)}><option value="">Single sensor</option>{Object.entries(METRICS).filter(([key])=>key!==metric).map(([key,m])=><option key={key} value={key}>{m.label} ({m.unit})</option>)}</select></label>
      <div className="chart-reading"><div><small>{spec.label}</small><strong>{formatValue(latest,spec.unit)}</strong></div><div className="chart-range"><span><ArrowDown size={12}/>Min {valid.length?formatValue(Math.min(...valid),spec.unit):'—'}</span><span><ArrowUp size={12}/>Max {valid.length?formatValue(Math.max(...valid),spec.unit):'—'}</span></div></div>
      {stale&&<p className="stale-chart-note">Current data is unavailable. The graph preserves the last known observations.</p>}
      <div className="chart-stage" role="img" aria-label={`${selected} ${spec.label} sensor graph; ${valid.length} valid observations; unavailable values leave gaps`}>
        {valid.length>0?<ResponsiveContainer width="100%" height="100%" minWidth={0}><LineChart syncId="observations" data={data} margin={{top:12,right:14,bottom:5,left:-12}} accessibilityLayer>
          {markers}<CartesianGrid stroke="var(--chart-grid)" strokeDasharray="3 5" vertical={false}/>
          <XAxis dataKey="time" type="number" domain={['dataMin','dataMax']} scale="time" minTickGap={45} tickFormatter={v=>new Date(v).toLocaleTimeString([],{hour:'2-digit',minute:'2-digit',second:'2-digit'})} tick={{fill:'var(--muted-foreground)',fontSize:10}} axisLine={false} tickLine={false}/>
          <YAxis domain={domain} tickFormatter={v=>Number(v.toFixed(2))} tick={{fill:'var(--muted-foreground)',fontSize:10}} axisLine={false} tickLine={false} width={53}/>
          <Tooltip content={<ChartTooltip unit={spec.unit}/>} cursor={{stroke:'var(--muted-foreground)',strokeDasharray:'3 3'}}/>
          {Number.isFinite(baseline)&&<ReferenceLine y={baseline} stroke="var(--chart-baseline)" strokeDasharray="3 4"/>}
          {thresholds.map(v=><ReferenceLine key={v} y={v} stroke="var(--warning)" strokeDasharray="5 5"/>)}
          <Line name={spec.label} type="linear" dataKey="value" stroke="var(--primary)" strokeWidth={2.4} connectNulls={false} dot={data.length===1?{r:4}:false} activeDot={{r:5,fill:'var(--card)',strokeWidth:2}} isAnimationActive={false}/>
        </LineChart></ResponsiveContainer>:<div className="empty-state"><Search size={27}/><strong>No valid {spec.label.toLowerCase()} observations</strong><p>Choose another sensor or device. Missing measurements remain unavailable.</p></div>}
      </div>
      {second&&<section className="paired"><h3>{second.label} · {formatValue(paired.at(-1)?.value,second.unit)}</h3>
      {paired.some(p=>p.value!==null)?<div className="chart-stage" role="img" aria-label={second.label+' comparison graph'}><ResponsiveContainer width="100%" height="100%" minWidth={0}><LineChart syncId="observations" data={paired} margin={{top:12,right:14,bottom:5,left:-12}}>
      <XAxis dataKey="time" type="number" domain={['dataMin','dataMax']} scale="time" minTickGap={45} tickFormatter={v=>new Date(v).toLocaleTimeString()} tick={{fill:'var(--muted-foreground)',fontSize:10}}/>
      <YAxis width={53} domain={chartDomain(paired,compare)} tick={{fill:'var(--muted-foreground)',fontSize:10}}/>
      <Tooltip content={<ChartTooltip unit={second.unit}/>}/>{markers}
      <Line dataKey="value" stroke="var(--selection)" strokeWidth={2} dot={paired.length===1} connectNulls={false} isAnimationActive={false}/>
      </LineChart></ResponsiveContainer></div>:<p>No valid comparison readings for {selected}.</p>}</section>}
      {incidents.map(i=><p className="incident-mark" key={i.id}>Incident opened · {new Date(i.created*1000).toLocaleTimeString()} · {i.id}</p>)}
      <div className="chart-legend"><span><i className="legend-line"/>Observed</span>{Number.isFinite(baseline)&&<span><i className="legend-line baseline"/>Baseline</span>}{thresholds.length>0&&<span><i className="legend-line threshold"/>Demo departure</span>}<span className="legend-note">{isTelemetry?'Raw S3 telemetry · uncalibrated · gaps preserve unavailable data':'Gaps preserve unavailable data'}</span></div>
      <details className="observations"><summary>Inspect latest observations</summary><div className="table-scroll"><table><thead><tr><th>Received</th><th>{spec.label}</th></tr></thead><tbody>{data.filter(d=>!d.gap).slice(-10).reverse().map((d,i)=><tr key={i}><td>{new Date(d.time).toLocaleTimeString()}</td><td>{formatValue(d.value,spec.unit)}</td></tr>)}</tbody></table></div></details>
    </CardContent>
  </Card>;
}
