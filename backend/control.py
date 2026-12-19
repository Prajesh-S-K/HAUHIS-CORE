"""Fail-closed operator leases. Only incoming browser messages generate heartbeats."""
import asyncio
import json
import secrets
from uuid import uuid4
from .config import ROUTES

class ControlError(ValueError): pass

class Controller:
    def __init__(self, db, transport, clock, mono):
        self.db,self.transport,self.clock,self.mono = db,transport,clock,mono
        self.lock = asyncio.Lock()
        self.session = None
        self.estop = True  # Each process start requires deliberate reset and arm.
        self.generation = 0
        self.last_input = 0
        self.move_until = 0
        self.active_mission = None
        self.mission_started = 0
        self.connected = False
        with db.transaction():
            db.db.execute("UPDATE missions SET status='ABORTED' WHERE status='RUNNING'")
            db.audit(clock(),'CONTROL_STARTUP',{'latched':True,'auto_resume':False})

    def status(self):
        return {'emergency_latched':self.estop,'armed':bool(self.session),'operator_connected':self.connected,
                'active_mission':self.active_mission,'localization':'UNVERIFIED_TIMED_DEMO'}

    def arm(self):
        if self.estop: raise ControlError('Reset emergency latch before arming')
        if self.session: raise ControlError('Another operator owns control')
        self.session=secrets.token_urlsafe(24)
        self.connected=False
        self.last_input=self.mono()
        self.generation+=1
        return self.session

    def check(self,session):
        if self.estop or not self.session or not secrets.compare_digest(self.session,session or ''):
            raise ControlError('No active operator authorization')
        if self.mono()-self.last_input>=1:
            raise ControlError('Operator authorization expired; re-arm required')

    async def reset(self):
        await self.stop('RESET_REQUEST')
        self.estop=False
        with self.db.transaction(): self.db.audit(self.clock(),'EMERGENCY_RESET',{'motion_authorized':False})

    def packet(self,action,mid=None,params=None,ttl=300):
        return {'v':1,'type':'command','command_id':'CMD-'+uuid4().hex[:16],'source':'C01','target':'R01',
                'action':action,'ttl_ms':min(300,ttl),'mission_id':mid,'params':params or {}}

    async def _send(self,p):
        with self.db.transaction():
            self.db.db.execute('INSERT INTO commands VALUES (?,?,?,?)',(p['command_id'],self.clock(),json.dumps(p),'SENDING'))
        try:
            result=await self.transport.send(p)
            with self.db.transaction(): self.db.db.execute('UPDATE commands SET status=? WHERE id=?',('SENT',p['command_id']))
            return result
        except Exception:
            with self.db.transaction(): self.db.db.execute('UPDATE commands SET status=? WHERE id=?',('DELIVERY_UNKNOWN',p['command_id']))
            raise

    async def stop(self,reason='OPERATOR_STOP',emergency=False):
        # Revoke before awaiting any network operation. Pending motion rechecks generation.
        self.generation+=1
        self.session=None
        self.connected=False
        self.move_until=0
        mid=self.active_mission
        self.active_mission=None
        if emergency: self.estop=True
        with self.db.transaction():
            if mid: self.db.db.execute("UPDATE missions SET status='ABORTED' WHERE id=? AND status='RUNNING'",(mid,))
            self.db.audit(self.clock(),'EMERGENCY_STOP' if emergency else 'STOP',{'reason':reason,'mission_id':mid})
        async with self.lock:
            try: await self._send(self.packet('EMERGENCY_STOP' if emergency else 'STOP',mid))
            except Exception:
                self.estop=True
                with self.db.transaction(): self.db.audit(self.clock(),'STOP_DELIVERY_FAILED',{'reason':reason,'local_watchdog_required':True})

    async def message(self,session,msg):
        self.check(session)
        action=msg.get('action')
        if action in ('STOP','EMERGENCY_STOP'):
            await self.stop(emergency=action=='EMERGENCY_STOP')
            return
        if action not in ('OPERATOR_HEARTBEAT','MOVE','START_MISSION'): raise ControlError('Unsupported operator message')
        self.connected=True
        self.last_input=self.mono()
        gen=self.generation
        async with self.lock:
            self.check(session)
            if gen!=self.generation: raise ControlError('Authorization changed')
            if action=='MOVE':
                if self.active_mission: raise ControlError('Stop mission before manual movement')
                direction=msg.get('direction')
                speed=msg.get('speed_pct',20)
                if direction not in ('FORWARD','BACKWARD','LEFT','RIGHT') or type(speed) is not int or not 1<=speed<=40:
                    raise ControlError('Invalid direction or speed')
                ttl=msg.get('ttl_ms',300)
                if type(ttl) is not int or not 1<=ttl<=300: raise ControlError('MOVE ttl_ms must be 1..300')
                self._ready()
                await self._send(self.packet('MOVE',params={'direction':direction,'speed_pct':speed},ttl=ttl))
                if self.generation==gen and self.session==session:
                    self.move_until=self.mono()+ttl/1000
            elif action=='START_MISSION':
                if self.active_mission or self.move_until: raise ControlError('Rover busy; stop and re-arm')
                self._ready()
                mid=msg.get('mission_id')
                row=self.db.db.execute('SELECT detail,status FROM missions WHERE id=?',(mid,)).fetchone()
                if not row or row['status']!='AWAITING_AUTHORIZATION': raise ControlError('Mission not awaiting authorization')
                mission=json.loads(row['detail']); route=ROUTES.get(mission['route_id'])
                if not route or route['zone_id']!=mission['zone_id']: raise ControlError('No bounded route')
                if msg.get('confirm_bounded_demo') is not True: raise ControlError('Explicit bounded demo authorization required')
                self.active_mission=mid;self.mission_started=self.mono()
                with self.db.transaction():
                    self.db.db.execute("UPDATE missions SET status='RUNNING' WHERE id=?",(mid,))
                    self.db.audit(self.clock(),'MISSION_AUTHORIZED',mission)
                await self._send(self.packet('START_MISSION',mid,{'route_id':mission['route_id'],'route':route,'tasks':mission['tasks']}))
            elif self.active_mission:
                row=self.db.db.execute('SELECT status FROM missions WHERE id=?',(self.active_mission,)).fetchone()
                if row and row[0]!='RUNNING':
                    self.active_mission=None
                else:
                    # One forwarded heartbeat per actual operator message. No background refresh.
                    await self._send(self.packet('MISSION_HEARTBEAT',self.active_mission,{'operator_present':True}))

    def _ready(self):
        obs=self.db.get('observations',{}).get('R01')
        if not obs or self.clock()-obs['received']>1.0: raise ControlError('Rover telemetry not fresh')
        p=obs['packet']; s=obs['sensors']
        if s.get('distance_cm') is None or s['distance_cm']<=25 or s.get('bumper') is not False:
            raise ControlError('Obstacle/bumper unavailable or unsafe')
        if p.get('mode')=='SAFE' or p.get('flags'): raise ControlError('Rover in safe/fault state')

    async def watchdog(self):
        if self.move_until or self.active_mission:
            try: self._ready()
            except ControlError:
                await self.stop('ROVER_SAFETY_OR_TELEMETRY_LOSS',emergency=True)
                return
        if self.session and self.mono()-self.last_input>=1:
            await self.stop('OPERATOR_TIMEOUT')
        elif self.move_until and self.mono()>=self.move_until:
            await self.stop('MANUAL_DEADMAN_EXPIRED')
        elif self.active_mission and self.mono()-self.mission_started>=8:
            await self.stop('BOUNDED_MISSION_TIMEOUT')
