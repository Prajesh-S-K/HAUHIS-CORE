import {describe,it,expect} from 'vitest';
import {chartData,chartDomain,formatValue} from './telemetry';
describe('validated sensor visualization',()=>{
 it('does not bridge null, missing, nonnumeric or infinite observations',()=>{
  const history=[18,null,undefined,'20',Infinity,25].map((v,i)=>({received:1000+i,sensors:{displacement_pct:v}}));
  expect(chartData(history,'displacement_pct').map(d=>d.value)).toEqual([18,null,null,null,null,25]);
 });
 it('inserts a graph gap across stale communication intervals',()=>{
  const data=chartData([{received:100,sensors:{temperature_c:25}},{received:108,sensors:{temperature_c:40}}],'temperature_c',3);
  expect(data).toHaveLength(3);expect(data[1]).toMatchObject({value:null,gap:true});
 });
 it('uses a fixed percent domain so small changes do not look catastrophic',()=>{expect(chartDomain([{value:18}],'displacement_pct',18,15)).toEqual([0,100]);});
 it('includes demo threshold bounds when choosing a temperature domain',()=>{const [min,max]=chartDomain([{value:25}],'temperature_c',25,12);expect(min).toBeLessThan(13);expect(max).toBeGreaterThan(37);});
 it('formats unknown measurements without converting them to zero',()=>{expect(formatValue(null,'%')).toBe('Unavailable');expect(formatValue(Infinity)).toBe('Unavailable');expect(formatValue(false)).toBe('Clear');expect(formatValue(18,'%')).toBe('18 %');});
});
