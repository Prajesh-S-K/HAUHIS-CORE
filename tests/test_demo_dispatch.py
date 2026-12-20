"""Tests for Task 04 real node-failure wireless rover dispatch (HAUHIS_MODE=demo)."""
import asyncio
import json
import httpx
from backend.app import create_app
from backend.config import Settings


class FakeClock:
    def __init__(self, start=1000.0):
        self.t = start

    def __call__(self):
        return self.t

    def advance(self, seconds):
        self.t += seconds


def _node_pkt(node_id, expected_id, seq):
    return {
        'node_id': expected_id,
        'packet': seq,
        'dht_valid': True,
        'temperature_c': 26.5,
        'humidity_percent': 55.0,
        'mq2_raw': 410,
        'potentiometer_raw': 512,
        'mpu_valid': False,
        'accel_g': None,
        'gyro_dps': None,
    }


def test_demo_real_failure_dispatch_lifecycle(tmp_path):
    clock = FakeClock()
    node_state = {'N01_seq': 1, 'N02_seq': 1, 'n01_up': True, 'gw_up': True}
    rover_calls = []

    def gw_handler(request: httpx.Request):
        if not node_state['gw_up']:
            raise httpx.ConnectError('gateway unreachable')
        if request.url.path == '/latest/N01':
            if not node_state['n01_up']:
                return httpx.Response(503, json={'error': 'no fresh packet'})
            return httpx.Response(200, json=_node_pkt('N01', 'NODE_01', node_state['N01_seq']))
        if request.url.path == '/latest/N02':
            return httpx.Response(200, json=_node_pkt('N02', 'NODE_02', node_state['N02_seq']))
        return httpx.Response(404)

    def rover_handler(request: httpx.Request):
        body = json.loads(request.content.decode() or '{}') if request.content else {}
        rover_calls.append((request.method, request.url.path, body))
        if request.url.path == '/dispatch':
            return httpx.Response(200, json={'accepted': True, 'dispatch_id': body['dispatch_id']})
        return httpx.Response(200, json={'ok': True})

    async def scenario():
        settings = Settings(mode='demo', data_dir=tmp_path / 'demo', gateway_url='http://192.168.4.1')
        app = create_app(
            settings=settings,
            background=False,
            clock=clock,
            telemetry_transport=httpx.MockTransport(gw_handler),
            rover_transport=httpx.MockTransport(rover_handler),
        )
        live = app.state.live
        demo = app.state.demo

        # 1. Both nodes alive initially -> seen, NOT offline, NOT armed
        await live.poll()
        await demo.tick()
        assert demo.armed is False
        assert demo.previously_seen == {'N01': True, 'N02': True}
        assert len(rover_calls) == 0

        # 2. Rover sends heartbeat -> appears connected at 192.168.4.5
        demo.record_heartbeat({'rover_id': 'R01', 'ip': '192.168.4.5', 'state': 'IDLE', 'dispatch_status': 'IDLE', 'fault': 'NONE'})
        assert demo.rover_connected() is True
        assert demo.rover_url == 'http://192.168.4.5'

        # 3. N01 drops offline while NOT armed -> NO dispatch!
        node_state['n01_up'] = False
        clock.advance(12)
        node_state['N02_seq'] = 2
        await live.poll()
        await demo.tick()
        assert demo.status()['offline_nodes'] == ['N01']
        assert len(rover_calls) == 0  # Disarmed!

        # 4. Whole gateway disconnects while armed -> NEVER dispatch!
        node_state['n01_up'] = True
        clock.advance(1)
        node_state['N01_seq'] = 2
        node_state['N02_seq'] = 3
        await live.poll()
        demo.record_heartbeat({'rover_id': 'R01', 'ip': '192.168.4.5', 'state': 'IDLE', 'fault': 'NONE'})
        demo.arm(target_route_map={'N01': 'F3;STOP'})
        node_state['gw_up'] = False
        clock.advance(12)
        await live.poll()
        await demo.tick()
        assert len(rover_calls) == 0  # Gateway loss MUST NOT dispatch!

        # 5. Gateway healthy, N02 updating, rover heartbeat fresh, N01 physically disconnected >10 s -> SINGLE DISPATCH!
        node_state['gw_up'] = True
        node_state['n01_up'] = False
        node_state['N02_seq'] = 4
        clock.advance(12)
        demo.record_heartbeat({'rover_id': 'R01', 'ip': '192.168.4.5', 'state': 'IDLE', 'fault': 'NONE'})
        await live.poll()
        await demo.tick()
        dispatches = [c for c in rover_calls if c[1] == '/dispatch']
        assert len(dispatches) == 1
        disp_body = dispatches[0][2]
        assert disp_body['route'] == 'F3;STOP'
        assert disp_body['arm'] is True
        assert demo.active_dispatch['acked'] is True
        assert demo.active_dispatch['status'] == 'RUNNING'

        # 6. Duplicate tick while still offline -> NO second dispatch!
        clock.advance(2)
        node_state['N02_seq'] = 5
        await live.poll()
        await demo.tick()
        assert len([c for c in rover_calls if c[1] == '/dispatch']) == 1

        # 7. Rover reports COMPLETED via heartbeat -> auto-disarms!
        demo.record_heartbeat({
            'rover_id': 'R01', 'ip': '192.168.4.5', 'state': 'DONE',
            'dispatch_id': disp_body['dispatch_id'], 'dispatch_status': 'COMPLETED',
            'estimated_cm': 30.0, 'verified_arrival': False, 'fault': 'NONE',
        })
        assert demo.active_dispatch['status'] == 'COMPLETED'
        assert demo.active_dispatch['verified_arrival'] is False
        assert demo.armed is False

        # 8. N01 reconnects -> NO movement!
        node_state['n01_up'] = True
        node_state['N01_seq'] = 3
        await live.poll()
        await demo.tick()
        assert len([c for c in rover_calls if c[1] == '/dispatch']) == 1

        # 9. Emergency Stop hits rover /stop and latches!
        await demo.stop(emergency=True, reason='TEST_ESTOP')
        assert demo.emergency_latched is True
        assert any(c[1] == '/stop' for c in rover_calls)

        # 10. Reset clears latch & episode memory but stays DISARMED!
        await demo.reset()
        assert demo.emergency_latched is False
        assert demo.armed is False
        assert demo.episode_dispatched == {'N01': False, 'N02': False}
        assert any(c[1] == '/reset' for c in rover_calls)

        await demo.close()
        await live.close()
        app.state.db.db.close()

    asyncio.run(scenario())


def test_telemetry_mode_stays_strictly_read_only(tmp_path):
    settings = Settings(mode='telemetry', data_dir=tmp_path / 'telem', gateway_url='http://192.168.4.1')
    app = create_app(
        settings=settings,
        background=False,
        telemetry_transport=httpx.MockTransport(lambda r: httpx.Response(503)),
    )

    async def check():
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url='http://test') as client:
            r = await client.post('/api/v1/demo/arm', json={})
            assert r.status_code == 403
        await app.state.live.close()
        app.state.db.db.close()

    asyncio.run(check())
