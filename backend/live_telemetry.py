"""Read-only ESP32-S3 HTTP telemetry adapter (GET /latest/N01 and /latest/N02 only).

Never sends POST/PUT/DELETE/PATCH commands, never emits simulated incidents/risk/rover data,
and stores isolated telemetry under data/telemetry/.
"""
import asyncio
import copy
import json
import math
import time
import httpx
from .config import DEFAULT_RULES


NODE_IDENTITIES = {
    'N01': 'NODE_01',
    'N02': 'NODE_02',
}
MAX_HISTORY = 120


def _finite(value):
    if type(value) not in (int, float):
        return None
    return value if math.isfinite(value) else None


def _sanitize_json(value):
    if isinstance(value, dict):
        return {str(k): _sanitize_json(v) for k, v in value.items()}
    if isinstance(value, list):
        return [_sanitize_json(v) for v in value]
    if type(value) is bool or value is None or isinstance(value, str):
        return value
    if type(value) in (int, float):
        return value if math.isfinite(value) else None
    return str(value)


def _vector(raw, valid):
    if not valid or not isinstance(raw, dict):
        return {'x': None, 'y': None, 'z': None}
    return {
        'x': _finite(raw.get('x')),
        'y': _finite(raw.get('y')),
        'z': _finite(raw.get('z')),
    }


def _health(received, faults, now, rules):
    if received is None:
        return 'OFFLINE'
    age = max(0, now - received)
    if age > rules['offline_s']:
        return 'OFFLINE'
    if age > rules['stale_s']:
        return 'STALE'
    if faults:
        return 'FAULT'
    return 'OK'


