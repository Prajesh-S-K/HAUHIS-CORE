import json
import pytest
from fastapi.testclient import TestClient
from backend.app import create_app
from backend.config import Settings
from conftest import packet, batch, ready

@pytest.fixture
def client(tmp_path,clock):
    app=create_app(Settings(mode='simulator',data_dir=tmp_path),background=False,clock=clock,mono=clock)
    with TestClient(app) as c:yield c

def make_incident(client):
    engine=client.app.state.engine
    engine.ingest(batch(packet(displacement_pct=70),packet('N02')))
    return engine.snapshot()['incidents'][0],engine.snapshot()['missions'][0]

def test_simulator_default_and_config_validation(client):
    r=client.get('/api/v1/state');assert r.status_code==200 and r.json()['mode']=='simulator'
    assert client.put('/api/v1/config',json={'delta':{'x':0}}).status_code==422
    assert client.put('/api/v1/config',json={'persistence_s':0}).status_code==422
    assert client.put('/api/v1/config',json={'min_samples':1.5}).status_code==422
    assert client.put('/api/v1/config',json={'persistence_s':4}).status_code==200
    assert client.get('/api/v1/state').json()['rules']['persistence_s']==4

def test_unknown_scenario_and_cross_origin_denied(client):
    assert client.post('/api/v1/simulator/scenario',json={'scenario':'oops'}).status_code==422
    assert client.post('/api/v1/control/arm',json={},headers={'Origin':'https://attacker.example'}).status_code==403

def test_incident_resolution_rejects_stale_then_closes_fresh(client,clock):
    inc,m=make_incident(client);eid=inc['id']
    assert client.post(f'/api/v1/incidents/{eid}/close',json={'confirmed':True}).status_code==409
    clock.advance(11)
    assert client.post(f'/api/v1/incidents/{eid}/close',json={'confirmed':True}).status_code==409
    client.app.state.engine.ingest(batch(packet(seq=2),packet('N02',2),start=3))
    assert client.post(f'/api/v1/incidents/{eid}/close',json={'confirmed':True}).status_code==200
    assert client.get('/api/v1/state').json()['assessments']['ZONE_A']['hazard_state']=='NORMAL'
    assert client.get(f'/api/v1/incidents/{eid}').json()['incident']['status']=='CLOSED'

# Small valid PNG, not a filename or arbitrary HTML payload.
PNG=__import__('base64').b64decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWQAAAABJRU5ErkJggg==')

def test_multipart_id_association_dedup_and_report(client):
    inc,m=make_incident(client)
    fields={'event_id':inc['id'],'mission_id':m['id'],'device_id':'R01-CAM','image_id':'IMG-1'}
    upload=lambda f,data:client.post('/api/v1/camera/upload',data=f,files={'file':('../../bad.png',data,'image/png')})
    assert upload(fields,PNG).status_code==200
    assert upload(fields,PNG).json()['status']=='DUPLICATE'
    assert upload(fields|{'mission_id':'bad'},PNG).status_code==409
    assert upload(fields|{'image_id':'IMG-2'},b'<html>bad</html>').status_code==415
    assert upload(fields|{'image_id':'IMG-3'},b'X'*2_000_001).status_code==413
    report=client.get('/api/v1/incidents/'+inc['id']).json()
    assert len(report['evidence'])==1 and report['timeline']
    assert client.get('/api/v1/evidence/IMG-1').content==PNG

def test_websocket_disconnect_and_emergency(client,clock):
    c=client.app.state.control;db=client.app.state.db
    ready(db,clock)
    assert client.post('/api/v1/control/reset',json={}).status_code==200
    session=client.post('/api/v1/control/arm',json={}).json()['session']
    with client.websocket_connect('/api/v1/control/ws') as ws:
        ws.send_json({'session':session});assert ws.receive_json()['status']=='AUTHORIZED'
        ws.send_json({'action':'MOVE','direction':'FORWARD','ttl_ms':300});assert ws.receive_json()['status']=='ACCEPTED'
    assert not c.session
    assert client.app.state.gateway.virtual.received[-1]['action']=='STOP'
    client.post('/api/v1/control/stop',json={'emergency':True})
    assert c.estop
    assert client.post('/api/v1/control/arm',json={}).status_code==409

def test_invalid_ws_session_cannot_stop_other_operator(client,clock):
    c=client.app.state.control;c.estop=False;s=c.arm()
    with client.websocket_connect('/api/v1/control/ws') as ws:
        ws.send_json({'session':'bad'})
        try:ws.receive_json()
        except Exception:pass
    assert c.session==s

def test_mock_full_http_poll_and_overflow(client):
    import asyncio
    gw=client.app.state.gateway;e=client.app.state.engine;c=client.app.state.control
    async def check():
        gw.virtual.tick();await gw.poll(e,c)
        assert e.snapshot()['devices']['N01']['health']=='OK'
        for _ in range(30):gw.virtual.tick(force=True)
        await gw.poll(e,c)
        assert e.db.get('data_loss')
    asyncio.run(check())

def test_hardware_requires_explicit_enable_keys(monkeypatch,tmp_path):
    for k in ('HAUHIS_ENABLE_HARDWARE','HAUHIS_GATEWAY_TOKEN','HAUHIS_OPERATOR_KEY','HAUHIS_CAMERA_KEY'):monkeypatch.delenv(k,raising=False)
    with pytest.raises(ValueError):Settings(mode='hardware',data_dir=tmp_path)

