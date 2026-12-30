import os
from . import manual_rover
import asyncio
import hashlib
import json
import math
import secrets
import time
from contextlib import asynccontextmanager
from uuid import uuid4
from fastapi import FastAPI, HTTPException, Request, WebSocket, WebSocketDisconnect, UploadFile, File, Form
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from .config import Settings, ROOT, DEFAULT_RULES, ROUTES
from .db import Store
from .engine import Engine
from .gateway import Gateway
from .control import Controller, ControlError
from .live_telemetry import LiveTelemetry
from .rover_demo import RoverDemoController


def create_app(settings=None, background=True, clock=time.time, mono=time.monotonic, telemetry_transport=None, rover_transport=None):
    settings=settings or Settings()
    settings.data_dir.mkdir(parents=True,exist_ok=True)
    db=Store(settings.data_dir/'core.sqlite3')
    is_telemetry=settings.mode=='telemetry'
    is_demo=settings.mode=='demo'
    is_s3=is_telemetry or is_demo
    if is_s3:
        images=None;engine=None;gateway=None;control=None
        live=LiveTelemetry(db,gateway_url=settings.gateway_url,clock=clock,transport=telemetry_transport)
        demo=RoverDemoController(db,live,clock=clock,rover_url=getattr(settings,'rover_url',''),transport=rover_transport) if is_demo else None
    else:
        images=settings.data_dir/'images';images.mkdir(exist_ok=True)
        engine=Engine(db,clock);gateway=Gateway(settings)
        control=Controller(db,gateway,clock,mono)
        live=None;demo=None
    @asynccontextmanager
    async def lifespan(app):
        if is_s3:
            async def demo_loop():
                while True:
                    await demo.tick()
                    await asyncio.sleep(1.0)
            live_task=asyncio.create_task(live.run()) if background else None
            demo_task=asyncio.create_task(demo_loop()) if (background and demo) else None
            yield
            if demo_task:
                demo_task.cancel()
                try: await demo_task
                except asyncio.CancelledError: pass
            if live_task:
                live_task.cancel()
                try: await live_task
                except asyncio.CancelledError: pass
            if demo:
                await demo.stop(emergency=False, reason='SERVER_SHUTDOWN')
                await demo.close()
            await live.close()
            db.db.close()
            return
        task=asyncio.create_task(gateway.run(engine,control)) if background else None
        camera=asyncio.create_task(virtual_camera()) if background and gateway.virtual else None
        yield
        if camera:
            camera.cancel()
            try: await camera
            except asyncio.CancelledError: pass
        if task:
            task.cancel()
            try: await task
            except asyncio.CancelledError: pass
        if control.session: await control.stop('SERVER_SHUTDOWN')
        await gateway.client.aclose()
        db.db.close()
    app=FastAPI(title='HAUHIS-CORE',version='1.0.0',lifespan=lifespan)
    manual_rover.install(app, os.getenv("HAUHIS_MANUAL_ROVER_URL") if settings.mode == "simulator" else None)
    app.state.db=db;app.state.engine=engine;app.state.gateway=gateway;app.state.control=control;app.state.live=live;app.state.demo=demo

    @app.middleware('http')
    async def protection(request:Request,call_next):
        origin=request.headers.get('origin')
        # Same-origin API only. No permissive CORS and no proxy environment use.
        if origin and origin.rstrip('/') != str(request.base_url).rstrip('/'):
            return JSONResponse({'detail':'Cross-origin request denied'},status_code=403)
        if is_telemetry and request.method not in ('GET','HEAD','OPTIONS'):
            return JSONResponse({'detail':'Read-only S3 telemetry mode: mutations and commands are disabled'},status_code=403)
        length=request.headers.get('content-length')
        if length and (not length.isdigit() or int(length)>2_200_000):
            return JSONResponse({'detail':'Request too large'},status_code=413)
        response=await call_next(request)
        response.headers['X-Content-Type-Options']='nosniff'
        response.headers['Cache-Control']='no-store'
        return response

    def operator(request):
        if settings.mode=='hardware' and not secrets.compare_digest(request.headers.get('x-operator-key',''),settings.operator_key):
            raise HTTPException(401,'Operator key required')
    @app.exception_handler(ControlError)
    async def control_error(request,exc): return JSONResponse({'detail':str(exc)},status_code=409)

    async def virtual_camera():
        import httpx
        from .sim_image import demo_png
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app),base_url='http://virtual-camera',trust_env=False) as client:
            while True:
                if gateway.virtual.pending_images:
                    p=gateway.virtual.pending_images.pop(0)
                    fields={'event_id':p['params']['event_id'],'mission_id':p['mission_id'],
                            'device_id':'R01-CAM','image_id':p['params']['image_id']}
                    result=await client.post('/api/v1/camera/upload',data=fields,files={'file':('simulated.png',demo_png(),'image/png')})
                    if result.is_error:
                        with db.transaction(): db.audit(clock(),'SIMULATED_IMAGE_FAILED',{'mission_id':p['mission_id'],'error':result.text})
                await asyncio.sleep(.2)

    @app.get('/api/v1/state')
    async def state():
        if is_demo: return demo.enrich_snapshot(live.snapshot())
        if is_telemetry: return live.snapshot()
        return engine.snapshot() | {'mode':settings.mode,'control':control.status(),'routes':ROUTES,
            'gateway_connected':clock()-db.get('gateway',{}).get('received',0)<=2}
    @app.get('/api/v1/history/{device}')
    async def history(device:str):
        if is_s3: return live.history(device)
        rows=db.rows('SELECT received,payload FROM telemetry WHERE device=? ORDER BY received DESC,seq DESC LIMIT 120',(device,))[::-1]
        return [r | {'sensors':engine.validation.validate(json.loads(r['payload']))['sensors']} for r in rows]
    @app.get('/api/v1/incidents/{event_id}/replay')
    async def replay(event_id:str):
        if is_s3: raise HTTPException(404,'Incidents unavailable in S3 telemetry/demo mode')
        incident=db.db.execute('SELECT created FROM incidents WHERE id=?',(event_id,)).fetchone()
        if not incident:
            raise HTTPException(404,'Unknown incident')
        start=incident[0]
        samples=[]
        for device in ('N01','N02'):
            rows=db.rows('SELECT received,payload FROM telemetry WHERE device=? AND received BETWEEN ? AND ? ORDER BY received,seq LIMIT 180',(device,start-30,start+60))
            for row in rows:
                sensors=engine.validation.validate(json.loads(row['payload']))['sensors']
                samples.append(dict(time=row['received'],device=device,sensors=sensors))
        return sorted(samples,key=lambda sample:sample['time'])

    @app.get('/api/v1/incidents/{event_id}')
    async def report(event_id:str):
        if is_s3: raise HTTPException(404,'Incidents unavailable in S3 telemetry/demo mode')
        try:
            result=engine.evidence.report(db,event_id)
            incident=result['incident']
            origin=next((json.loads(t['detail'])['assessment'] for t in result['timeline']
                         if t['kind']=='INCIDENT_CREATED' and json.loads(t['detail']).get('event_id')==event_id),{})
            result['readings']=[]
            for device in origin.get('contributing_devices',[]):
                rows=db.rows('SELECT received,payload FROM telemetry WHERE device=? AND received<=? ORDER BY received DESC,seq DESC LIMIT 1',(device,incident['created']))
                if rows:
                    row=rows[0]
                    sensors=engine.validation.validate(json.loads(row['payload']))['sensors']
                    result['readings'].append(dict(device=device,received=row['received'],sensors=sensors))
            return result
        except ValueError as e: raise HTTPException(404,str(e))
    @app.post('/api/v1/incidents/{event_id}/missions')
    async def recommend(event_id:str,request:Request):
        operator(request)
        with db.transaction():
            incident=db.db.execute("SELECT * FROM incidents WHERE id=? AND status='OPEN'",(event_id,)).fetchone()
            if not incident: raise HTTPException(404,'No open incident')
            existing=db.db.execute("SELECT id FROM missions WHERE event_id=? AND status IN ('RUNNING','AWAITING_AUTHORIZATION')",(event_id,)).fetchone()
            if existing: raise HTTPException(409,'An inspection already awaits authorization or is running')
            mid='MSN-'+uuid4().hex[:12]
            mission={'v':1,'type':'inspection_mission','mission_id':mid,'event_id':event_id,'target':'R01',
                'zone_id':incident['zone'],'route_id':'ROUTE_A','status':'AWAITING_AUTHORIZATION',
                'tasks':['ENVIRONMENTAL_INSPECTION','CAPTURE_IMAGE']}
            db.db.execute('INSERT INTO missions VALUES (?,?,?,?)',(mid,event_id,mission['status'],json.dumps(mission)))
            db.audit(clock(),'INSPECTION_RECOMMENDED',mission)
        return mission

    @app.post('/api/v1/incidents/{event_id}/close')
    async def close(event_id:str,request:Request,p:dict):
        operator(request)
        if p.get('confirmed') is not True: raise HTTPException(422,'Explicit resolution confirmation required')
        with db.transaction():
            engine.assess()
            row=db.db.execute('SELECT * FROM incidents WHERE id=?',(event_id,)).fetchone()
            if not row or row['status']!='OPEN': raise HTTPException(404,'No open incident')
            a=db.get('assessments',{})[row['zone']]
            if a['data_health']!='OK' or a['current_state']!='NORMAL' or db.get('anomalies',[]):
                raise HTTPException(409,'Resolution needs fresh, valid normal observations without pending anomalies')
            if control.active_mission: raise HTTPException(409,'Stop mission before resolution')
            db.db.execute("UPDATE incidents SET status='CLOSED' WHERE id=?",(event_id,))
            db.db.execute("UPDATE missions SET status='CANCELLED' WHERE event_id=? AND status='AWAITING_AUTHORIZATION'",(event_id,))
            assessments=db.get('assessments',{});assessments.pop(row['zone'],None);db.set('assessments',assessments)
            db.audit(clock(),'INCIDENT_CLOSED',{'event_id':event_id,'operator_confirmed':True})
            engine.assess()
        return {'status':'CLOSED'}

    @app.put('/api/v1/config')
    async def configure(request:Request,p:dict):
        operator(request)
        rules=db.get('rules',DEFAULT_RULES)
        # Narrow validated edits keep device identity and course geometry reviewable.
        if set(p)-{'baseline','delta','persistence_s','min_samples','severe_multiplier','correlation_s','nearby_m'}:
            raise HTTPException(422,'Unknown or immutable setting')
        new=json.loads(json.dumps(rules))
        for k,v in p.items():
            if k in ('baseline','delta'):
                if not isinstance(v,dict) or set(v)!=set(DEFAULT_RULES[k]): raise HTTPException(422,'Supply every baseline/threshold key')
                for key,x in v.items():
                    if type(x) not in (int,float) or not math.isfinite(x) or abs(x)>10000 or (k=='delta' and x<=0): raise HTTPException(422,'Invalid threshold')
            elif type(v) not in (int,float) or not math.isfinite(v) or not 1<=v<=60 or (k=='min_samples' and type(v) is not int):
                raise HTTPException(422,'Invalid persistence/correlation setting')
            new[k]=v
        with db.transaction():
            db.set('rules',new);db.set('anomaly_memory',{})
            db.audit(clock(),'RULES_UPDATED',new)
        return new

    @app.post('/api/v1/control/reset')
    async def reset(request:Request):
        operator(request)
        await control.reset()
        # Reset is an explicit action, never an automatic reconnect action.
        try: await control._send(control.packet('RESET_EMERGENCY_STOP'))
        except Exception:
            await control.stop('RESET_DELIVERY_FAILED',emergency=True)
            raise HTTPException(503,'Reset not acknowledged by gateway; locked')
        return control.status()
    @app.post('/api/v1/control/arm')
    async def arm(request:Request):
        operator(request);return {'session':control.arm()}
    @app.post('/api/v1/control/stop')
    async def stop(request:Request,p:dict):
        # Stop is always allowed; authorization is required to reset/arm, never to halt.
        if is_demo:
            return await demo.stop(emergency=p.get('emergency') is True, reason='OPERATOR_STOP')
        await control.stop('OPERATOR_STOP',emergency=p.get('emergency') is True)
        return control.status()

    # --- Task 04: Real node-failure wireless rover demo endpoints (HAUHIS_MODE=demo) ---
    def require_demo():
        if not is_demo:
            raise HTTPException(404,'Demo wireless dispatch disabled (start with HAUHIS_MODE=demo)')

    @app.post('/api/v1/demo/rover/heartbeat')
    async def demo_rover_heartbeat(p:dict):
        require_demo()
        try: return demo.record_heartbeat(p)
        except ValueError as exc: raise HTTPException(422,str(exc))

    @app.get('/api/v1/demo/rover/status')
    async def demo_rover_status():
        require_demo()
        return demo.status()

    @app.post('/api/v1/demo/arm')
    async def demo_arm(p:dict=None):
        require_demo()
        p=p or {}
        try:
            return demo.arm(target_route_map=p.get('routes'), rover_url=p.get('rover_url'))
        except (RuntimeError,ValueError) as exc:
            raise HTTPException(409,str(exc))

    @app.post('/api/v1/demo/disarm')
    async def demo_disarm():
        require_demo()
        return demo.disarm()

    @app.post('/api/v1/demo/route')
    async def demo_set_route(p:dict):
        require_demo()
        try:
            cleaned=demo.set_planned_route(str(p.get('target_id','N01')), str(p.get('route','')))
            return {'target_id':p.get('target_id','N01'),'route':cleaned}
        except ValueError as exc:
            raise HTTPException(422,str(exc))

    @app.post('/api/v1/demo/dispatch')
    async def demo_manual_dispatch(p:dict):
        require_demo()
        try:
            res=await demo.dispatch_to_node(
                str(p.get('target_id','N01')),
                route_text=p.get('route'),
                trigger='MANUAL_ARMED_DISPATCH',
            )
            return res or {'status':'SKIPPED_DUPLICATE'}
        except (RuntimeError,ValueError) as exc:
            raise HTTPException(409,str(exc))

    @app.post('/api/v1/demo/stop')
    async def demo_stop(p:dict=None):
        require_demo()
        p=p or {}
        return await demo.stop(emergency=p.get('emergency',True) is not False, reason=str(p.get('reason','OPERATOR_STOP')))

    @app.post('/api/v1/demo/reset')
    async def demo_reset():
        require_demo()
        return await demo.reset()

    @app.websocket('/api/v1/control/ws')
    async def ws(socket:WebSocket):
        if is_s3:
            await socket.close(code=1008);return
        origin=socket.headers.get('origin','')
        host=socket.headers.get('host','')
        if origin and origin not in ('http://'+host,'https://'+host):
            await socket.close(code=1008);return
        await socket.accept();owned=False
        try:
            hello=await asyncio.wait_for(socket.receive_json(),timeout=1)
            session=hello.get('session','');control.check(session)
            if control.connected: raise ControlError('Operator connection already attached')
            control.connected=True;owned=True
            await socket.send_json({'status':'AUTHORIZED'})
            while True:
                msg=await asyncio.wait_for(socket.receive_json(),timeout=1)
                try:
                    await control.message(session,msg)
                    await socket.send_json({'status':'ACCEPTED','action':msg.get('action')})
                except (ControlError,ValueError) as e:
                    await socket.send_json({'error':str(e)})
                    break
        except (WebSocketDisconnect,asyncio.TimeoutError,ControlError,ValueError,RuntimeError): pass
        except Exception as exc:
            with db.transaction(): db.audit(clock(),'CONTROL_ERROR',{'error':str(exc)})
        finally:
            if owned and control.session == session: await control.stop('OPERATOR_DISCONNECTED')
            try: await socket.close()
            except RuntimeError: pass

    @app.post('/api/v1/camera/upload')
    @app.post('/api/v1/images')
    async def upload(request:Request,event_id:str=Form(...),mission_id:str=Form(...),
                     device_id:str=Form(...),image_id:str=Form(...),file:UploadFile=File(...)):
        if settings.mode=='hardware' and not secrets.compare_digest(request.headers.get('x-camera-key',''),settings.camera_key):
            raise HTTPException(401,'Camera key required')
        if device_id!='R01-CAM' or not 1<=len(image_id)<=80: raise HTTPException(422,'Invalid camera identity')
        row=db.db.execute('SELECT event_id,status FROM missions WHERE id=?',(mission_id,)).fetchone()
        if not row or row['event_id']!=event_id: raise HTTPException(409,'Incident/mission association mismatch')
        content=await file.read(2_000_001)
        if len(content)>2_000_000: raise HTTPException(413,'Image exceeds 2 MB')
        jpeg=content.startswith(b'\xff\xd8\xff') and content.endswith(b'\xff\xd9')
        png=content.startswith(b'\x89PNG\r\n\x1a\n') and b'IEND' in content[-16:]
        if not (jpeg or png): raise HTTPException(415,'JPEG or PNG signature required')
        digest=hashlib.sha256(content).hexdigest()
        existing=db.db.execute('SELECT sha256,event_id,mission_id FROM evidence WHERE id=?',(image_id,)).fetchone()
        if existing:
            if (existing['sha256'],existing['event_id'],existing['mission_id'])!=(digest,event_id,mission_id): raise HTTPException(409,'image_id collision')
            return {'image_id':image_id,'status':'DUPLICATE'}
        name=uuid4().hex+('.jpg' if jpeg else '.png');path=images/name
        path.write_bytes(content)
        try:
            with db.transaction():
                db.db.execute('INSERT INTO evidence VALUES (?,?,?,?,?,?,?)',(image_id,event_id,mission_id,clock(),name,digest,json.dumps({'device_id':device_id,'simulated':settings.mode=='simulator'})))
                db.audit(clock(),'IMAGE_ATTACHED',{'image_id':image_id,'event_id':event_id,'mission_id':mission_id,'sha256':digest})
        except Exception:
            path.unlink(missing_ok=True);raise
        return {'v':1,'image_id':image_id,'status':'ACCEPTED','sha256':digest}
    @app.get('/api/v1/evidence/{image_id}')
    async def image(image_id:str):
        if is_telemetry: raise HTTPException(404,'Evidence unavailable in read-only telemetry mode')
        row=db.db.execute('SELECT filename FROM evidence WHERE id=?',(image_id,)).fetchone()
        if not row: raise HTTPException(404,'Image unavailable')
        return FileResponse(images/row[0])
    @app.post('/api/v1/simulator/scenario')
    async def scenario(p:dict):
        if not gateway.virtual: raise HTTPException(404,'Simulator disabled')
        if p.get('scenario') not in ('normal','hazard','severe','fault','offline','obstacle','restart','overflow'):
            raise HTTPException(422,'Unknown scenario')
        s=p['scenario']
        if s=='restart':
            await control.stop('SIMULATED_GATEWAY_RESTART',emergency=True)
            gateway.virtual.boot=uuid4().hex[:8];gateway.virtual.events=[];gateway.virtual.cursor=0;gateway.virtual.seqs={};gateway.virtual.last_emit={};gateway.virtual.started=gateway.virtual.clock();gateway.virtual.estop=True
        elif s=='overflow':
            for _ in range(30): gateway.virtual.tick(force=True)
        else: gateway.virtual.scenario=s
        return {'scenario':s}
    dist=ROOT/'frontend'/'dist'
    if dist.exists(): app.mount('/',StaticFiles(directory=dist,html=True),name='dashboard')
    else:
        @app.get('/')
        async def no_build(): return {'message':'Build frontend first: cd frontend && npm ci && npm run build','api':'/docs'}
    return app

app=create_app()
