import asyncio
from backend.mock_gateway import VirtualGateway
from backend.control import Controller
from conftest import packet

def command(action='MOVE',id='CMD-test',mission_id=None):
    return {'v':1,'type':'command','source':'C01','target':'R01','command_id':id,'action':action,
            'ttl_ms':300,'mission_id':mission_id,'params':{'direction':'FORWARD','speed_pct':20}}

def test_virtual_expiry_no_duplicate_refresh(clock):
    g=VirtualGateway(clock);g.estop=False;p=command();g.accept(p);expiry=g.moving_until
    clock.advance(.2);g.accept(p)
    assert g.moving_until==expiry
    clock.advance(.11);assert clock()>g.moving_until

def test_virtual_mission_operator_loss(clock):
    g=VirtualGateway(clock);g.estop=False
    g.accept(command('START_MISSION',mission_id='MSN-test'))
    clock.advance(1.01);g.tick()
    assert g.mission is None and not g.moving_until
    assert any(e['payload'].get('status')=='ABORTED' for e in g.events)

def test_virtual_stop_cancels_mission_and_latches(clock):
    g=VirtualGateway(clock);g.estop=False;g.accept(command('START_MISSION',mission_id='MSN-test'))
    g.accept(command('EMERGENCY_STOP',id='CMD-stop'))
    assert g.estop and not g.mission

def test_command_ack_updates_mission(engine,db,clock):
    import json
    mid='MSN-test';cid='CMD-test'
    with db.transaction():
        db.db.execute('INSERT INTO missions VALUES (?,?,?,?)',(mid,'INC-test','RUNNING','{}'))
        db.db.execute('INSERT INTO commands VALUES (?,?,?,?)',(cid,clock(),json.dumps(command('START_MISSION',cid,mid)),'SENT'))
        engine._ack({'v':1,'type':'ack','device_id':'R01','command_id':cid,'status':'COMPLETED'},clock())
    assert db.rows('SELECT status FROM missions')[0]['status']=='COMPLETED'

def test_database_reopen_preserves_cursor(tmp_path,clock):
    from backend.db import Store
    from backend.engine import Engine
    from conftest import batch
    path=tmp_path/'persist.sqlite3';d=Store(path);e=Engine(d,clock);e.ingest(batch(packet()));d.db.close()
    d=Store(path);e=Engine(d,clock);e.ingest(batch(packet()))
    assert d.get('gateway')['cursor']==1 and len(d.rows('SELECT * FROM telemetry'))==1
    d.db.close()

def test_heartbeat_in_flight_at_completion_is_noop(clock):
    g=VirtualGateway(clock);g.estop=False
    g.accept(command('START_MISSION',mission_id='MSN-test'))
    for i in range(1,9):
        clock.advance(.2)
        g.tick()
        g.accept(command('MISSION_HEARTBEAT',id='CMD-hb'+str(i),mission_id='MSN-test'))
    assert g.mission is None and 'MSN-test' in g.completed_missions
    assert g.moving_until==0
