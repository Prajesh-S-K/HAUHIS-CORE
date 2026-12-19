"""Isolated in-process HTTP gateway plus virtual devices. No hardware sockets."""
import time
from uuid import uuid4
from fastapi import FastAPI, HTTPException

class VirtualGateway:
    def __init__(self, clock=time.monotonic):
        self.clock=clock;self.boot=uuid4().hex[:8];self.started=clock()
        self.events=[];self.cursor=0;self.seqs={};self.last_emit={};self.scenario='normal'
        self.estop=True;self.moving_until=0;self.mission=None;self.heartbeat=0
        self.completed_missions=set();self.pending_images=[];self.commands={};self.last_command=None;self.received=[];self.alarm=None
        self.app=FastAPI(title='HAUHIS isolated mock gateway')
        self.routes()
    def emit(self,p):
        self.cursor+=1
        self.events.append({'cursor':self.cursor,'received_uptime_ms':int((self.clock()-self.started)*1000),'payload':p})
        self.events=self.events[-64:]
    def tick(self,force=False):
        t=self.clock()
        if self.mission:
            if t-self.heartbeat>=1 or t-self.mission['start']>=8:
                self.ack(self.mission['command'],'ABORTED');self.mission=None;self.moving_until=0
            elif t-self.mission['start']>=1.5:
                self.completed_missions.add(self.mission['command']['mission_id']);self.ack(self.mission['command'],'COMPLETED');self.mission=None;self.moving_until=0
        for d in ('N01','N02','R01','R01-CAM'):
            interval=.2 if d=='R01' else 1
            if not force and t-self.last_emit.get(d,-1000)<interval-.001: continue
            if self.scenario=='offline' and d in ('N01','N02'): continue
            self.last_emit[d]=t
            self.seqs[d]=self.seqs.get(d,0)+1
            sensors={'gas_raw':1200,'gas_deviation_pct':0,'temperature_c':25,'humidity_pct':50,
                     'roll_deg':0,'pitch_deg':0,'vibration_rms_g':.01,'displacement_pct':18}
            if self.scenario in ('hazard','severe') and d in ('N01','N02'):
                sensors.update(displacement_pct=68 if self.scenario=='severe' else 40,roll_deg=7)
            valid={'gas':True,'dht':True,'imu':True,'displacement':True}
            if self.scenario=='fault' and d=='N01': valid['imu']=False; sensors['roll_deg']=None
            kind='node_telemetry'
            if d=='R01':
                kind='rover_telemetry'
                sensors={'temperature_c':25,'humidity_pct':50,'co_raw':None,'distance_cm':100,
                         'pir':False,'bumper':False,'battery_v':14.8}
                valid={'dht':True,'co':False,'ultrasonic':True,'pir':True,'battery':True}
                if self.scenario=='obstacle': sensors['distance_cm']=10;self.moving_until=0
            if d=='R01-CAM': kind='camera_heartbeat'; sensors={};valid={}
            self.emit({'v':1,'type':kind,'device_id':d,'boot_id':'virtual-'+self.boot,'zone_id':'ZONE_A',
                       'seq':self.seqs[d],'uptime_ms':int((t-self.started)*1000),'sensors':sensors,
                       'valid':valid,'flags':[],'local_state':'NORMAL','mode':'IDLE',
                       'pose_quality':'UNVERIFIED_TIMED_DEMO','simulated':True})
    def ack(self,p,status):
        self.emit({'v':1,'type':'ack','device_id':p['target'],'command_id':p['command_id'],
                   'mission_id':p.get('mission_id'),'status':status})
    def accept(self,p):
        if p.get('command_id') in self.commands: return {'v':1,'status':'DUPLICATE'}
        if p.get('target') not in ('R01','R01-CAM') or p.get('v')!=1: raise HTTPException(422,'invalid command')
        action=p.get('action'); t=self.clock()
        if action in ('MOVE','START_MISSION','MISSION_HEARTBEAT') and not 0<p.get('ttl_ms',0)<=300:
            raise HTTPException(422,'invalid TTL')
        self.commands[p['command_id']]=t;self.received.append(p);self.last_command=p
        if action in ('STOP','EMERGENCY_STOP'):
            self.moving_until=0
            if self.mission: self.ack(self.mission['command'],'ABORTED')
            self.mission=None
            if action=='EMERGENCY_STOP': self.estop=True
        elif action=='CAPTURE_IMAGE': self.pending_images.append(p)
        elif action=='RESET_EMERGENCY_STOP': self.estop=False
        elif action in ('MOVE','START_MISSION'):
            if self.estop: raise HTTPException(409,'emergency latch')
            if action=='MOVE': self.moving_until=t+p['ttl_ms']/1000
            else: self.mission={'start':t,'command':p};self.heartbeat=t
        elif action=='MISSION_HEARTBEAT':
            if self.mission and self.mission['command']['mission_id']==p.get('mission_id'):
                self.heartbeat=t
            elif p.get('mission_id') not in self.completed_missions:
                raise HTTPException(409,'no active mission')
            # A late heartbeat for a completed mission is a harmless no-op; it cannot restart motion.
        self.ack(p,'ACCEPTED')
        return {'v':1,'status':'ACCEPTED','command_id':p['command_id']}
    def routes(self):
        @self.app.get('/api/v1/events')
        async def events(after:int=0):
            selected=[e for e in self.events if e['cursor']>after][:16]
            return {'v':1,'gateway_id':'G01','gateway_boot_id':self.boot,
                    'next_cursor':selected[-1]['cursor'] if selected else after,
                    'data_loss':bool(self.events and after<self.events[0]['cursor']-1),'events':selected}
        @self.app.post('/api/v1/commands')
        async def commands(p:dict): return self.accept(p)
        @self.app.get('/api/v1/commands/{target}')
        async def pending(target:str):
            # Commands are executed immediately by the virtual device, never replayed here.
            return {'v':1,'command':None}
        @self.app.post('/api/v1/telemetry')
        async def telemetry(p:dict):
            self.emit(p); return {'v':1,'status':'ACCEPTED','device_id':p.get('device_id'),'seq':p.get('seq'),'event_cursor':self.cursor}
        @self.app.post('/api/v1/ack')
        async def ack(p:dict): self.emit(p | {'type':'ack'});return {'v':1,'status':'ACCEPTED'}
        @self.app.post('/api/v1/alarm')
        async def alarm(p:dict): self.alarm=p;return {'v':1,'status':'ACCEPTED'}
        @self.app.get('/api/v1/status')
        async def status(): return {'v':1,'gateway_id':'G01','gateway_boot_id':self.boot,'simulated':True,'uptime_ms':int((self.clock()-self.started)*1000),'moving':self.clock()<self.moving_until,'emergency_latched':self.estop}
        @self.app.get('/api/v1/devices')
        async def devices(): return {'v':1,'gateway_id':'G01','gateway_boot_id':self.boot,'devices':[{'device_id':d,'status':'OFFLINE' if self.clock()-self.last_emit.get(d,0)>10 else 'STALE' if self.clock()-self.last_emit.get(d,0)>3 else 'ONLINE','last_seq':s,'last_seen_ms_ago':int((self.clock()-self.last_emit.get(d,self.clock()))*1000)} for d,s in self.seqs.items()]}

# Optional standalone mock server; normal operation stays in-process.
virtual=VirtualGateway()
from contextlib import asynccontextmanager
@asynccontextmanager
async def mock_lifespan(app):
    import asyncio
    async def run():
        while True:
            virtual.tick()
            await asyncio.sleep(.2)
    task=asyncio.create_task(run())
    yield
    task.cancel()
    try: await task
    except asyncio.CancelledError: pass
app=virtual.app
app.router.lifespan_context=mock_lifespan
