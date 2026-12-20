import asyncio
import json
import httpx
import pytest
from fastapi.testclient import TestClient
from backend.app import create_app
from backend.config import Settings
from backend.live_telemetry import LiveTelemetry, MAX_HISTORY


def make_packet(node_id='NODE_01', seq=1, **overrides):
    p = {
        'node_id': node_id,
        'packet': seq,
        'dht_valid': True,
        'temperature_c': 27.5,
        'humidity_percent': 58.2,
        'mq2_raw': 1320,
        'potentiometer_raw': 640,
        'mpu_valid': True,
        'accel_g': {'x': 0.01, 'y': -0.02, 'z': 0.99},
        'gyro_dps': {'x': 0.2, 'y': -0.1, 'z': 0.05},
    }
    p.update(overrides)
    return p


def test_telemetry_settings_defaults_and_isolation(monkeypatch, tmp_path):
    monkeypatch.delenv('HAUHIS_DATA_DIR', raising=False)
    s = Settings(mode='telemetry')
    assert s.mode == 'telemetry'
    assert s.gateway_url == 'http://192.168.4.1'
    assert s.data_dir.name == 'telemetry'
    assert s.data_dir.parent.name == 'data'
    custom = Settings(mode='telemetry', data_dir=tmp_path, gateway_url='http://127.0.0.1:9999')
    assert custom.gateway_url == 'http://127.0.0.1:9999'


def test_get_only_mapping_vectors_and_no_simulated_mixing(tmp_path, clock):
    seen_requests = []

    def handler(request: httpx.Request):
        seen_requests.append((request.method, request.url.path))
        if request.url.path == '/latest/N01':
            return httpx.Response(200, json=make_packet('NODE_01', 10))
        if request.url.path == '/latest/N02':
            return httpx.Response(200, json=make_packet('NODE_02', 20, temperature_c=29.1, mq2_raw=1500))
        return httpx.Response(404)

    app = create_app(
        Settings(mode='telemetry', data_dir=tmp_path, gateway_url='http://s3.test'),
        background=False,
        clock=clock,
        mono=clock,
        telemetry_transport=httpx.MockTransport(handler),
    )
    with TestClient(app) as client:
        asyncio.run(app.state.live.poll())
        assert all(m == 'GET' for m, _ in seen_requests)
        assert {p for _, p in seen_requests} == {'/latest/N01', '/latest/N02'}

        state = client.get('/api/v1/state').json()
        assert state['mode'] == 'telemetry'
        assert state['read_only'] is True
        assert state['gateway_connected'] is True
        assert state['assessments'] == {}
        assert state['anomalies'] == []
        assert state['incidents'] == []
        assert state['missions'] == []
        assert state['devices']['R01']['health'] == 'UNAVAILABLE'
        assert state['devices']['R01-CAM']['health'] == 'UNAVAILABLE'

        n1 = state['devices']['N01']
        assert n1['health'] == 'OK'
        assert n1['seq'] == 10
        assert n1['sensors']['temperature_c'] == 27.5
        assert n1['sensors']['humidity_pct'] == 58.2
        assert n1['sensors']['gas_raw'] == 1320
        assert n1['sensors']['mq2_raw'] == 1320
        assert n1['sensors']['potentiometer_raw'] == 640
        assert n1['sensors']['accel_g'] == {'x': 0.01, 'y': -0.02, 'z': 0.99}
        assert n1['sensors']['gyro_dps'] == {'x': 0.2, 'y': -0.1, 'z': 0.05}
        assert n1['sensors']['displacement_pct'] is None
        assert n1['sensors']['gas_deviation_pct'] is None
        assert n1['packet']['simulated'] is False

        h1 = client.get('/api/v1/history/N01').json()
        assert len(h1) == 1 and h1[0]['seq'] == 10
        assert client.get('/api/v1/history/R01').json() == []


def test_invalid_flags_non_finite_and_independent_node_failures(tmp_path, clock):
    def handler(request: httpx.Request):
        if request.url.path == '/latest/N01':
            raw = json.dumps(make_packet(
                'NODE_01', 1,
                dht_valid=False,
                mpu_valid=False,
                mq2_raw=float('nan'),
                potentiometer_raw=True,
                accel_g={'x': float('inf'), 'y': 0, 'z': 0},
            ), allow_nan=True).encode()
            return httpx.Response(200, content=raw, headers={'content-type': 'application/json'})
        # N02 sends wrong identity -> fails independently while N01 succeeds and gateway stays reachable.
        return httpx.Response(200, json=make_packet('WRONG_NODE', 1))

    app = create_app(
        Settings(mode='telemetry', data_dir=tmp_path, gateway_url='http://s3.test'),
        background=False,
        clock=clock,
        mono=clock,
        telemetry_transport=httpx.MockTransport(handler),
    )
    with TestClient(app) as client:
        asyncio.run(app.state.live.poll())
        state = client.get('/api/v1/state').json()
        assert state['gateway_connected'] is True
        n1 = state['devices']['N01']
        assert n1['health'] == 'FAULT'
        assert set(n1['faults']) == {'dht', 'mpu', 'mq2_raw', 'potentiometer_raw'}
        assert n1['sensors']['temperature_c'] is None
        assert n1['sensors']['humidity_pct'] is None
        assert n1['sensors']['gas_raw'] is None
        assert n1['sensors']['potentiometer_raw'] is None
        assert n1['sensors']['accel_g'] == {'x': None, 'y': None, 'z': None}

        n2 = state['devices']['N02']
        assert n2['health'] == 'OFFLINE'
        assert n2['last_error']['kind'] == 'DATA'
        assert 'Unknown node identity' in n2['last_error']['error']


