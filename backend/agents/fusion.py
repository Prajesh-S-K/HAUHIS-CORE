"""C-A03: only registered fixed-node geometry supports spatial fusion."""
from math import hypot
class SpatialFusion:
    def evaluate(self, anomalies, observations, zone, now, rules):
        active = [a for a in anomalies if a['zone_id']==zone and (a['persistent'] or a['severe']) and now-a['time'] <= rules['correlation_s'] and a['device'] in rules['nodes']]
        devices = sorted({a['device'] for a in active})
        pairs = []
        for i,d in enumerate(devices):
            for e in devices[i+1:]:
                x,y = rules['nodes'][d],rules['nodes'][e]
                if x['zone_id']==y['zone_id']==zone and hypot(x['x']-y['x'],x['y']-y['y']) <= rules['nearby_m']:
                    pairs.append([d,e])
        conflicts = [d for d,o in observations.items() if d in rules['nodes'] and o['packet']['zone_id']==zone and bool(active) and d not in devices and now-o['received']<=rules['stale_s'] and not o['faults']]
        return {'active':active,'devices':devices,'nearby_pairs':pairs,'conflicting_devices':conflicts}
