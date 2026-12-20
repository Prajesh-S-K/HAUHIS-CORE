import React from 'react';
import {beforeEach,afterEach,describe,it,expect,vi} from 'vitest';
import {render,screen,waitFor,fireEvent,act,within} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import App from './App';
import {ThemeProvider} from './components/theme-provider';
vi.mock('recharts',async importOriginal=>{
 const original=await importOriginal();
 return {...original,ResponsiveContainer:({children})=><div>{React.cloneElement(children,{width:600,height:220})}</div>};
});
const BASE={
 mode:'simulator',gateway_connected:true,gateway:{boot:'test-boot',cursor:10},data_loss:false,
 control:{emergency_latched:true,armed:false,operator_connected:false,active_mission:null},
 rules:{baseline:{displacement_pct:18,temperature_c:25},delta:{displacement_pct:15,temperature_c:12},persistence_s:2,min_samples:3,stale_s:3,nodes:{N01:{x:2,y:2,zone_id:'ZONE_A'},N02:{x:4,y:2,zone_id:'ZONE_A'}}},
 devices:{N01:{health:'OK',age_s:.2,sensors:{displacement_pct:40,temperature_c:25},faults:[]},N02:{health:'OK',age_s:.2,sensors:{displacement_pct:40},faults:[]},R01:{health:'FAULT',age_s:.1,sensors:{distance_cm:100,bumper:false,co_raw:null},faults:['co_raw']},'R01-CAM':{health:'OK',age_s:.2,sensors:{},faults:[]}},
 assessments:{ZONE_A:{hazard_state:'WARNING',data_health:'OK',current_state:'WARNING',risk_score:75,confidence_score:90,reasons:['Persistent displacement departure','Neighbouring node support'],event_id:'INC-test'}},
 incidents:[{id:'INC-test',zone:'ZONE_A',status:'OPEN',created:1000,assessment:'{}'}],missions:[{id:'MSN-test',event_id:'INC-test',status:'AWAITING_AUTHORIZATION',detail:'{}'}],diagnostics:[],
};
let state,requests;
class FakeSocket{
 static instances=[];
 constructor(){this.readyState=0;this.sent=[];FakeSocket.instances.push(this);queueMicrotask(()=>{this.readyState=1;this.onopen?.();});}
 send(data){const m=JSON.parse(data);this.sent.push(m);if(m.session)queueMicrotask(()=>this.onmessage?.({data:JSON.stringify({status:'AUTHORIZED'})}));}
 close(){this.readyState=3;this.onclose?.();}
}
function renderApp(){return render(<ThemeProvider><App/></ThemeProvider>);}
beforeEach(()=>{
 state=structuredClone(BASE);requests=[];FakeSocket.instances=[];
 window.history.replaceState({},'','/');localStorage.clear();
 vi.stubGlobal('WebSocket',FakeSocket);
 vi.spyOn(document,'hasFocus').mockReturnValue(true);
 vi.stubGlobal('fetch',vi.fn(async(url,options={})=>{
  requests.push({url:String(url),...options});
  const path=String(url),body=options.body?JSON.parse(options.body):undefined;
  let value;
  if(path==='/api/v1/state')value=structuredClone(state);
  else if(path.startsWith('/api/v1/history/'))value=[{received:1000,sensors:{displacement_pct:18,temperature_c:25}},{received:1001,sensors:{displacement_pct:40,temperature_c:26}}];
  else if(path==='/api/v1/control/reset'){state.control.emergency_latched=false;value={};}
  else if(path==='/api/v1/control/arm')value={session:'test-session'};
  else if(path==='/api/v1/control/stop'){if(body?.emergency)state.control.emergency_latched=true;value={};}
  else if(path==='/api/v1/simulator/scenario')value={scenario:body.scenario};
  else if(path==='/api/v1/config')value=body;
  else if(path==='/api/v1/incidents/INC-test')value={incident:state.incidents[0],summary:'Demo report',missions:state.missions,evidence:[{id:'IMG-test',event_id:'INC-test',mission_id:'MSN-test',metadata:JSON.stringify({simulated:true}),sha256:'1234567890abcdef1234567890abcdef'}],timeline:[{id:1,time:1000,kind:'IMAGE_ATTACHED',detail:'{}'}]};
  else if(path.endsWith('/close')){state.incidents[0].status='CLOSED';value={status:'CLOSED'};}
  else if(path.endsWith('/missions'))value={status:'AWAITING_AUTHORIZATION'};
  else throw Error('Unexpected test request '+path);
  return {ok:true,json:async()=>value};
 }));
});
afterEach(()=>{vi.restoreAllMocks();});
describe('HAUHIS dashboard workflows',()=>{
 it('shows simulator identity, separate indices and device health',async()=>{
  renderApp();expect(await screen.findByText('ISOLATED SIMULATOR')).toBeVisible();
  expect(screen.getByText('Risk index')).toBeVisible();expect(screen.getByText('Evidence confidence')).toBeVisible();
  expect(screen.getByRole('button',{name:/Select R01, Inspection rover, FAULT/})).toBeVisible();
  expect(screen.getByRole('button',{name:'EMERGENCY STOP'})).toBeVisible();
 });
 it('persists light and dark preferences and restores them on remount',async()=>{
  const user=userEvent.setup(),view=renderApp();await screen.findByText('ISOLATED SIMULATOR');
  await user.click(screen.getByRole('button',{name:'Light theme'}));
  expect(document.documentElement).toHaveClass('light');expect(localStorage.getItem('hauhis-theme')).toBe('light');
  view.unmount();renderApp();expect(screen.getByRole('button',{name:'Light theme'})).toHaveAttribute('aria-pressed','true');
  await user.click(screen.getByRole('button',{name:'Dark theme'}));expect(document.documentElement).toHaveClass('dark');
 });
 it('selects devices and sensors through sidebar navigation',async()=>{
  const user=userEvent.setup();renderApp();await screen.findByText('ISOLATED SIMULATOR');
  await user.click(screen.getByRole('link',{name:'Devices & sensors'}));
  await user.click(screen.getByRole('button',{name:/Select R01, Inspection rover/}));
  await user.selectOptions(screen.getByRole('combobox',{name:'Chart sensor'}),'distance_cm');
  expect(screen.getByRole('combobox',{name:'Chart device'})).toHaveValue('R01');
  await waitFor(()=>expect(requests.some(r=>r.url==='/api/v1/history/R01')).toBe(true));
  expect(screen.getByText('The experimental CO channel is deliberately disabled in this simulator.')).toBeVisible();
 });
 it('keeps scenario injection and validated configuration updates working',async()=>{
  const user=userEvent.setup();renderApp();await screen.findByText('ISOLATED SIMULATOR');
  await user.click(screen.getByRole('link',{name:'Engineering'}));
  await user.click(screen.getByRole('button',{name:/hazard Persistent structural departures/}));
  expect(requests.find(r=>r.url==='/api/v1/simulator/scenario').body).toBe(JSON.stringify({scenario:'hazard'}));
  await user.click(screen.getByRole('button',{name:'Load current rules'}));
  await user.click(screen.getByRole('button',{name:'Save demo configuration'}));
  expect(requests.find(r=>r.url==='/api/v1/config').method).toBe('PUT');
 });
 it('opens camera evidence and permits deliberate incident resolution',async()=>{
  const user=userEvent.setup();renderApp();await screen.findByText('ISOLATED SIMULATOR');
  await user.click(screen.getByRole('link',{name:/Incident history/}));
  await user.click(await screen.findByRole('button',{name:/INC-test/}));
  expect(await screen.findByText('SIMULATED CAMERA FIXTURE')).toBeVisible();
  expect(screen.getByRole('img',{name:'Inspection evidence IMG-test'})).toHaveAttribute('src','/api/v1/evidence/IMG-test');
  await user.click(screen.getByRole('button',{name:'Confirm resolution'}));
  await waitFor(()=>expect(requests.some(r=>r.url.endsWith('/close')&&JSON.parse(r.body).confirmed===true)).toBe(true));
 });
 it('keeps deadman driving, authorized missions and emergency stop fail-closed',async()=>{
  const user=userEvent.setup();renderApp();await screen.findByText('ISOLATED SIMULATOR');
  await user.click(screen.getByRole('link',{name:'Rover operations'}));
  expect(screen.getByRole('button',{name:'Hold FORWARD'})).toBeDisabled();
  await user.click(screen.getByRole('button',{name:'Reset latch'}));
  await waitFor(()=>expect(screen.getByRole('button',{name:'Authorize operator'})).toBeEnabled());
  await user.click(screen.getByRole('button',{name:'Authorize operator'}));
  await waitFor(()=>expect(screen.getByRole('button',{name:'Hold FORWARD'})).toBeEnabled());
  const socket=FakeSocket.instances[0];
  await user.click(screen.getByRole('button',{name:'Authorize bounded inspection'}));
  expect(socket.sent).toContainEqual({action:'START_MISSION',mission_id:'MSN-test',confirm_bounded_demo:true});
  const forward=screen.getByRole('button',{name:'Hold FORWARD'});
  fireEvent.pointerDown(forward,{button:0,pointerId:1});
  await act(async()=>{await new Promise(r=>setTimeout(r,220));});
  const moves=socket.sent.filter(p=>p.action==='MOVE');expect(moves.length).toBeGreaterThanOrEqual(2);expect(moves.every(p=>p.ttl_ms===300)).toBe(true);
  fireEvent.pointerUp(forward,{button:0,pointerId:1});
  expect(socket.sent.at(-1).action).toBe('STOP');expect(socket.readyState).toBe(3);
  await user.click(screen.getByRole('button',{name:'EMERGENCY STOP'}));
  expect(requests.filter(r=>r.url==='/api/v1/control/stop').some(r=>JSON.parse(r.body).emergency===true)).toBe(true);
 });
 it('revokes authorization when navigating away from rover control',async()=>{
  const user=userEvent.setup();renderApp();await screen.findByText('ISOLATED SIMULATOR');
  await user.click(screen.getByRole('link',{name:'Rover operations'}));
  await user.click(screen.getByRole('button',{name:'Reset latch'}));await waitFor(()=>expect(screen.getByRole('button',{name:'Authorize operator'})).toBeEnabled());
  await user.click(screen.getByRole('button',{name:'Authorize operator'}));await waitFor(()=>expect(screen.getByRole('button',{name:'Hold FORWARD'})).toBeEnabled());
  await user.click(screen.getByRole('link',{name:'Overview'}));expect(FakeSocket.instances[0].readyState).toBe(3);
 });
});

