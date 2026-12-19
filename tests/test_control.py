import asyncio
import json
import pytest
from backend.control import ControlError,Controller
from conftest import ready

def run(c):return asyncio.run(c)
def arm(control):control.estop=False;return control.arm()

def test_start_locked_no_motion(control,transport):
    with pytest.raises(ControlError):control.arm()
    assert transport.sent==[]

def test_authorization_required(control):
    with pytest.raises(ControlError):run(control.message('bad',{'action':'MOVE'}))

def test_manual_deadman_no_auto_refresh(control,transport,db,clock):
    ready(db,clock);session=arm(control)
    run(control.message(session,{'action':'MOVE','direction':'FORWARD','speed_pct':20,'ttl_ms':300}))
    assert transport.sent[-1]['action']=='MOVE'
    clock.advance(.301);run(control.watchdog())
    assert transport.sent[-1]['action']=='STOP' and not control.session
    assert len([p for p in transport.sent if p['action']=='MOVE'])==1
    with pytest.raises(ControlError):run(control.message(session,{'action':'MOVE'}))

@pytest.mark.parametrize('ttl',[301,0,-1,True])
def test_invalid_ttl(control,db,clock,ttl):
    ready(db,clock);session=arm(control)
    with pytest.raises(ControlError):run(control.message(session,{'action':'MOVE','direction':'FORWARD','ttl_ms':ttl}))

def test_unknown_bumper_blocks(control,db,clock):
    ready(db,clock)
    with db.transaction():
        o=db.get('observations');o['R01']['sensors']['bumper']=None;db.set('observations',o)
    session=arm(control)
    with pytest.raises(ControlError):run(control.message(session,{'action':'MOVE','direction':'FORWARD'}))

def test_timeout_heartbeat_not_generated(control,transport,clock):
    session=arm(control);clock.advance(1.001);run(control.watchdog())
    assert not control.session and transport.sent[-1]['action']=='STOP'
    assert not any(p['action']=='MISSION_HEARTBEAT' for p in transport.sent)

def test_emergency_latches_and_reconnect_does_not_arm(control,transport):
    arm(control);run(control.stop('test',emergency=True))
    assert control.estop and transport.sent[-1]['action']=='EMERGENCY_STOP'
    with pytest.raises(ControlError):control.arm()
    run(control.reset());assert not control.session

def test_mission_requires_explicit_bounded_authorization(control,db,clock,transport):
    ready(db,clock)
    m={'mission_id':'MSN-test','event_id':'INC-test','zone_id':'ZONE_A','route_id':'ROUTE_A','tasks':['CAPTURE_IMAGE']}
    with db.transaction():db.db.execute('INSERT INTO missions VALUES (?,?,?,?)',('MSN-test','INC-test','AWAITING_AUTHORIZATION',json.dumps(m)))
    session=arm(control)
    with pytest.raises(ControlError):run(control.message(session,{'action':'START_MISSION','mission_id':'MSN-test'}))
    run(control.message(session,{'action':'START_MISSION','mission_id':'MSN-test','confirm_bounded_demo':True}))
    assert transport.sent[-1]['action']=='START_MISSION'
    assert not any(p['action']=='MISSION_HEARTBEAT' for p in transport.sent)
    run(control.message(session,{'action':'OPERATOR_HEARTBEAT'}))
    assert transport.sent[-1]['action']=='MISSION_HEARTBEAT'
    clock.advance(1.001);run(control.watchdog())
    assert control.active_mission is None
    assert db.rows('SELECT status FROM missions')[0]['status']=='ABORTED'

def test_obstacle_watchdog_latches(control,transport,db,clock):
    ready(db,clock);s=arm(control)
    run(control.message(s,{'action':'MOVE','direction':'FORWARD'}))
    with db.transaction():
        o=db.get('observations');o['R01']['sensors']['distance_cm']=25;db.set('observations',o)
    run(control.watchdog());assert control.estop and transport.sent[-1]['action']=='EMERGENCY_STOP'

def test_stop_priority_over_queued_motion(db,clock):
    class Slow:
        def __init__(self):self.sent=[];self.enter=asyncio.Event();self.release=asyncio.Event()
        async def send(self,p):
            self.sent.append(p)
            if p['action']=='MOVE':self.enter.set();await self.release.wait()
    async def scenario():
        t=Slow();c=Controller(db,t,clock,clock);ready(db,clock);s=arm(c)
        moving=asyncio.create_task(c.message(s,{'action':'MOVE','direction':'FORWARD'}))
        await t.enter.wait()
        stopping=asyncio.create_task(c.stop('test',emergency=True));await asyncio.sleep(0)
        with pytest.raises(ControlError):await c.message(s,{'action':'MOVE','direction':'FORWARD'})
        t.release.set();await moving;await stopping
        assert [p['action'] for p in t.sent]==['MOVE','EMERGENCY_STOP'] and c.estop
    run(scenario())

def test_rover_freshness_accounts_for_poll_and_sensor_cadence(control,db,clock):
    ready(db,clock);s=arm(control);clock.advance(.7)
    run(control.message(s,{'action':'MOVE','direction':'FORWARD'}))
    clock.advance(.31);run(control.watchdog())
    assert control.estop and not control.session
