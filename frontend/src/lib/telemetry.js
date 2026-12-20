export const METRICS={
  displacement_pct:{label:'Displacement emulator',unit:'%',min:0,max:100},
  gas_raw:{label:'Gas sensor response',unit:'raw',min:0,max:4095},
  mq2_raw:{label:'MQ-2 gas raw',unit:'raw',min:0,max:4095},
  potentiometer_raw:{label:'Potentiometer raw',unit:'raw',min:0,max:4095},
  gas_deviation_pct:{label:'Gas baseline departure',unit:'%',min:-100},
  temperature_c:{label:'Temperature',unit:'°C'},humidity_pct:{label:'Humidity',unit:'%',min:0,max:100},
  roll_deg:{label:'Roll',unit:'°'},pitch_deg:{label:'Pitch',unit:'°'},
  vibration_rms_g:{label:'Vibration RMS',unit:'g',min:0},
  co_raw:{label:'CO sensor response',unit:'raw',min:0,max:4095},
  distance_cm:{label:'Obstacle distance',unit:'cm',min:0},battery_v:{label:'Battery voltage',unit:'V',min:0},
};
export function formatValue(value,unit=''){
  if(value==null||typeof value==='number'&&!Number.isFinite(value))return 'Unavailable';
  if(typeof value==='boolean')return value?'Active':'Clear';
  if(typeof value==='object')return formatVector(value,unit);
  return `${typeof value==='number'?Number(value.toFixed(3)):value}${unit?' '+unit:''}`;
}
export function formatVector(vec,unit=''){
  if(!vec||typeof vec!=='object')return 'Unavailable';
  const axes=['x','y','z'].map(k=>typeof vec[k]==='number'&&Number.isFinite(vec[k])?Number(vec[k].toFixed(3)):null);
  if(axes.every(v=>v===null))return 'Unavailable';
  const body=axes.map((v,i)=>`${['x','y','z'][i]}:${v==null?'—':v}`).join(' ');
  return unit?`${body} ${unit}`:body;
}
export function chartData(history,metric,staleSeconds=3){
  const result=[];
  for(const row of history){
    const time=Number(row.received)*1000;
    if(!Number.isFinite(time))continue;
    const previous=result.at(-1);
    // A line must not imply continuous observation across a communications gap.
    if(previous && time-previous.time>staleSeconds*1000)result.push({time:previous.time+1,value:null,gap:true});
    const value=row.sensors?.[metric];
    result.push({time,value:typeof value==='number'&&Number.isFinite(value)?value:null});
  }
  return result;
}
export function chartDomain(data,metric,baseline,delta){
  const spec=METRICS[metric]||{};
  if(spec.min!=null&&spec.max!=null)return [spec.min,spec.max];
  const values=data.map(d=>d.value).filter(v=>typeof v==='number'&&Number.isFinite(v));
  if(Number.isFinite(baseline))values.push(baseline);
  if(Number.isFinite(baseline)&&Number.isFinite(delta))values.push(baseline+delta,baseline-delta);
  if(!values.length)return [spec.min??0,100];
  const min=Math.min(...values),max=Math.max(...values),pad=Math.max((max-min)*.12,.1);
  return [spec.min!=null?Math.max(spec.min,min-pad):min-pad,max+pad];
}