describe('freshness and theme fallback',()=>{
 it('labels stale sensor history as last-known data instead of live',async()=>{
  state.devices.N01.health='STALE';renderApp();
  expect(await screen.findByText('Last known data')).toBeVisible();
  expect(screen.getByText('Current data is unavailable. The graph preserves the last known observations.')).toBeVisible();
 });
 it('falls back safely when a stored theme is invalid',async()=>{
  localStorage.setItem('hauhis-theme','untrusted-value');renderApp();await screen.findByText('ISOLATED SIMULATOR');
  expect(document.documentElement).toHaveClass('dark');
  const user=userEvent.setup();await user.click(screen.getByRole('button',{name:'System theme'}));
  expect(localStorage.getItem('hauhis-theme')).toBe('system');expect(document.documentElement).toHaveClass('light');
 });
});

describe('independent transport health',()=>{
 it('does not call the gateway disconnected after an invalid configuration edit',async()=>{
  const user=userEvent.setup();renderApp();await screen.findByText('ISOLATED SIMULATOR');
  await user.click(screen.getByRole('link',{name:'Engineering'}));
  await user.type(screen.getByRole('textbox',{name:'Demo configuration JSON'}),'invalid JSON');
  await user.click(screen.getByRole('button',{name:'Save demo configuration'}));
  expect(await screen.findByRole('alert')).toBeVisible();
  expect(screen.getByText(/Gateway connected/)).toBeVisible();
 });
});


