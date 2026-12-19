import copy
import json
from .config import DEFAULT_RULES
from .agents.validation import ValidationHealth
from .agents.anomaly import AnomalyDetection
from .agents.fusion import SpatialFusion
from .agents.risk import RiskAssessment
from .agents.confidence import ConfidenceExplainability
from .agents.incident import IncidentInspection
from .agents.evidence import EvidenceReporting

class Engine:
    def __init__(self, db, clock):
        self.db, self.clock = db, clock
        self.validation = ValidationHealth()
        self.anomaly = AnomalyDetection()
        self.fusion = SpatialFusion()
        self.risk = RiskAssessment()
        self.confidence = ConfidenceExplainability()
        self.incident = IncidentInspection()
        self.evidence = EvidenceReporting()

    def ingest(self, batch):
        if batch.get('v')!=1 or batch.get('gateway_id')!='G01' or not isinstance(batch.get('gateway_boot_id'),str) or not batch['gateway_boot_id']:
            raise ValueError('invalid gateway envelope')
        boot, events, cursor = batch['gateway_boot_id'],batch.get('events'),batch.get('next_cursor')
        if not isinstance(events,list) or len(events)>64 or type(cursor) is not int or cursor<0 or type(batch.get('data_loss')) is not bool:
            raise ValueError('invalid gateway cursor envelope')
        cursors = [e.get('cursor') for e in events]
        if any(type(c) is not int or c<=0 for c in cursors) or cursors != sorted(set(cursors)) or (cursors and cursor != cursors[-1]):
            raise ValueError('event order or next_cursor mismatch')
        now = self.clock()
        with self.db.transaction():
            current = self.db.get('gateway',{'boot':boot,'cursor':0})
            if current['boot'] != boot:
                retired = self.db.get('retired_boots',[])
                if boot in retired: raise ValueError('retired gateway boot replay')
                retired.append(current['boot'])
                self.db.set('retired_boots',retired)
                self.db.audit(now,'GATEWAY_RESTART',{'old':current['boot'],'new':boot,'possible_data_loss':True})
                self.db.set('data_loss',True)
                current = {'boot':boot,'cursor':0}
            if cursor < current['cursor']: raise ValueError('cursor regressed')
            expected = current['cursor']+1
            if not events and cursor!=current['cursor']:
                self.db.audit(now,'CURSOR_GAP',{'expected':current['cursor'],'received':cursor,'empty_batch':True})
                self.db.set('data_loss',True)
            if batch['data_loss']:
                self.db.audit(now,'DATA_LOSS',{'boot':boot,'after':current['cursor']})
                self.db.set('data_loss',True)
            observations = self.db.get('observations',{})
            for e in events:
                c,p = e['cursor'],e.get('payload')
                if not isinstance(p,dict): raise ValueError('event payload must be an object')
                if c > expected:
                    self.db.audit(now,'CURSOR_GAP',{'expected':expected,'received':c,'boot':boot})
                    self.db.set('data_loss',True)
                expected = max(expected,c+1)
                added = self.db.db.execute('INSERT OR IGNORE INTO events VALUES (?,?,?,?)',(boot,c,now,json.dumps(p,allow_nan=False))).rowcount
                if not added: continue
                try:
                    if p.get('type') in ('ack','command_ack'):
                        self._ack(p,now)
                        continue
                    obs = self.validation.validate(p)
                    # Device uptime is not laptop time. Sequence scopes are per device boot.
                    latest = observations.get(p['device_id'])
                    if latest and latest['packet']['boot_id']==p['boot_id'] and latest['packet']['seq'] >= p['seq']:
                        self.db.audit(now,'DUPLICATE_OR_OUT_OF_ORDER',p)
                        continue
                    if latest and latest['packet']['boot_id']!=p['boot_id']:
                        if self.db.db.execute('SELECT 1 FROM telemetry WHERE device=? AND boot=?',(p['device_id'],p['boot_id'])).fetchone():
                            self.db.audit(now,'RETIRED_DEVICE_BOOT',p)
                            continue
                    gateway_uptime=batch.get('_gateway_uptime_ms')
                    event_uptime=e.get('received_uptime_ms')
                    age=0
                    if gateway_uptime is not None:
                        if type(event_uptime) is not int or event_uptime<0 or event_uptime>gateway_uptime:
                            raise ValueError('invalid gateway receipt uptime')
                        age=(gateway_uptime-event_uptime)/1000
                    obs['received']=now-age
                    added = self.db.db.execute('INSERT OR IGNORE INTO telemetry VALUES (?,?,?,?,?)',
                        (p['device_id'],p['boot_id'],p['seq'],obs['received'],json.dumps(p))).rowcount
                    if added:
                        observations[p['device_id']]=obs
                        self.db.set('observations',observations)
                        # Each sample participates in persistence, even in a buffered batch.
                        self.assess(now)
                except (ValueError,TypeError,KeyError) as exc:
                    self.db.audit(now,'REJECTED_PACKET',{'reason':str(exc),'payload':p})
            self.db.set('gateway',{'boot':boot,'cursor':cursor,'received':now})
            self.assess(now)

    def _ack(self,p,now):
        if p.get('v')!=1 or p.get('device_id') not in ('R01','R01-CAM') or not isinstance(p.get('command_id'),str):
            raise ValueError('invalid acknowledgement')
        row = self.db.db.execute('SELECT payload FROM commands WHERE id=?',(p['command_id'],)).fetchone()
        if not row: raise ValueError('ack for unknown command')
        cmd = json.loads(row[0])
        if cmd['target'] != p['device_id']: raise ValueError('ack target mismatch')
        self.db.db.execute('UPDATE commands SET status=? WHERE id=?',(str(p.get('status','UNKNOWN')),p['command_id']))
        self.db.audit(now,'ACK',p | {'mission_id':cmd.get('mission_id')})
        mid = cmd.get('mission_id')
        if mid and cmd['action']=='START_MISSION' and p.get('status') in ('COMPLETED','FAILED','ABORTED'):
            row = self.db.db.execute('SELECT status FROM missions WHERE id=?',(mid,)).fetchone()
            if row and row[0]=='RUNNING':
                self.db.db.execute('UPDATE missions SET status=? WHERE id=?',(p['status'],mid))
                if p['status']=='COMPLETED':
                    pending=self.db.get('camera_requests',[])
                    pending.append({'mission_id':mid,'command_id':'CMD-CAM-'+__import__('uuid').uuid4().hex[:12],'image_id':'IMG-'+__import__('uuid').uuid4().hex[:12]})
                    self.db.set('camera_requests',pending)

    def assess(self, now=None):
        now = self.clock() if now is None else now
        rules = self.db.get('rules',copy.deepcopy(DEFAULT_RULES))
        obs = self.db.get('observations',{})
        # Rover environment readings are stored but cannot masquerade as fixed structural evidence.
        nodes = {d:o for d,o in obs.items() if d in rules['nodes'] and o['packet']['zone_id']==rules['nodes'][d]['zone_id']}
        anomalies,memory = self.anomaly.evaluate(nodes,self.db.get('anomaly_memory',{}),now,rules)
        self.db.set('anomaly_memory',memory)
        assessments = self.db.get('assessments',{})
        for zone in sorted({n['zone_id'] for n in rules['nodes'].values()}):
            expected = [d for d,n in rules['nodes'].items() if n['zone_id']==zone]
            states = [self.validation.health(nodes[d]['received'],nodes[d]['faults'],now,rules) if d in nodes else 'OFFLINE' for d in expected]
            health = 'OK' if all(x=='OK' for x in states) else 'STALE' if any(x in ('STALE','OFFLINE') for x in states) else 'FAULT'
            fused = self.fusion.evaluate(anomalies,nodes,zone,now,rules)
            risk,state = self.risk.evaluate(fused)
            old = assessments.get(zone,{})
            # Hazard is latched until an operator closes it with fresh normal inputs.
            order = {'NORMAL':0,'WATCH':1,'WARNING':2,'CRITICAL':3}
            if order.get(old.get('hazard_state'),0)>order[state]: risk,state=old['risk_score'],old['hazard_state']
            confidence,reasons = self.confidence.evaluate(fused,health)
            if state!='NORMAL' and not fused['active']:
                reasons.append('Prior hazard preserved pending operator resolution')
                confidence=min(confidence,25)
            a = {'v':1,'type':'hazard_assessment','zone_id':zone,'risk_score':risk,'confidence_score':confidence,
                 'hazard_state':state,'data_health':health,'contributing_devices':fused['devices'],
                 'reasons':reasons,'recommended_action':'ROVER_INSPECTION' if state!='NORMAL' else 'OBSERVE',
                 'model':'DEMO_RULES_V1','current_state':self.risk.evaluate(fused)[1]}
            if old.get('hazard_state') != state:
                self.db.audit(now,'HAZARD_TRANSITION',a)
            a['event_id'] = self.incident.update(self.db,a,now)
            assessments[zone]=a
        self.db.set('assessments',assessments)
        self.db.set('anomalies',anomalies)

    def snapshot(self):
        with self.db.transaction(): self.assess()
        now,rules=self.clock(),self.db.get('rules',DEFAULT_RULES)
        devices={d:o | {'health':self.validation.health(o['received'],o['faults'],now,rules),'age_s':round(max(0,now-o['received']),2)} for d,o in self.db.get('observations',{}).items()}
        for d in ('N01','N02','R01','R01-CAM'):
            devices.setdefault(d,{'health':'OFFLINE','sensors':{},'faults':['no telemetry'],'age_s':None})
        return {'devices':devices,'assessments':self.db.get('assessments',{}),'anomalies':self.db.get('anomalies',[]),
          'gateway':self.db.get('gateway',{}),'data_loss':self.db.get('data_loss',False),'rules':rules,
          'incidents':self.db.rows('SELECT * FROM incidents ORDER BY created DESC'),
          'missions':self.db.rows('SELECT * FROM missions'),
          'diagnostics':self.db.rows('SELECT * FROM audit ORDER BY id DESC LIMIT 60')}
