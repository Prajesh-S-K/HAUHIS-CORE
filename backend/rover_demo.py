"""Real node-failure wireless rover dispatch controller for HAUHIS_MODE=demo.

Reuses LiveTelemetry (GET /latest/N01 and /latest/N02) while leaving the
existing read-only 'telemetry' mode and 'simulator' mode completely untouched.

Safety invariants:
- Boots DISARMED (armed=False). Zero automatic movement on startup/reconnect.
- Only dispatches when:
  1. Operator explicitly armed the demo (POST /api/v1/demo/arm)
  2. Gateway G01 is reachable (never dispatches on whole-gateway loss)
  3. Rover E1 (R01) is connected (fresh heartbeat <= 4.0 s) and IDLE
  4. A PREVIOUSLY SEEN node (N01 or N02) transitioned to OFFLINE
  5. That node failure episode has NOT already been dispatched (deduplicated)
  6. Emergency stop is NOT latched
- Never auto-restarts after reconnect or fault. Requires explicit Reset.
"""
import time
from uuid import uuid4
import httpx

ROVER_HEARTBEAT_TTL_S = 4.0
TARGET_NODES = ('N01', 'N02')


class RoverDemoController:
    def __init__(self, db, live, clock=time.time, rover_url='', transport=None):
        self.db = db
        self.live = live
        self.clock = clock
        self.default_rover_url = (rover_url or '').rstrip('/')
        self.client = httpx.AsyncClient(
            transport=transport,
            timeout=2.0,
            follow_redirects=False,
            trust_env=False,
        )
        # Runtime safety state (strictly DISARMED on every startup!)
        self.armed = False
        self.emergency_latched = False
        self.previously_seen = {'N01': False, 'N02': False}
        self.episode_dispatched = {'N01': False, 'N02': False}
        self.last_heartbeat = None
        self.last_heartbeat_at = None
        self.rover_url = self.default_rover_url
        self.active_dispatch = None   # {dispatch_id, target_id, route, trigger, acked, status, ...}
        self.last_error = ''
        self.planned_routes = {
            'N01': 'F3;STOP',   # Default straight-line demo: 3 x 10 cm = 30 cm -> STOP
            'N02': 'F3;R;F4;R;F3;STOP',
        }
        with self.db.transaction():
            self.db.audit(self.clock(), 'DEMO_STARTUP', {
                'mode': 'demo',
                'armed': False,
                'gateway_url': self.live.gateway_url,
            })

    def rover_connected(self, now=None):
        now = self.clock() if now is None else now
        return self.last_heartbeat_at is not None and (now - self.last_heartbeat_at) <= ROVER_HEARTBEAT_TTL_S

    def record_heartbeat(self, payload: dict):
        now = self.clock()
        if not isinstance(payload, dict):
            raise ValueError('Heartbeat payload must be a JSON object')
        ip = str(payload.get('ip') or '').strip()
        if ip and not self.rover_url:
            self.rover_url = f'http://{ip}'
        elif ip and self.rover_url.startswith('http://') and ip not in self.rover_url:
            # Update automatically when rover reconnects with a new DHCP IP
            self.rover_url = f'http://{ip}'
        self.last_heartbeat = dict(payload)
        self.last_heartbeat_at = now

        # Sync real execution status from rover back to active dispatch record
        if self.active_dispatch and payload.get('dispatch_id') == self.active_dispatch.get('dispatch_id'):
            rstate = payload.get('state')
            dstatus = payload.get('dispatch_status')
            self.active_dispatch['rover_state'] = rstate
            self.active_dispatch['estimated_cm'] = payload.get('estimated_cm', 0.0)
            self.active_dispatch['verified_arrival'] = payload.get('verified_arrival') is True
            self.active_dispatch['fault'] = payload.get('fault')
            self.active_dispatch['step'] = payload.get('step', 0)
            self.active_dispatch['total_steps'] = payload.get('total_steps', 0)
            if dstatus in ('RUNNING', 'COMPLETED', 'ABORTED'):
                self.active_dispatch['status'] = dstatus
                if dstatus in ('COMPLETED', 'ABORTED'):
                    self.armed = False  # Never stay armed after a run ends!
        return {'ok': True, 'server_time': now}

    def set_planned_route(self, target_id: str, route_text: str):
        if target_id not in TARGET_NODES:
            raise ValueError('Target must be N01 or N02')
        cleaned = ';'.join(
            t.strip().upper()
            for t in route_text.replace('\n', ';').replace(',', ';').split(';')
            if t.strip()
        )
        if not cleaned or not cleaned.endswith('STOP'):
            raise ValueError('Route must end with STOP')
        self.planned_routes[target_id] = cleaned
        return cleaned

    def set_rover_url(self, url: str):
        u = (url or '').strip().rstrip('/')
        if u and not (u.startswith('http://') or u.startswith('https://')):
            raise ValueError('rover_url must start with http:// or https://')
        self.rover_url = u
        return self.rover_url

    def observe_nodes(self, snap: dict):
        """Track previously seen nodes; return list of newly eligible offline targets."""
        gw_ok = snap.get('gateway_connected') is True
        if not gw_ok:
            # Never declare nodes failed because the whole gateway disconnected!
            return []
        eligible = []
        for nid in TARGET_NODES:
            dev = snap.get('devices', {}).get(nid) or {}
            health = dev.get('health')
            if dev.get('received') is not None and health in ('OK', 'STALE', 'FAULT'):
                self.previously_seen[nid] = True
            if self.previously_seen[nid] and health == 'OFFLINE':
                if not self.episode_dispatched[nid]:
                    eligible.append(nid)
        return eligible

    def arm(self, target_route_map=None, rover_url=None):
        snap = self.live.snapshot()
        if self.emergency_latched:
            raise RuntimeError('Emergency stop is latched. Reset demonstration first.')
        if not snap.get('gateway_connected'):
            raise RuntimeError('Gateway G01 is unreachable.')
        if rover_url:
            self.set_rover_url(rover_url)
        if not self.rover_connected():
            raise RuntimeError('Rover E1 (R01) heartbeat not detected. Connect rover to gateway Wi-Fi.')
        if target_route_map:
            for tid, rtxt in target_route_map.items():
                if tid in TARGET_NODES and rtxt:
                    self.set_planned_route(tid, rtxt)
        rover_state = (self.last_heartbeat or {}).get('state')
        if rover_state not in (None, 'IDLE'):
            raise RuntimeError(f'Rover must be IDLE to arm (currently {rover_state}). Reset rover first.')
        self.armed = True
        self.last_error = ''
        with self.db.transaction():
            self.db.audit(self.clock(), 'DEMO_ARMED', {
                'rover_url': self.rover_url,
                'planned_routes': dict(self.planned_routes),
            })
        return self.status(snap)

    def disarm(self):
        self.armed = False
        with self.db.transaction():
            self.db.audit(self.clock(), 'DEMO_DISARMED', {})
        return self.status()

    async def dispatch_to_node(self, target_id: str, route_text: str = None, trigger: str = 'AUTO_NODE_OFFLINE'):
        if target_id not in TARGET_NODES:
            raise ValueError('Invalid target node')
        if self.emergency_latched:
            raise RuntimeError('Emergency stop latched')
        if not self.armed:
            raise RuntimeError('Demo must be deliberately armed first')
        if not self.rover_url:
            raise RuntimeError('Rover URL unknown — wait for heartbeat or enter rover IP')
        if self.episode_dispatched[target_id] and trigger == 'AUTO_NODE_OFFLINE':
            return None  # Deduplicate!
        if self.active_dispatch and self.active_dispatch.get('status') in ('DISPATCHING', 'RUNNING'):
            return None  # Already executing!

        route_clean = self.set_planned_route(target_id, route_text or self.planned_routes[target_id])
        disp_id = f'DSP-{target_id}-{uuid4().hex[:8]}'
        self.episode_dispatched[target_id] = True
        self.active_dispatch = {
            'dispatch_id': disp_id,
            'target_id': target_id,
            'route': route_clean,
            'trigger': trigger,
            'created': self.clock(),
            'acked': False,
            'status': 'DISPATCHING',
            'rover_state': None,
            'estimated_cm': 0.0,
            'verified_arrival': False,
            'step': 0,
            'total_steps': 0,
            'fault': 'NONE',
        }
        try:
            resp = await self.client.post(
                f'{self.rover_url}/dispatch',
                json={'dispatch_id': disp_id, 'route': route_clean, 'arm': True},
            )
            data = resp.json() if resp.headers.get('content-type', '').startswith('application/json') else {}
            if resp.status_code == 200 and data.get('accepted') is True:
                self.active_dispatch['acked'] = True
                self.active_dispatch['status'] = 'RUNNING'
                self.last_error = ''
                with self.db.transaction():
                    self.db.audit(self.clock(), 'ROVER_DISPATCH_ACKED', dict(self.active_dispatch))
            else:
                reason = data.get('reason') or f'HTTP {resp.status_code}'
                self.active_dispatch['status'] = 'REJECTED'
                self.active_dispatch['fault'] = reason
                self.last_error = f'Rover rejected dispatch: {reason}'
                self.armed = False
                with self.db.transaction():
                    self.db.audit(self.clock(), 'ROVER_DISPATCH_REJECTED', {
                        'dispatch_id': disp_id, 'reason': reason,
                    })
        except Exception as exc:
            self.active_dispatch['status'] = 'LINK_FAILED'
            self.active_dispatch['fault'] = str(exc) or exc.__class__.__name__
            self.last_error = f'Failed to reach rover at {self.rover_url}: {exc}'
            self.armed = False
            with self.db.transaction():
                self.db.audit(self.clock(), 'ROVER_DISPATCH_FAILED', {
                    'dispatch_id': disp_id, 'error': str(exc),
                })
        return self.active_dispatch

    async def stop(self, emergency: bool = True, reason: str = 'OPERATOR_STOP'):
        self.armed = False
        if emergency:
            self.emergency_latched = True
        if self.active_dispatch and self.active_dispatch.get('status') in ('DISPATCHING', 'RUNNING'):
            self.active_dispatch['status'] = 'ABORTED'
            self.active_dispatch['fault'] = reason
        if self.rover_url:
            try:
                await self.client.post(f'{self.rover_url}/stop', json={'reason': reason})
            except Exception as exc:
                self.last_error = f'STOP sent locally; rover unreachable ({exc})'
        with self.db.transaction():
            self.db.audit(self.clock(), 'DEMO_STOP', {'emergency': emergency, 'reason': reason})
        return self.status()

    async def reset(self):
        self.armed = False  # Reset NEVER auto-arms!
        self.emergency_latched = False
        self.episode_dispatched = {'N01': False, 'N02': False}
        self.active_dispatch = None
        self.last_error = ''
        if self.rover_url:
            try:
                await self.client.post(f'{self.rover_url}/reset', json={})
            except Exception as exc:
                self.last_error = f'Demo reset locally; rover unreachable ({exc})'
        with self.db.transaction():
            self.db.audit(self.clock(), 'DEMO_RESET', {'armed': False})
        return self.status()

    async def tick(self):
        """Called every ~1 s by background task to watch real failures & ping active rover."""
        snap = self.live.snapshot()
        eligible = self.observe_nodes(snap)

        # Keep rover watchdog alive ONLY during an active remote dispatch
        if self.active_dispatch and self.active_dispatch.get('status') == 'RUNNING' and self.rover_url:
            try:
                await self.client.post(f'{self.rover_url}/ping', json={})
            except Exception:
                pass

        # Automatic single dispatch when armed and a previously seen node drops offline
        if self.armed and not self.emergency_latched and eligible and self.rover_connected():
            if not (self.active_dispatch and self.active_dispatch.get('status') in ('DISPATCHING', 'RUNNING')):
                target = eligible[0]
                await self.dispatch_to_node(target, trigger='AUTO_NODE_OFFLINE')

    def status(self, snap=None):
        now = self.clock()
        snap = snap or self.live.snapshot()
        offline_nodes = [
            nid for nid in TARGET_NODES
            if self.previously_seen[nid] and (snap.get('devices', {}).get(nid) or {}).get('health') == 'OFFLINE'
        ]
        return {
            'armed': self.armed,
            'emergency_latched': self.emergency_latched,
            'rover_connected': self.rover_connected(now),
            'rover_url': self.rover_url,
            'last_heartbeat_age_s': round(max(0.0, now - self.last_heartbeat_at), 2) if self.last_heartbeat_at else None,
            'rover': self.last_heartbeat,
            'previously_seen': dict(self.previously_seen),
            'offline_nodes': offline_nodes,
            'episode_dispatched': dict(self.episode_dispatched),
            'planned_routes': dict(self.planned_routes),
            'active_dispatch': self.active_dispatch,
            'last_error': self.last_error,
        }

    def enrich_snapshot(self, snap: dict):
        demo_st = self.status(snap)
        snap['mode'] = 'demo'
        snap['read_only'] = False
        snap['demo'] = demo_st
        snap['control'] = {
            'emergency_latched': self.emergency_latched,
            'armed': self.armed,
            'operator_connected': demo_st['rover_connected'],
            'active_mission': self.active_dispatch.get('dispatch_id') if self.active_dispatch else None,
            'read_only': False,
            'localization': 'ESTIMATED_TIMED_NO_ENCODERS',
        }
        # Populate real rover device card R01 instead of UNAVAILABLE
        hb = self.last_heartbeat or {}
        snap['devices']['R01'] = {
            'device_id': 'R01',
            'health': 'OK' if demo_st['rover_connected'] else 'OFFLINE',
            'age_s': demo_st['last_heartbeat_age_s'],
            'received': self.last_heartbeat_at,
            'sensors': {
                'distance_cm': hb.get('sonar_cm'),
                'battery_v': None,
                'bumper': None,
                'estimated_cm': hb.get('estimated_cm', 0.0),
            },
            'faults': [] if (hb.get('fault') in (None, 'NONE')) else [hb.get('fault')],
            'packet': {
                'device_id': 'R01',
                'mode': hb.get('state', 'OFFLINE'),
                'route': hb.get('route'),
                'dispatch_status': hb.get('dispatch_status'),
                'rssi': hb.get('rssi'),
                'ip': hb.get('ip'),
                'mac': hb.get('mac'),
                'verified_arrival': hb.get('verified_arrival') is True,
                'simulated': False,
            },
        }
        return snap

    async def close(self):
        await self.client.aclose()