describe('underground operations console',()=>{
 it('connects keyboard selection on the zone plan to the device and graph context',async()=>{
  const user=userEvent.setup();renderApp();await screen.findByText('ISOLATED SIMULATOR');
  const node=screen.getByRole('button',{name:'Inspect N02 on map'});node.focus();
  await user.keyboard('{Enter}');
  expect(node).toHaveAttribute('aria-pressed','true');
  expect(screen.getByRole('combobox',{name:'Chart device'})).toHaveValue('N02');
  expect(screen.getByRole('button',{name:/Select N02, Fixed monitor 02/})).toHaveAttribute('aria-pressed','true');
 });
 it('opens the active incident directly from the current-condition workspace',async()=>{
  const user=userEvent.setup();renderApp();await screen.findByText('ISOLATED SIMULATOR');
  await user.click(screen.getByRole('button',{name:'Review incident evidence'}));
  expect(await screen.findByText('SIMULATED CAMERA FIXTURE')).toBeVisible();
  expect(location.hash).toBe('#incidents');
 });
 it('keeps an emergency stop available inside mobile navigation and supports Escape',async()=>{
  vi.spyOn(window,'matchMedia').mockImplementation(query=>({matches:query.includes('max-width'),media:query,addEventListener:vi.fn(),removeEventListener:vi.fn()}));
  const user=userEvent.setup();renderApp();await screen.findByText('ISOLATED SIMULATOR');
  const menu=screen.getByRole('button',{name:'Open navigation'});await user.click(menu);
  const sidebar=screen.getByLabelText('Application sidebar');
  await user.click(within(sidebar).getByRole('button',{name:'EMERGENCY STOP'}));
  expect(requests.filter(r=>r.url==='/api/v1/control/stop').some(r=>JSON.parse(r.body).emergency===true)).toBe(true);
  await user.keyboard('{Escape}');expect(sidebar).toHaveAttribute('inert');expect(menu).toHaveFocus();
 });
});

