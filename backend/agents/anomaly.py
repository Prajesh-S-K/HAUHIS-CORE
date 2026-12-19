"""C-A02: persistent sensor departures with receipt-time continuity."""
class AnomalyDetection:
    def evaluate(self, observations, previous, now, rules):
        result, memory = [], {}
        for device, obs in observations.items():
            for sensor, base in rules['baseline'].items():
                key = device+':'+sensor
                x = obs['sensors'].get(sensor)
                old = previous.get(key,{})
                fresh = now-obs['received'] <= rules['stale_s']
                ratio = abs(x-base)/rules['delta'][sensor] if x is not None else 0
                if fresh and ratio >= 1:
                    continuous = old.get('boot_id') == obs['packet']['boot_id'] and obs['received']-old.get('last',0) <= rules['stale_s']
                    same_sample = continuous and old.get('seq') == obs['packet']['seq']
                    start = old['start'] if continuous else obs['received']
                    count = old.get('count',0)+(0 if same_sample else 1) if continuous else 1
                    memory[key] = {'start':start,'last':obs['received'],'count':count,'seq':obs['packet']['seq'],'boot_id':obs['packet']['boot_id']}
                    sustained = obs['received']-start >= rules['persistence_s'] and count >= rules['min_samples']
                    result.append({'device':device,'sensor':sensor,'zone_id':obs['packet']['zone_id'],
                        'time':obs['received'],'persistent':sustained,'severe':ratio >= rules['severe_multiplier'], 'ratio':round(ratio,2)})
        return result, memory
