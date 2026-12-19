import copy
import pytest
from backend.agents.validation import ValidationHealth
from backend.config import DEFAULT_RULES
from conftest import packet,rover,batch


def hazard(engine,clock):
    for i in range(1,4):
        engine.ingest(batch(packet(seq=i,displacement_pct=40,roll_deg=7),packet('N02',i,displacement_pct=40),start=2*i-1))
        if i<3: clock.advance(1)

def test_normal(engine):
    engine.ingest(batch(packet(),packet('N02')))
    a=engine.snapshot()['assessments']['ZONE_A']
    assert a['hazard_state']=='NORMAL' and a['data_health']=='OK'

def test_persistence_fusion_separate_indices(engine,clock):
    hazard(engine,clock)
    s=engine.snapshot();a=s['assessments']['ZONE_A']
    assert a['hazard_state']=='WARNING' and a['risk_score']!=a['confidence_score']
    assert len(s['incidents'])==len(s['missions'])==1
    assert s['missions'][0]['status']=='AWAITING_AUTHORIZATION'
    assert any('Neighbouring' in r for r in a['reasons'])

def test_transient_observe(engine,clock):
    engine.ingest(batch(packet(displacement_pct=40),packet('N02')))
    clock.advance(1);engine.ingest(batch(packet(seq=2),packet('N02',2),start=3))
    assert not engine.snapshot()['incidents']

def test_severe_single_immediate(engine):
    engine.ingest(batch(packet(displacement_pct=70)))
    a=engine.snapshot()['assessments']['ZONE_A']
    assert a['hazard_state']=='CRITICAL' and a['confidence_score']<=25

def test_stale_hazard_preserved(engine,clock):
    hazard(engine,clock);clock.advance(11)
    a=engine.snapshot()['assessments']['ZONE_A']
    assert a['hazard_state']=='WARNING' and a['data_health']=='STALE' and a['confidence_score']<=25

def test_invalid_not_zero(engine):
    p=packet();p['valid']['displacement']=False
    engine.ingest(batch(p,packet('N02')))
    s=engine.snapshot()
    assert s['devices']['N01']['sensors']['displacement_pct'] is None
    assert s['assessments']['ZONE_A']['data_health']=='FAULT'

def test_sensor_range_nan_and_strict_bool():
    v=ValidationHealth();p=packet(temperature_c=float('nan'),humidity_pct=101,roll_deg=True)
    o=v.validate(p)
    assert all(o['sensors'][s] is None for s in ('temperature_c','humidity_pct','roll_deg'))
    p['valid']['gas']=1
    with pytest.raises(ValueError):v.validate(p)

@pytest.mark.parametrize('bumper,flag,expected',[(False,None,False),(True,None,True),(None,None,None),(False,False,None),(False,True,False)])
def test_nullable_bumper_legacy(bumper,flag,expected):
    p=rover(bumper=bumper)
    if flag is not None:p['valid']['bumper']=flag
    assert ValidationHealth().validate(p)['sensors']['bumper'] is expected

def test_transactional_cursor_dedup_restart(engine,db):
    b=batch(packet());engine.ingest(b);engine.ingest(b)
    assert len(db.rows('SELECT * FROM telemetry'))==1
    engine.ingest(batch(packet(seq=2),boot='gw2'))
    assert len(db.rows('SELECT * FROM events'))==2 and db.get('gateway')['boot']=='gw2'
    assert db.get('data_loss') is True
    with pytest.raises(ValueError): engine.ingest(batch(packet(seq=3)))

def test_rollback_malformed_envelope(engine,db):
    b=batch(packet(),packet('N02'));b['events'][1]['payload']=None
    with pytest.raises(ValueError): engine.ingest(b)
    assert not db.rows('SELECT * FROM telemetry') and db.get('gateway') is None

def test_cursor_gap_reports_loss_and_rejected_packet_advances(engine,db):
    p=packet();p['device_id']='intruder'
    engine.ingest(batch(p,start=5))
    assert db.get('gateway')['cursor']==5 and db.get('data_loss')
    assert not db.rows('SELECT * FROM telemetry')
    assert db.rows("SELECT * FROM audit WHERE kind='REJECTED_PACKET'")

def test_out_of_order_device_no_freshening(engine,clock,db):
    engine.ingest(batch(packet(seq=5)));clock.advance(6)
    engine.ingest(batch(packet(seq=4),start=2))
    assert engine.snapshot()['devices']['N01']['health']=='STALE'
    assert len(db.rows('SELECT * FROM telemetry'))==1

def test_device_boot_replay_rejected(engine,db):
    p=packet();engine.ingest(batch(p));q=packet();q['boot_id']='new'
    engine.ingest(batch(q,start=2));engine.ingest(batch(packet(seq=2),start=3))
    assert db.get('observations')['N01']['packet']['boot_id']=='new'

def test_recovery_does_not_auto_clear(engine,clock):
    hazard(engine,clock);clock.advance(1)
    engine.ingest(batch(packet(seq=4),packet('N02',4),start=7))
    a=engine.snapshot()['assessments']['ZONE_A']
    assert a['hazard_state']=='WARNING' and a['current_state']=='NORMAL'

def test_restart_preserves_anomaly_memory_and_incident(engine,db,clock):
    from backend.engine import Engine
    hazard(engine,clock);restarted=Engine(db,clock)
    assert restarted.snapshot()['incidents'][0]['status']=='OPEN'
    assert db.get('anomaly_memory')

def test_no_persistence_from_repeated_snapshot(engine,clock):
    engine.ingest(batch(packet(displacement_pct=40)))
    for _ in range(10):engine.snapshot()
    assert engine.db.get('anomaly_memory')['N01:displacement_pct']['count']==1

def test_no_spatial_support_outside_distance(engine,clock,db):
    r=copy.deepcopy(DEFAULT_RULES);r['nodes']['N02']['x']=100
    with db.transaction():db.set('rules',r)
    hazard(engine,clock)
    assert not any('Neighbouring' in x for x in engine.snapshot()['assessments']['ZONE_A']['reasons'])

def test_gap_breaks_persistence(engine,clock):
    engine.ingest(batch(packet(displacement_pct=40)));clock.advance(4)
    engine.ingest(batch(packet(seq=2,displacement_pct=40),start=2))
    assert not engine.snapshot()['incidents']

def test_buffered_old_samples_are_stale(engine):
    b=batch(packet(displacement_pct=70),packet('N02'))
    b['_gateway_uptime_ms']=20000
    engine.ingest(b)
    s=engine.snapshot()
    assert s['devices']['N01']['health']=='OFFLINE'
    assert s['assessments']['ZONE_A']['hazard_state']=='NORMAL'

def test_empty_cursor_jump_is_reported(engine,db):
    engine.ingest(batch(start=9))
    assert db.get('data_loss')

def test_invalid_gateway_receipt_time_is_quarantined_before_telemetry_insert(engine,db):
    b=batch(packet());b['_gateway_uptime_ms']=1
    engine.ingest(b)
    assert not db.rows('SELECT * FROM telemetry')
    assert db.get('gateway')['cursor']==1
    assert db.rows("SELECT * FROM audit WHERE kind='REJECTED_PACKET'")