it('links comparison and incident markers to the same window',async()=>{
 renderApp();
 const select=await screen.findByLabelText('Compare sensor');
 fireEvent.change(select,{target:{value:'temperature_c'}});
 expect(await screen.findByRole('img',{name:'Temperature comparison graph'})).toBeVisible();
 expect(screen.getByText(/Incident opened .*INC-test/)).toBeVisible();
});
it('keeps delayed history from replacing a newer node selection',async()=>{
 const original=fetch.getMockImplementation();
 let release;
 fetch.mockImplementation((url,o)=>url.endsWith('history/N01')?new Promise(resolve=>{release=resolve;}):original(url,o));
 renderApp();await screen.findByText('ISOLATED SIMULATOR');
 fireEvent.click(screen.getByLabelText('Inspect N02 on map'));
 await screen.findByRole('img',{name:/N02 .*2 valid/});
 await act(async()=>release({ok:true,json:async()=>[]}));
 expect(screen.getByRole('img',{name:/N02 .*2 valid/})).toBeVisible();
});
it('retains existing evidence when an upload fails and restores focus on Escape',async()=>{
 const original=fetch.getMockImplementation();
 fetch.mockImplementation((url,o)=>url.endsWith('camera/upload')?Promise.resolve({ok:false,json:async()=>({detail:'Upload refused'})}):original(url,o));
 renderApp();fireEvent.click(await screen.findByText('Review incident evidence'));
 const trace=await screen.findByText('Trace evidence');fireEvent.click(trace);
 const drawer=screen.getByLabelText('Evidence trace');
 expect(within(drawer).getByText(/Simulated image/)).toBeVisible();
 fireEvent.keyDown(drawer,{key:'Escape'});expect(trace).toHaveFocus();
 fireEvent.change(screen.getByLabelText('Attach simulator camera image'),{target:{files:[new File(['bad'],'bad.png',{type:'image/png'})]}});
 expect(await screen.findByText('Upload refused')).toBeVisible();
 expect(screen.getByText('IMG-test')).toBeVisible();
});
it('locks manual controls when the operator socket disconnects',async()=>{
 state.control.emergency_latched=false;
 renderApp();await screen.findByText('ISOLATED SIMULATOR');
 fireEvent.click(screen.getByRole('link',{name:'Rover operations'}));
 fireEvent.click(await screen.findByText('Authorize operator'));
 await screen.findByText('Operator authorized');
 act(()=>FakeSocket.instances.at(-1).close());
 expect(screen.getByLabelText('Hold FORWARD')).toBeDisabled();
 expect(screen.getByText('Authorize bounded inspection')).toBeDisabled();
});
it('explores a layer, compares nodes and opens the decision without sending commands',async()=>{
 renderApp();await screen.findByText('ISOLATED SIMULATOR');
 fireEvent.change(screen.getByLabelText('Map sensor layer'),{target:{value:'temperature_c'}});
 expect(screen.getByLabelText('Chart sensor')).toHaveValue('temperature_c');
 fireEvent.click(screen.getByText('Zoom in'));fireEvent.click(screen.getByText('Right'));
 fireEvent.click(screen.getByText('Compare N01 and N02'));
 expect(screen.getByText(/N01 · 25 °C/)).toBeVisible();
 fireEvent.click(screen.getByRole('button',{name:/05 Confidence/}));
 expect(screen.getByText(/90\/100 · data health/)).toBeVisible();
 expect(FakeSocket.instances).toHaveLength(0);
});
it('loads replay on demand and scrubs without arming',async()=>{
 const original=fetch.getMockImplementation();
 fetch.mockImplementation((url,o)=>url.endsWith('/replay')?Promise.resolve({ok:true,json:async()=>[{time:990,device:'N01',sensors:{displacement_pct:31}}]}):original(url,o));
 renderApp();fireEvent.click(await screen.findByText('Review incident evidence'));
 fireEvent.click(await screen.findByText('Replay incident'));
 const slider=await screen.findByLabelText('Historical record');
 fireEvent.change(slider,{target:{value:'1'}});
 expect(slider).toHaveValue('1');
 expect(FakeSocket.instances).toHaveLength(0);
 expect(requests.filter(r=>r.method==='POST')).toHaveLength(0);
});

