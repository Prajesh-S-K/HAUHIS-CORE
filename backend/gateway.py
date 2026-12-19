import asyncio
import httpx
from .mock_gateway import VirtualGateway

class Gateway:
    def __init__(self, settings):
        self.virtual=VirtualGateway() if settings.mode=='simulator' else None
        self.client=httpx.AsyncClient(base_url='http://isolated-simulator' if self.virtual else settings.gateway_url,
            transport=httpx.ASGITransport(app=self.virtual.app) if self.virtual else None,
            headers={'Authorization':'Bearer '+settings.gateway_token} if not self.virtual else {},
            timeout=.2, follow_redirects=False, trust_env=False)
    async def send(self,p):
        # No retry: movement lifetime must never be restarted after an uncertain send.
        r=await self.client.post('/api/v1/commands',json=p);r.raise_for_status();return r.json()
    async def poll(self,engine,controller):
        stored=engine.db.get('gateway',{})
        after=stored.get('cursor',0)
        r=await self.client.get('/api/v1/events',params={'after':after});r.raise_for_status()
        batch=r.json()
        if stored.get('boot')!=batch.get('gateway_boot_id') and after:
            r=await self.client.get('/api/v1/events',params={'after':0});r.raise_for_status()
            batch=r.json()
        # Sample uptime after events, avoiding a race with newly received packets.
        status=await self.client.get('/api/v1/status');status.raise_for_status()
        remote=status.json()['gateway_boot_id']
        batch['_gateway_uptime_ms']=status.json().get('uptime_ms')
        if batch.get('gateway_boot_id')!=remote: return
        changed=bool(stored and stored.get('boot')!=remote)
        engine.ingest(batch)
        if changed: await controller.stop('GATEWAY_RESTART',emergency=True)
    async def capture_pending(self,engine,controller):
        pending=engine.db.get('camera_requests',[])
        if not pending: return
        req=pending[0]
        row=engine.db.db.execute('SELECT event_id FROM missions WHERE id=?',(req['mission_id'],)).fetchone()
        p=controller.packet('CAPTURE_IMAGE',req['mission_id'],{'event_id':row[0],'image_id':req['image_id'],
            'upload_url':'http://192.168.4.100:8000/api/v1/camera/upload','device_id':'R01-CAM'})
        p['target']='R01-CAM';p['command_id']=req['command_id'];p['ttl_ms']=300
        existing=engine.db.db.execute('SELECT status FROM commands WHERE id=?',(p['command_id'],)).fetchone()
        if not existing: await controller._send(p)
        with engine.db.transaction():
            engine.db.set('camera_requests',pending[1:])
            engine.db.audit(engine.clock(),'CAMERA_REQUESTED',req | {'event_id':row[0]})

    async def run(self,engine,controller):
        loop=asyncio.get_running_loop(); next_poll=0; next_virtual=0
        while True:
            now=loop.time()
            if self.virtual and now>=next_virtual:
                self.virtual.tick();next_virtual=now+.2
            await controller.watchdog()
            if now>=next_poll:
                next_poll=now+.5
                try:
                    await self.poll(engine,controller)
                    await self.capture_pending(engine,controller)
                except Exception as exc:
                    with engine.db.transaction(): engine.db.audit(engine.clock(),'GATEWAY_ERROR',{'error':str(exc)})
                    if controller.session: await controller.stop('GATEWAY_DISCONNECTED',emergency=True)
            await asyncio.sleep(.025)
