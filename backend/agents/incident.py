"""C-A06: incidents and proposed missions; never grants motion authority."""
import json
from uuid import uuid4
class IncidentInspection:
    def update(self, db, assessment, now):
        zone = assessment['zone_id']
        row = db.db.execute("SELECT id FROM incidents WHERE zone=? AND status='OPEN'",(zone,)).fetchone()
        if assessment['hazard_state']=='NORMAL': return row[0] if row else None
        if row:
            db.db.execute('UPDATE incidents SET assessment=? WHERE id=?',(json.dumps(assessment),row[0]))
            return row[0]
        event_id, mission_id = 'INC-'+uuid4().hex[:12], 'MSN-'+uuid4().hex[:12]
        db.db.execute('INSERT INTO incidents VALUES (?,?,?,?,?)',(event_id,zone,'OPEN',now,json.dumps(assessment)))
        mission = {'v':1,'type':'inspection_mission','mission_id':mission_id,'event_id':event_id,'target':'R01',
                   'zone_id':zone,'route_id':'ROUTE_A','status':'AWAITING_AUTHORIZATION',
                   'tasks':['ENVIRONMENTAL_INSPECTION','CAPTURE_IMAGE']}
        db.db.execute('INSERT INTO missions VALUES (?,?,?,?)',(mission_id,event_id,mission['status'],json.dumps(mission)))
        db.audit(now,'INCIDENT_CREATED',{'event_id':event_id,'assessment':assessment})
        return event_id