describe('personal workspace and exhibition',()=>{
 it('persists pins and panel sizing, labels stale data and exits focus',async()=>{
  const view=renderApp();await screen.findByText('ISOLATED SIMULATOR');
  fireEvent.click(screen.getByRole('button',{name:/Pin N01/}));
  fireEvent.change(screen.getByLabelText('Map width'),{target:{value:'63'}});
  view.unmount();state.gateway_connected=false;renderApp();await screen.findByText('ISOLATED SIMULATOR');
  expect(screen.getByLabelText('Map width')).toHaveValue('63');
  expect(screen.getByRole('button',{name:/N01 · Displacement emulator 40 % STALE/})).toBeVisible();
  fireEvent.change(screen.getByLabelText('Focus view'),{target:{value:'logic'}});
  fireEvent.keyDown(window,{key:'Escape'});
  expect(screen.getByLabelText('Focus view')).toHaveValue('all');
  fireEvent.click(screen.getByLabelText('Remove N01:displacement_pct'));
  expect(screen.queryByLabelText('Remove N01:displacement_pct')).toBeNull();
 });
 it('opens keyboard search and finds evidence without granting movement',async()=>{
  renderApp();await screen.findByText('ISOLATED SIMULATOR');
  fireEvent.keyDown(window,{ctrlKey:true,key:'k'});
  const input=screen.getByLabelText('Find pages, sensors or incidents');
  fireEvent.change(input,{target:{value:'INC-test'}});fireEvent.keyDown(input,{key:'Enter'});
  expect(await screen.findByText('Trace evidence')).toBeVisible();
  expect(FakeSocket.instances).toHaveLength(0);
 });
 it('requires explicit scenario changes and leaves all rover authority separate',async()=>{
  renderApp();await screen.findByText('ISOLATED SIMULATOR');
  fireEvent.click(screen.getByText('Start guide'));fireEvent.click(screen.getByText('Next'));
  expect(requests.some(r=>r.method==='POST')).toBe(false);
  fireEvent.click(screen.getByText('Simulate hazard'));
  expect(requests.filter(r=>r.method==='POST').map(r=>r.url)).toEqual(['/api/v1/simulator/scenario']);
  fireEvent.click(screen.getByText('Next'));fireEvent.click(screen.getByText('Next'));fireEvent.click(screen.getByText('View rover operations'));
  expect(await screen.findByText('Authorize operator')).toBeDisabled();
  expect(FakeSocket.instances).toHaveLength(0);
 });
 it('excludes scenario controls on hardware and keeps emergency stop accessible in exhibition',async()=>{
  state.mode='hardware';renderApp();await screen.findByText('REAL HARDWARE');
  expect(screen.queryByText('Start guide')).toBeNull();
  fireEvent.click(screen.getByText('Exhibition'));
  expect(screen.getByText('Exit exhibition')).toBeVisible();
  fireEvent.click(screen.getByLabelText('EMERGENCY STOP'));
  expect(requests.some(r=>r.url.endsWith('/stop')&&JSON.parse(r.body).emergency)).toBe(true);
 });
});