class LiveTelemetry:
    def __init__(self, db, gateway_url='http://192.168.4.1', clock=time.time, transport=None, poll_interval=1.0):
        self.db = db
        self.gateway_url = gateway_url.rstrip('/')
        self.clock = clock
        self.poll_interval = poll_interval
        self.nodes = dict(NODE_IDENTITIES)
        self.client = httpx.AsyncClient(
            base_url=self.gateway_url,
            transport=transport,
            timeout=2.0,
            follow_redirects=False,
            trust_env=False,
        )
        with self.db.transaction():
            self.db.audit(self.clock(), 'TELEMETRY_STARTUP', {
                'mode': 'telemetry',
                'read_only': True,
                'gateway_url': self.gateway_url,
                'endpoints': [f'/latest/{nid}' for nid in self.nodes],
            })

    def _node_keys(self, node_id):
        suffix = node_id[1:]
        return f'live_node_{suffix}', f'live_history_node_{suffix}', f'live_gateway_error_{node_id}'

    async def poll_node(self, node_id, expected_id):
        response = await self.client.get(f'/latest/{node_id}')
        now = self.clock()
        # Any HTTP reply proves the gateway itself answered, even if this node returns 4xx/5xx or bad JSON.
        with self.db.transaction():
            self.db.set('live_gateway_status', {
                'reachable': True,
                'last_http': now,
                'last_status_code': response.status_code,
            })
        response.raise_for_status()
        packet = response.json()
        if not isinstance(packet, dict):
            raise ValueError(f'Invalid JSON object for {node_id}')
        if packet.get('node_id') != expected_id:
            raise ValueError(f'Unknown node identity for {node_id}')

        seq = packet.get('packet')
        if type(seq) is not int or seq < 0:
            raise ValueError('Invalid packet sequence')

        dht_valid = packet.get('dht_valid') is True
        mpu_valid = packet.get('mpu_valid') is True

        temperature_c = _finite(packet.get('temperature_c')) if dht_valid else None
        humidity_pct = _finite(packet.get('humidity_percent')) if dht_valid else None
        gas_raw = _finite(packet.get('mq2_raw'))
        pot_raw = _finite(packet.get('potentiometer_raw'))
        accel_g = _vector(packet.get('accel_g'), mpu_valid)
        gyro_dps = _vector(packet.get('gyro_dps'), mpu_valid)

        sanitized_packet = _sanitize_json(packet)

        sensors = {
            'temperature_c': temperature_c,
            'humidity_pct': humidity_pct,
            'dht_valid': dht_valid,
            'gas_raw': gas_raw,
            'mq2_raw': gas_raw,
            'potentiometer_raw': pot_raw,
            'mpu_valid': mpu_valid,
            'accel_g': accel_g,
            'gyro_dps': gyro_dps,
            # Reserved for later calibrated processing; never fabricated in read-only mode.
            'displacement_pct': None,
            'gas_deviation_pct': None,
            'roll_deg': None,
            'pitch_deg': None,
            'vibration_rms_g': None,
        }

        valid = {
            'dht': dht_valid and temperature_c is not None and humidity_pct is not None,
            'mpu': mpu_valid and all(v is not None for v in accel_g.values()) and all(v is not None for v in gyro_dps.values()),
            'gas': gas_raw is not None,
            'potentiometer': pot_raw is not None,
        }

        faults = []
        if not valid['dht']:
            faults.append('dht')
        if not valid['mpu']:
            faults.append('mpu')
        if not valid['gas']:
            faults.append('mq2_raw')
        if not valid['potentiometer']:
            faults.append('potentiometer_raw')

        node_key, history_key, err_key = self._node_keys(node_id)

        with self.db.transaction():
            previous = self.db.get(node_key, {})
            prev_seq = previous.get('seq')
            prev_raw = previous.get('raw_packet')

            # Clear stale error once a valid HTTP packet is received.
            self.db.set(err_key, None)

            # Ignore identical repeated packets so duplicates never refresh staleness or history.
            if prev_seq == seq and prev_raw == sanitized_packet:
                return False

            # Detect node counter reset (restart) without rejecting the new boot stream.
            if type(prev_seq) is int and seq < prev_seq:
                self.db.audit(now, 'NODE_RESTART_DETECTED', {
                    'node_id': node_id,
                    'previous_seq': prev_seq,
                    'new_seq': seq,
                })

            history = self.db.get(history_key, [])
            history.append({
                'received': now,
                'seq': seq,
                'sensors': sensors,
                'valid': valid,
            })
            history = history[-MAX_HISTORY:]

            self.db.set(node_key, {
                'seq': seq,
                'received': now,
                'sensors': sensors,
                'valid': valid,
                'node_id': node_id,
                'expected_node_id': expected_id,
                'faults': sorted(faults),
                'raw_packet': sanitized_packet,
            })
            self.db.set(history_key, history)
        return True

    async def safe_poll(self, node_id, expected_id):
        _, _, err_key = self._node_keys(node_id)
        try:
            await self.poll_node(node_id, expected_id)
            return {'node_id': node_id, 'ok': True, 'network_error': False}
        except httpx.RequestError as exc:
            with self.db.transaction():
                self.db.set(err_key, {
                    'time': self.clock(),
                    'node_id': node_id,
                    'kind': 'NETWORK',
                    'error': str(exc) or exc.__class__.__name__,
                })
            return {'node_id': node_id, 'ok': False, 'network_error': True}
        except Exception as exc:
            with self.db.transaction():
                self.db.set(err_key, {
                    'time': self.clock(),
                    'node_id': node_id,
                    'kind': 'DATA',
                    'error': str(exc) or exc.__class__.__name__,
                })
            return {'node_id': node_id, 'ok': False, 'network_error': False}

    async def poll(self):
        results = await asyncio.gather(
            *(self.safe_poll(node_id, expected_id) for node_id, expected_id in self.nodes.items())
        )
        all_network_failed = all(r['network_error'] for r in results)
        if all_network_failed:
            now = self.clock()
            with self.db.transaction():
                prev = self.db.get('live_gateway_status', {})
                self.db.set('live_gateway_status', {
                    'reachable': False,
                    'last_http': prev.get('last_http'),
                    'last_attempt': now,
                    'last_status_code': None,
                })
        return results

    async def run(self):
        while True:
            await self.poll()
            await asyncio.sleep(self.poll_interval)

    def history(self, device):
        if device not in self.nodes:
            return []
        _, history_key, _ = self._node_keys(device)
        return self.db.get(history_key, [])

    def snapshot(self):
        now = self.clock()
        rules = copy.deepcopy(DEFAULT_RULES)
        gw = self.db.get('live_gateway_status', {})
        last_http = gw.get('last_http')
        gw_reachable = bool(gw.get('reachable') and last_http is not None and (now - last_http) <= rules['stale_s'])

        devices = {}
        errors = {}
        for node_id, expected_id in self.nodes.items():
            node_key, _, err_key = self._node_keys(node_id)
            rec = self.db.get(node_key)
            err = self.db.get(err_key)
            if err:
                errors[node_id] = err
            if rec:
                received = rec.get('received')
                age_s = round(max(0, now - received), 2) if received is not None else None
                faults = rec.get('faults', [])
                health = _health(received, faults, now, rules)
                devices[node_id] = {
                    'node_id': node_id,
                    'expected_node_id': expected_id,
                    'seq': rec.get('seq'),
                    'received': received,
                    'age_s': age_s,
                    'health': health,
                    'faults': faults,
                    'sensors': rec.get('sensors', {}),
                    'valid': rec.get('valid', {}),
                    'raw_packet': rec.get('raw_packet'),
                    'last_error': err,
                    'transport': f'HTTP GET /latest/{node_id}',
                    'packet': {'device_id': node_id, 'node_id': expected_id, 'seq': rec.get('seq'), 'simulated': False},
                }
            else:
                devices[node_id] = {
                    'node_id': node_id,
                    'expected_node_id': expected_id,
                    'seq': None,
                    'received': None,
                    'age_s': None,
                    'health': 'OFFLINE',
                    'faults': ['no telemetry'],
                    'sensors': {},
                    'valid': {},
                    'raw_packet': None,
                    'last_error': err,
                    'transport': f'HTTP GET /latest/{node_id}',
                }

        for unavailable_id in ('R01', 'R01-CAM'):
            devices[unavailable_id] = {
                'device_id': unavailable_id,
                'health': 'UNAVAILABLE',
                'sensors': {},
                'faults': ['unavailable in read-only S3 telemetry mode'],
                'age_s': None,
                'unavailable': True,
            }

        return {
            'mode': 'telemetry',
            'read_only': True,
            'gateway_url': self.gateway_url,
            'gateway_connected': gw_reachable,
            'gateway': {
                'boot': 's3-live',
                'cursor': None,
                'received': last_http,
                'reachable': gw_reachable,
                'last_status_code': gw.get('last_status_code'),
                'errors': errors,
            },
            'data_loss': False,
            'rules': rules,
            'devices': devices,
            'assessments': {},
            'anomalies': [],
            'incidents': [],
            'missions': [],
            'routes': {},
            'diagnostics': self.db.rows('SELECT * FROM audit ORDER BY id DESC LIMIT 60'),
            'control': {
                'emergency_latched': True,
                'armed': False,
                'operator_connected': False,
                'active_mission': None,
                'read_only': True,
                'localization': 'UNAVAILABLE',
            },
        }

    async def close(self):
        await self.client.aclose()
