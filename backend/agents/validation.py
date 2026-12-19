"""C-A01: observations and health, never coerce invalid values to zero."""
import math

GROUPS = {'gas_raw': 'gas', 'gas_deviation_pct': 'gas', 'temperature_c': 'dht',
'humidity_pct': 'dht', 'roll_deg': 'imu', 'pitch_deg': 'imu', 'vibration_rms_g': 'imu',
'displacement_pct': 'displacement', 'distance_cm': 'ultrasonic', 'pir': 'pir',
'bumper': 'bumper', 'battery_v': 'battery', 'co_raw': 'co'}
RANGES = {'gas_raw': (0,4095), 'co_raw': (0,4095), 'gas_deviation_pct': (-100,10000), 'temperature_c': (-40,125),
'humidity_pct': (0,100), 'roll_deg': (-180,180), 'pitch_deg': (-180,180),
'vibration_rms_g': (0,32), 'displacement_pct': (0,100), 'distance_cm': (0,500), 'battery_v': (0,25)}

class ValidationHealth:
    def validate(self, p):
        if p.get('v') != 1 or p.get('device_id') not in ('N01','N02','R01','R01-CAM'):
            raise ValueError('unsupported version or device')
        expected = {'N01':'node_telemetry','N02':'node_telemetry','R01':'rover_telemetry','R01-CAM':'camera_heartbeat'}
        if p.get('type') != expected[p['device_id']]:
            raise ValueError('telemetry type does not match identity')
        for k in ('boot_id','zone_id'):
            if not isinstance(p.get(k),str) or not 0 < len(p[k]) <= 64:
                raise ValueError('invalid '+k)
        for k in ('seq','uptime_ms'):
            if type(p.get(k)) is not int or p[k] < 0:
                raise ValueError('invalid '+k)
        sensors, valid = p.get('sensors',{}), p.get('valid',{})
        if not isinstance(sensors,dict) or not isinstance(valid,dict) or any(type(v) is not bool for v in valid.values()):
            raise ValueError('invalid sensors or validity flags')
        clean, faults = {}, []
        required = ['gas_raw','gas_deviation_pct','temperature_c','humidity_pct','roll_deg','pitch_deg','vibration_rms_g','displacement_pct'] if p['device_id'].startswith('N') else (['temperature_c','humidity_pct','distance_cm','co_raw','pir','bumper'] if p['device_id']=='R01' else [])
        for k in set(required) | set(sensors):
            x = sensors.get(k)
            group = GROUPS.get(k)
            # Legacy rover sends nullable bumper and omits valid.bumper.
            flag = valid.get(group, k == 'bumper' and type(x) is bool)
            ok = flag and x is not None
            if k in ('bumper','pir'):
                ok = ok and type(x) is bool
            elif k in RANGES:
                ok = ok and type(x) in (int,float) and math.isfinite(x) and RANGES[k][0] <= x <= RANGES[k][1]
            else:
                ok = False
            clean[k] = x if ok else None
            if not ok:
                faults.append(k)
        return {'packet':p, 'sensors':clean, 'faults':sorted(faults)}

    def health(self, received, faults, now, rules):
        age = max(0, now-received)
        return 'OFFLINE' if age > rules['offline_s'] else 'STALE' if age > rules['stale_s'] else 'FAULT' if faults else 'OK'