describe('top bar Connections menu',()=>{
 it('opens Connections X/4 inside App, keeps EMERGENCY STOP accessible, and closes on Escape without leaving focus view',async()=>{
  const user=userEvent.setup();renderApp();await screen.findByText('ISOLATED SIMULATOR');
  fireEvent.change(screen.getByLabelText('Focus view'),{target:{value:'logic'}});
  const trigger=screen.getByRole('button',{name:/Connections 4\/4/});
  await user.click(trigger);
  expect(screen.getByRole('dialog',{name:'Connections'})).toBeVisible();
  expect(screen.getByRole('button',{name:'EMERGENCY STOP'})).toBeVisible();
  await user.keyboard('{Escape}');
  expect(screen.queryByRole('dialog',{name:'Connections'})).toBeNull();
  expect(trigger).toHaveFocus();
  expect(screen.getByLabelText('Focus view')).toHaveValue('logic');
 });
});

describe('LIVE S3 READ ONLY telemetry mode',()=>{
 it('renders raw S3 telemetry labels, vectors, unavailable rover and blocks UI mutations',async()=>{
  state={
   mode:'telemetry',read_only:true,gateway_connected:true,gateway_url:'http://192.168.4.1',
   gateway:{boot:'s3-live',cursor:null,received:1000,reachable:true},data_loss:false,
   control:{emergency_latched:true,armed:false,operator_connected:false,active_mission:null,read_only:true},
   rules:BASE.rules,assessments:{},anomalies:[],incidents:[],missions:[],diagnostics:[],
   devices:{
    N01:{node_id:'N01',expected_node_id:'NODE_01',seq:7,health:'OK',age_s:.4,faults:[],sensors:{temperature_c:27.5,humidity_pct:58.2,gas_raw:1320,mq2_raw:1320,potentiometer_raw:640,dht_valid:true,mpu_valid:true,accel_g:{x:.01,y:-.02,z:.99},gyro_dps:{x:.2,y:-.1,z:.05}}},
    N02:{node_id:'N02',expected_node_id:'NODE_02',seq:8,health:'OK',age_s:.5,faults:[],sensors:{temperature_c:28.1,humidity_pct:55.0,gas_raw:1200,mq2_raw:1200,potentiometer_raw:500,dht_valid:true,mpu_valid:true,accel_g:{x:0,y:0,z:1},gyro_dps:{x:0,y:0,z:0}}},
    R01:{health:'UNAVAILABLE',age_s:null,sensors:{},faults:['unavailable'],unavailable:true},
    'R01-CAM':{health:'UNAVAILABLE',age_s:null,sensors:{},faults:['unavailable'],unavailable:true},
   },
  };
  const user=userEvent.setup();renderApp();
  expect(await screen.findAllByText('LIVE S3 READ ONLY')).not.toHaveLength(0);
  expect(screen.getByRole('button',{name:/Controls disabled in read-only telemetry mode/})).toBeDisabled();
  expect(screen.getByText('Raw telemetry')).toBeVisible();
  expect(screen.queryByText('Risk index')).toBeNull();
  await user.click(screen.getByRole('link',{name:'Devices & sensors'}));
  expect(await screen.findByText(/x:0\.01 y:-0\.02 z:0\.99 g/)).toBeVisible();
  expect(screen.getByText(/x:0\.2 y:-0\.1 z:0\.05 °\/s/)).toBeVisible();
  await user.click(screen.getByRole('link',{name:'Rover operations'}));
  expect(await screen.findByText('Rover operations unavailable')).toBeVisible();
  await user.click(screen.getByRole('link',{name:'Incident history'}));
  expect(await screen.findByText('Incidents unavailable')).toBeVisible();
  expect(requests.filter(r=>r.method&&r.method!=='GET')).toHaveLength(0);
 });
});
