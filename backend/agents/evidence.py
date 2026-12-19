"""C-A07: traceable reports from stored evidence and command acknowledgements."""
import json
class EvidenceReporting:
    def report(self, db, event_id):
        rows = db.rows('SELECT * FROM incidents WHERE id=?',(event_id,))
        if not rows: raise ValueError('unknown incident')
        incident = rows[0]
        incident['assessment'] = json.loads(incident['assessment'])
        missions = db.rows('SELECT * FROM missions WHERE event_id=?',(event_id,))
        evidence = db.rows('SELECT * FROM evidence WHERE event_id=? ORDER BY time',(event_id,))
        commands = db.rows('SELECT * FROM commands ORDER BY time')
        ids = {m['id'] for m in missions}
        commands = [c for c in commands if json.loads(c['payload']).get('mission_id') in ids]
        timeline = [r for r in db.rows('SELECT * FROM audit ORDER BY time,id') if event_id in r['detail'] or any(m in r['detail'] for m in ids)]
        return {'incident':incident,'missions':missions,'evidence':evidence,'commands':commands,'timeline':timeline,
                'summary':f"{event_id}: {incident['status']}; {incident['assessment']['hazard_state']}; {len(evidence)} images. Demo rules, no calibrated accident probability."}
