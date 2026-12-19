import os
import tempfile
_import_data=tempfile.TemporaryDirectory(prefix='hauhis-test-import-')
os.environ['HAUHIS_DATA_DIR']=_import_data.name
os.environ['HAUHIS_MODE']='simulator'
from pathlib import Path
import sys
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
import pytest
from backend.db import Store
from backend.engine import Engine
from backend.control import Controller

class Clock:
    def __init__(self): self.t=1000.
    def __call__(self): return self.t
    def advance(self,s): self.t+=s

class Transport:
    def __init__(self): self.sent=[]
    async def send(self,p): self.sent.append(p);return {'status':'ACCEPTED'}

@pytest.fixture
def clock(): return Clock()
@pytest.fixture
def db(tmp_path):
    s=Store(tmp_path/'test.sqlite3');yield s;s.db.close()
@pytest.fixture
def engine(db,clock): return Engine(db,clock)
@pytest.fixture
def transport(): return Transport()
@pytest.fixture
def control(db,transport,clock): return Controller(db,transport,clock,clock)

def packet(device='N01',seq=1,**sensors):
    p={'v':1,'type':'node_telemetry','device_id':device,'boot_id':'nodeboot','zone_id':'ZONE_A','seq':seq,'uptime_ms':seq*1000,
       'sensors':{'gas_raw':1200,'gas_deviation_pct':0,'temperature_c':25,'humidity_pct':50,'roll_deg':0,'pitch_deg':0,'vibration_rms_g':.01,'displacement_pct':18},
       'valid':{'gas':True,'dht':True,'imu':True,'displacement':True},'flags':[],'local_state':'NORMAL'}
    p['sensors'].update(sensors);return p

def rover(seq=1,bumper=False,**sensors):
    p=packet('R01',seq);p['type']='rover_telemetry';p['mode']='IDLE'
    p['sensors']={'distance_cm':100,'bumper':bumper,'co_raw':None,'pir':False,'temperature_c':25,'humidity_pct':50,**sensors}
    p['valid']={'ultrasonic':True,'co':False,'pir':True,'dht':True};return p

def batch(*packets,boot='gwboot',start=1,loss=False):
    ev=[{'cursor':start+i,'received_uptime_ms':p.get('uptime_ms',0),'payload':p} for i,p in enumerate(packets)]
    return {'v':1,'gateway_id':'G01','gateway_boot_id':boot,'next_cursor':ev[-1]['cursor'] if ev else start-1,'data_loss':loss,'events':ev}

def ready(db,clock):
    from backend.agents.validation import ValidationHealth
    p=rover();o=ValidationHealth().validate(p);o['received']=clock()
    with db.transaction(): db.set('observations',{'R01':o})

@pytest.fixture(autouse=True)
def deny_network_transports(monkeypatch):
    import httpx
    async def blocked(*args,**kwargs):
        raise AssertionError('Network transport forbidden in HAUHIS tests')
    def sync_blocked(*args,**kwargs):
        raise AssertionError('Network transport forbidden in HAUHIS tests')
    monkeypatch.setattr(httpx.AsyncHTTPTransport,'handle_async_request',blocked)
    monkeypatch.setattr(httpx.HTTPTransport,'handle_request',sync_blocked)