def test_api_docs_available(client):
    assert client.get('/docs').status_code==200
    assert client.get('/openapi.json').status_code==200

def test_hardware_api_gate_without_hardware_network(monkeypatch,tmp_path,clock):
    # Build hardware configuration but replace every transport with a memory fake.
    from conftest import Transport
    monkeypatch.setenv('HAUHIS_ENABLE_HARDWARE','YES')
    monkeypatch.setenv('HAUHIS_GATEWAY_TOKEN','gateway-test')
    monkeypatch.setenv('HAUHIS_OPERATOR_KEY','operator-test')
    monkeypatch.setenv('HAUHIS_CAMERA_KEY','camera-test')
    app=create_app(Settings(mode='hardware',data_dir=tmp_path),background=False,clock=clock,mono=clock)
    app.state.control.transport=Transport()
    with TestClient(app) as c:
        assert c.post('/api/v1/control/reset',json={}).status_code==401
        assert c.post('/api/v1/control/reset',json={},headers={'X-Operator-Key':'operator-test'}).status_code==200
        assert c.post('/api/v1/control/arm',json={}).status_code==401
        assert c.post('/api/v1/simulator/scenario',json={'scenario':'hazard'}).status_code==404
        assert c.post('/api/v1/control/stop',json={'emergency':True}).status_code==200

def test_completed_inspection_requests_camera_and_attaches_fixture(client,clock):
    import asyncio
    inc,m=make_incident(client)
    db=client.app.state.db;c=client.app.state.control;gw=client.app.state.gateway
    ready(db,clock)
    async def complete():
        # Everything is ASGI/in-memory; there is no physical transport.
        await c.reset();gw.virtual.estop=False;s=c.arm()
        await c.message(s,{'action':'START_MISSION','mission_id':m['id'],'confirm_bounded_demo':True})
        initial=gw.virtual.received[-1]
        with db.transaction():client.app.state.engine._ack({'v':1,'type':'ack','device_id':'R01','command_id':initial['command_id'],'status':'COMPLETED'},clock())
        await gw.capture_pending(client.app.state.engine,c)
    asyncio.run(complete())
    p=gw.virtual.pending_images.pop()
    assert p['target']=='R01-CAM' and p['params']['event_id']==inc['id']
    from backend.sim_image import demo_png
    r=client.post('/api/v1/camera/upload',data={'event_id':inc['id'],'mission_id':m['id'],
        'device_id':'R01-CAM','image_id':p['params']['image_id']},files={'file':('sim.png',demo_png(),'image/png')})
    assert r.status_code==200

def test_new_inspection_after_abort_never_auto_authorizes(client):
    inc,m=make_incident(client)
    url='/api/v1/incidents/'+inc['id']+'/missions'
    assert client.post(url,json={}).status_code==409
    with client.app.state.db.transaction():client.app.state.db.db.execute("UPDATE missions SET status='ABORTED' WHERE id=?",(m['id'],))
    r=client.post(url,json={})
    assert r.status_code==200 and r.json()['status']=='AWAITING_AUTHORIZATION'
    assert client.app.state.gateway.virtual.received==[]

def test_background_inspection_to_automatic_camera_upload(tmp_path):
    """Real task scheduling and websocket frames; all HTTP stays inside ASGI."""
    import time
    app=create_app(Settings(mode='simulator',data_dir=tmp_path),background=True)
    app.state.gateway.virtual.scenario='severe'
    with TestClient(app) as c:
        deadline=time.monotonic()+3
        while time.monotonic()<deadline:
            state=c.get('/api/v1/state').json()
            if state['missions'] and state['devices']['R01']['age_s'] is not None:break
            time.sleep(.05)
        mid=state['missions'][0]['id'];eid=state['missions'][0]['event_id']
        assert c.post('/api/v1/control/reset',json={}).status_code==200
        session=c.post('/api/v1/control/arm',json={}).json()['session']
        with c.websocket_connect('/api/v1/control/ws') as ws:
            ws.send_json({'session':session});assert ws.receive_json()['status']=='AUTHORIZED'
            ws.send_json({'action':'START_MISSION','mission_id':mid,'confirm_bounded_demo':True})
            assert ws.receive_json()['status']=='ACCEPTED'
            for _ in range(20):
                time.sleep(.15)
                ws.send_json({'action':'OPERATOR_HEARTBEAT'})
                assert ws.receive_json()['status']=='ACCEPTED'
            r=c.get('/api/v1/incidents/'+eid).json()
            assert r['missions'][0]['status']=='COMPLETED'
            assert len(r['evidence'])==1
            assert json.loads(r['evidence'][0]['metadata'])['simulated'] is True
        assert not app.state.control.session

def test_history_exposes_validated_graph_gaps(client):
    p=packet(displacement_pct=80);p['valid']['displacement']=False
    client.app.state.engine.ingest(batch(p))
    r=client.get('/api/v1/history/N01').json()
    assert r[0]['sensors']['displacement_pct'] is None

def test_replay_is_bounded_and_read_only(client):
    inc, mission = make_incident(client)
    url = '/api/v1/incidents/'+inc['id']+'/replay'
    db = client.app.state.db
    before = db.db.total_changes
    rows = client.get(url).json()
    assert rows and all(inc['created']-30 <= r['time'] <= inc['created']+60 for r in rows)
    assert all(r['device'] in ('N01','N02') and 'sensors' in r for r in rows)
    assert client.get('/api/v1/incidents/missing/replay').status_code == 404
    assert db.db.total_changes == before