def test_duplicate_does_not_refresh_stale_offline_and_restart_recovers(tmp_path, clock):
    payloads = {
        '/latest/N01': make_packet('NODE_01', 5),
        '/latest/N02': make_packet('NODE_02', 5),
    }

    def handler(request: httpx.Request):
        return httpx.Response(200, json=payloads[request.url.path])

    app = create_app(
        Settings(mode='telemetry', data_dir=tmp_path, gateway_url='http://s3.test'),
        background=False,
        clock=clock,
        mono=clock,
        telemetry_transport=httpx.MockTransport(handler),
    )
    with TestClient(app) as client:
        asyncio.run(app.state.live.poll())
        assert len(client.get('/api/v1/history/N01').json()) == 1

        # Advance past stale_s (3 s) and re-poll identical packet -> gateway stays reachable, node becomes STALE.
        clock.advance(4)
        asyncio.run(app.state.live.poll())
        s1 = client.get('/api/v1/state').json()
        assert s1['gateway_connected'] is True
        assert s1['devices']['N01']['health'] == 'STALE'
        assert len(client.get('/api/v1/history/N01').json()) == 1

        # Advance past offline_s (10 s) with repeated packet -> OFFLINE while gateway remains reachable.
        clock.advance(8)
        asyncio.run(app.state.live.poll())
        s2 = client.get('/api/v1/state').json()
        assert s2['gateway_connected'] is True
        assert s2['devices']['N01']['health'] == 'OFFLINE'

        # Node restarts with packet counter reset to 0 -> accepted and logged as restart.
        clock.advance(1)
        payloads['/latest/N01'] = make_packet('NODE_01', 0, temperature_c=26.0)
        asyncio.run(app.state.live.poll())
        s3 = client.get('/api/v1/state').json()
        assert s3['devices']['N01']['health'] == 'OK'
        assert s3['devices']['N01']['seq'] == 0
        assert len(client.get('/api/v1/history/N01').json()) == 2
        assert any(d['kind'] == 'NODE_RESTART_DETECTED' for d in s3['diagnostics'])


def test_history_caps_at_120_and_all_network_errors_mark_gateway_unreachable(tmp_path, clock):
    seq = 0
    fail_net = False

    def handler(request: httpx.Request):
        if fail_net:
            raise httpx.ConnectError('gateway unreachable')
        return httpx.Response(200, json=make_packet('NODE_01' if 'N01' in request.url.path else 'NODE_02', seq))

    app = create_app(
        Settings(mode='telemetry', data_dir=tmp_path, gateway_url='http://s3.test'),
        background=False,
        clock=clock,
        mono=clock,
        telemetry_transport=httpx.MockTransport(handler),
    )
    with TestClient(app) as client:
        for i in range(130):
            seq = i
            clock.advance(1)
            asyncio.run(app.state.live.poll())
        hist = client.get('/api/v1/history/N01').json()
        assert len(hist) == MAX_HISTORY
        assert hist[0]['seq'] == 10 and hist[-1]['seq'] == 129

        fail_net = True
        clock.advance(1)
        asyncio.run(app.state.live.poll())
        s = client.get('/api/v1/state').json()
        assert s['gateway_connected'] is False
        assert s['gateway']['errors']['N01']['kind'] == 'NETWORK'
        assert s['gateway']['errors']['N02']['kind'] == 'NETWORK'


def test_server_blocks_all_commands_mutations_and_websocket_in_telemetry_mode(tmp_path, clock):
    app = create_app(
        Settings(mode='telemetry', data_dir=tmp_path, gateway_url='http://s3.test'),
        background=False,
        clock=clock,
        mono=clock,
        telemetry_transport=httpx.MockTransport(lambda req: httpx.Response(503)),
    )
    with TestClient(app) as client:
        for path, body in [
            ('/api/v1/control/reset', {}),
            ('/api/v1/control/arm', {}),
            ('/api/v1/control/stop', {'emergency': True}),
            ('/api/v1/simulator/scenario', {'scenario': 'hazard'}),
            ('/api/v1/incidents/INC-1/close', {'confirmed': True}),
            ('/api/v1/incidents/INC-1/missions', {}),
        ]:
            assert client.post(path, json=body).status_code == 403
        assert client.put('/api/v1/config', json={'persistence_s': 4}).status_code == 403
        assert client.post('/api/v1/camera/upload', data={}).status_code == 403
        assert client.post('/api/v1/images', data={}).status_code == 403
        assert client.get('/api/v1/incidents/INC-1').status_code == 404
        assert client.get('/api/v1/incidents/INC-1/replay').status_code == 404
        assert client.get('/api/v1/evidence/IMG-1').status_code == 404

        with pytest.raises(Exception):
            with client.websocket_connect('/api/v1/control/ws') as ws:
                ws.send_json({'session': 'anything'})
                ws.receive_json()
