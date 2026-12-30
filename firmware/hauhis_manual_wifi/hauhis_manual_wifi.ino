/*
 * HAUHIS Rover V2 — Self-Contained Manual Wi-Fi Control Sketch (ESP32 Dev Module)
 *
 * Serves its own small offline HTML control page at http://<motion-esp-ip>/
 * over your phone hotspot. Completely independent of gateway, backend, and camera.
 *
 * Target:
 *   - Board: ESP32 Dev Module (30-pin ESP32 DevKit)
 *   - Core:  Arduino ESP32 3.3.11 (core 2.x LEDC fallback also included)
 *
 * Pin mapping (Front Driver FD + Back Driver BD share IN1..IN4 & nSLEEP):
 *   GPIO 25 -> IN1 (Left A)    GPIO 26 -> IN2 (Left B)
 *   GPIO 27 -> IN3 (Right A)   GPIO 14 -> IN4 (Right B)
 *   GPIO 23 -> nSLEEP (active-low sleep; LOW = disabled, HIGH = enabled)
 *
 * Safety architecture:
 *   - Boot disabled: nSLEEP LOW, all IN1..IN4 LOW/0 PWM, disarmed.
 *   - Fail-closed if LEDC PWM attach fails or access token is blank/placeholder.
 *   - Exclusive owner token (esp_random 128-bit ID) + per-device X-Access-Token.
 *   - Monotonic seq + stop_epoch reject replayed, out-of-order, or delayed
 *     in-flight drive commands sent before STOP/timeout/disconnect.
 *   - Dedicated FreeRTOS watchdog task runs every 10 ms INDEPENDENT of blocked
 *     HTTP client handling: enforces <=300 ms drive TTL, 30000 ms operator idle
 *     timeout, Wi-Fi disconnect stop, and 150 ms safe reversal dead-time.
 *   - No auto-restart, no automatic motion, manual bench operation only.
 *   - Keep wheels lifted during testing. Never connect USB and external 5 V together.
 */

#include <Arduino.h>
#include <WiFi.h>
#include <WebServer.h>
#include <esp_system.h>
#include <freertos/FreeRTOS.h>
#include <freertos/task.h>
#include <freertos/semphr.h>
#include <cstdlib>
#include <cstring>

#if __has_include("secrets.h")
  #include "secrets.h"
#else
#include "secrets.example.h"
#endif

#if defined(ESP_ARDUINO_VERSION) && defined(ESP_ARDUINO_VERSION_VAL) && \
    (ESP_ARDUINO_VERSION >= ESP_ARDUINO_VERSION_VAL(3, 0, 0))
  #define MANUAL_CORE_V3 1
#else
  #define MANUAL_CORE_V3 0
#endif

// ---- Hardware pins ----
static constexpr int PIN_IN1 = 25;   // Left A
static constexpr int PIN_IN2 = 26;   // Left B
static constexpr int PIN_IN3 = 27;   // Right A
static constexpr int PIN_IN4 = 14;   // Right B
static constexpr int PIN_SLEEP = 23; // Active-low sleep (HIGH enables DRV8833)

static constexpr uint8_t CH_IN1 = 0;
static constexpr uint8_t CH_IN2 = 1;
static constexpr uint8_t CH_IN3 = 2;
static constexpr uint8_t CH_IN4 = 3;
static constexpr uint32_t PWM_FREQ_HZ = 1000;
static constexpr uint8_t PWM_RES_BITS = 8;

// ---- Safety limits ----
static constexpr uint32_t MAX_TTL_MS = 300;
static constexpr uint32_t DEFAULT_TTL_MS = 250;
static constexpr uint32_t OPERATOR_TIMEOUT_MS = 30000;
static constexpr uint32_t REVERSAL_DEADTIME_MS = 150;
static constexpr uint32_t WATCHDOG_PERIOD_MS = 10;
static constexpr int MAX_SEQ_STEPS = 24;
static constexpr uint32_t MAX_STEP_MS = 60000;
static constexpr uint32_t MAX_SEQ_TOTAL_MS = 120000;

struct SeqStep {
  int8_t left;
  int8_t right;
  uint32_t dur_ms;
  char kind;  // 'M' = move, 'W' = wait, 'S' = stop
};

// ---- Shared state guarded by g_mutex ----
static SemaphoreHandle_t g_mutex = nullptr;
static WebServer g_server(80);
static bool g_pwm_ok = false;
static bool g_wifi_was_connected = false;

static bool g_armed = false;
static bool g_moving = false;
static char g_owner_id[33] = {0};
static uint32_t g_stop_epoch = 1;
static uint32_t g_last_seq = 0;
static bool g_has_seq = false;

static uint32_t g_last_activity_ms = 0;
static uint32_t g_drive_deadline_ms = 0;

static int g_target_l = 0;
static int g_target_r = 0;
static int g_applied_l = 0;
static int g_applied_r = 0;
static int g_last_nz_sign_l = 0;
static int g_last_nz_sign_r = 0;
static bool reversing = false;
static uint32_t resumeAt = 0;
static const char* g_last_reason = "BOOT_DISARMED";

// ---- Timed sequence state (guarded by g_mutex) ----
static SeqStep g_seq_steps[MAX_SEQ_STEPS];
static int g_seq_count = 0;
static int g_seq_idx = -1;
static bool g_seq_running = false;
static bool g_seq_step_started = false;
static uint32_t g_seq_step_deadline_ms = 0;
static uint32_t g_seq_hb_deadline_ms = 0;
static uint32_t g_seq_remaining_ms = 0;
static uint32_t g_seq_step_total_ms = 0;

// ---- Minimal offline HTML UI (zero external assets/CDNs) ----
static const char INDEX_HTML[] PROGMEM = R"rawliteral(<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no">
<title>HAUHIS Manual Wi-Fi</title>
<style>
*{box-sizing:border-box;-webkit-tap-highlight-color:transparent}
body{margin:0;padding:14px;background:#101816;color:#e8efe9;font:15px/1.4 system-ui,-apple-system,sans-serif;max-width:440px;margin-inline:auto}
h1{font-size:18px;margin:0 0 6px}
.warn{font-size:12px;color:#f3c46b;background:#2a2414;border:1px solid #6b5322;padding:8px 10px;border-radius:6px;margin-bottom:12px}
.card{background:#182420;border:1px solid #354940;border-radius:8px;padding:12px;margin-bottom:12px}
.row{display:flex;gap:8px;align-items:center}
input[type=password]{width:100%;min-height:42px;padding:8px 10px;border:1px solid #4d665b;border-radius:6px;background:#0e1613;color:#e8efe9;font-size:15px}
button{min-height:46px;border-radius:6px;border:1px solid #4d665b;background:#22342d;color:#e8efe9;font:600 14px system-ui,sans-serif;cursor:pointer;touch-action:none;user-select:none}
button:disabled{opacity:.4;cursor:not-allowed}
button.active{background:#e1b56a;color:#141b17;border-color:#e1b56a}
#stopBtn{width:100%;min-height:66px;background:#b92f40;border-color:#e04b5e;color:#fff;font-size:22px;letter-spacing:.05em;margin-top:8px}
#stopBtnWrap{position:sticky;bottom:8px;z-index:10;background:#101816e8;padding:4px 0 2px}
#armBtn{flex:1;background:#25543e;border-color:#448a68}
#status{font:13px/1.4 ui-monospace,monospace;color:#b8d0c2;margin-top:8px;min-height:36px;word-break:break-word}
textarea{width:100%;min-height:110px;padding:8px 10px;border:1px solid #4d665b;border-radius:6px;background:#0e1613;color:#e8efe9;font:13px/1.45 ui-monospace,monospace;resize:vertical}
.seq-preview{font:12px/1.45 ui-monospace,monospace;color:#c2d8cb;margin-top:8px;background:#111b17;border:1px solid #354940;border-radius:6px;padding:8px;max-height:150px;overflow:auto}
.seq-err{color:#ff9b9f}
.seq-prog{font:13px/1.4 ui-monospace,monospace;color:#e8c47a;margin-top:8px}
#runSeqBtn{flex:1;background:#2d4f6b;border-color:#5082ab}
.slider-row{display:flex;justify-content:space-between;font-size:13px;margin-bottom:4px}
input[type=range]{width:100%;height:34px;accent-color:#e1b56a}
.pad{display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin-top:10px}
.pad button{min-height:70px;font-size:15px}
.fwd{grid-column:2;grid-row:1}.lft{grid-column:1;grid-row:2}.ctr{grid-column:2;grid-row:2;display:grid;place-items:center;font:12px ui-monospace,monospace;color:#99b3a5}.rgt{grid-column:3;grid-row:2}.rev{grid-column:2;grid-row:3}
.hint{font-size:11px;color:#9eb5a8;margin-top:8px}
</style>
</head>
<body>
<h1>HAUHIS Manual Wi-Fi Control</h1>
<div class="warn">Manual bench only. Wheels lifted. Local watchdog &le;300 ms. No auto-restart.</div>

<div class="card">
  <label for="tok" style="font-size:12px;color:#a8bfb2">Access token (kept in memory only)</label>
  <input id="tok" type="password" placeholder="Enter device access token" autocomplete="off">
  <div class="row" style="margin-top:8px">
    <button id="armBtn" type="button">ARM</button>
    <button id="refreshBtn" type="button">Status</button>
  </div>
  <div id="status">State: DISARMED</div>
</div>

<div class="card">
  <fieldset id="cal" style="margin:0 0 14px;border:1px solid #476459;border-radius:8px">
    <legend>Wheel direction · adjust while disarmed</legend>
    <label><input type="checkbox" id="invL" checked> Reverse left</label>
    <label><input type="checkbox" id="invR"> Reverse right</label>
    <div class="hint">Confirmed default: Reverse LEFT ON, Reverse RIGHT OFF (all dirs at 100% PWM). Same mapping used once for manual &amp; timed runs.</div>
  </fieldset>
  <div class="slider-row"><span>PWM limit (adjustable live)</span><strong id="pwmVal">20%</strong></div>
  <input id="pwm" type="range" min="0" max="100" step="1" value="20">
  <div class="pad">
    <button class="fwd" data-dir="F" disabled>FWD<br><small>W / &uarr;</small></button>
    <button class="lft" data-dir="L" disabled>LEFT<br><small>A / &larr;</small></button>
    <div class="ctr" id="ctrLbl">IDLE</div>
    <button class="rgt" data-dir="R" disabled>RIGHT<br><small>D / &rarr;</small></button>
    <button class="rev" data-dir="B" disabled>REV<br><small>S / &darr;</small></button>
  </div>
  <div class="hint">Hold button or WASD/Arrows while armed. Release, Space/Esc, blur, tab hide, or error stops &amp; disarms immediately.</div>
</div>

<div class="card">
  <h2 style="font-size:15px;margin:0 0 6px">Timed sequence (supervised, run once)</h2>
  <div class="hint" style="margin:0 0 6px">One command per line: <code>F/B/L/R &lt;pwm 0-100&gt; &lt;ms&gt;</code>, <code>WAIT &lt;ms&gt;</code>, <code>STOP</code>. Timed pivots only (no encoders / not degrees).</div>
  <textarea id="seqText" spellcheck="false" aria-label="Timed sequence commands">F 100 1000
WAIT 500
R 100 300
F 100 1000
STOP</textarea>
  <div class="row" style="margin-top:8px">
    <button id="valSeqBtn" type="button" style="flex:1">Validate</button>
    <button id="saveSeqBtn" type="button">Save</button>
    <button id="loadSeqBtn" type="button">Load</button>
  </div>
  <div class="row" style="margin-top:8px">
    <button id="runSeqBtn" type="button" disabled>Run once</button>
  </div>
  <div id="seqProg" class="seq-prog">Sequence: IDLE</div>
  <div id="seqPreview" class="seq-preview">Edit commands and tap Validate (or Run once). Ends with stop &amp; disarm even if STOP is omitted.</div>
</div>

<div id="stopBtnWrap"><button id="stopBtn" type="button">STOP</button></div>

<script>
const tokEl=document.getElementById('tok'),armBtn=document.getElementById('armBtn'),
  stopBtn=document.getElementById('stopBtn'),refreshBtn=document.getElementById('refreshBtn'),
  statusEl=document.getElementById('status'),pwmEl=document.getElementById('pwm'),
  pwmVal=document.getElementById('pwmVal'),ctrLbl=document.getElementById('ctrLbl'),
  seqText=document.getElementById('seqText'),valSeqBtn=document.getElementById('valSeqBtn'),
  saveSeqBtn=document.getElementById('saveSeqBtn'),loadSeqBtn=document.getElementById('loadSeqBtn'),
  runSeqBtn=document.getElementById('runSeqBtn'),seqProg=document.getElementById('seqProg'),
  seqPreview=document.getElementById('seqPreview');
const dirBtns=[...document.querySelectorAll('[data-dir]')];
let armed=false,owner='',epoch=0,seq=0,heldDir=null,heldKey=null,timer=null,inFlight=false;
let seqActive=false,seqHbTimer=null,seqHbInFlight=false,parsedSteps=null;

const invL=document.getElementById('invL'),invR=document.getElementById('invR'),cal=document.getElementById('cal');
for(const box of [invL,invR]){
  const key='hauhis.v3.'+box.id;
  try{const val=localStorage.getItem(key);if(val!==null)box.checked=val==='1';}catch{}
  box.onchange=()=>{try{localStorage.setItem(key,box.checked?'1':'0');}catch{}if(parsedSteps)renderPreview(false);};
}
const DIRS={F:[1,1],B:[-1,-1],L:[-1,1],R:[1,-1]};
const KEYS={w:'F',W:'F',ArrowUp:'F',s:'B',S:'B',ArrowDown:'B',a:'L',A:'L',ArrowLeft:'L',d:'R',D:'R',ArrowRight:'R'};
function applyCal(dir,pwm){const [sl,sr]=DIRS[dir];return [sl*pwm*(invL.checked?-1:1),sr*pwm*(invR.checked?-1:1)];}

function hdrs(){return {'Content-Type':'application/json','X-Access-Token':tokEl.value.trim()};}
function setUI(txt){
  cal.disabled=armed||seqActive;
  seqText.disabled=seqActive;
  dirBtns.forEach(b=>{b.disabled=!armed||seqActive;b.classList.toggle('active',armed&&!seqActive&&b.dataset.dir===heldDir);});
  runSeqBtn.disabled=!armed||seqActive||!parsedSteps||!parsedSteps.length;
  ctrLbl.textContent=seqActive?'SEQ RUN':(armed?(heldDir?heldDir+' '+pwmEl.value+'%':'ARMED'):'IDLE');
  if(txt!==undefined)statusEl.textContent=txt;
}
function clearHold(){
  if(timer){clearInterval(timer);timer=null;}
  heldDir=null;heldKey=null;
}
function clearSeqHb(){
  if(seqHbTimer){clearInterval(seqHbTimer);seqHbTimer=null;}
  seqHbInFlight=false;
}
function parseSequence(raw){
  const lines=raw.split(/\r?\n/),steps=[];let totalMs=0;
  for(let i=0;i<lines.length;i++){
    const line=lines[i].trim();
    if(!line||line.startsWith('#'))continue;
    const parts=line.toUpperCase().split(/\s+/);
    const op=parts[0];
    if(op==='STOP'){
      if(parts.length!==1)return {ok:false,error:'Line '+(i+1)+': STOP takes no arguments'};
      steps.push({op:'STOP',kind:'S',pwm:0,dur:0});break;
    }
    if(op==='WAIT'){
      if(parts.length!==2||!/^\d+$/.test(parts[1]))return {ok:false,error:'Line '+(i+1)+': WAIT <ms>'};
      const dur=Number(parts[1]);
      if(dur<1||dur>60000)return {ok:false,error:'Line '+(i+1)+': WAIT ms must be 1..60000'};
      totalMs+=dur;steps.push({op:'WAIT',kind:'W',pwm:0,dur});continue;
    }
    if(DIRS[op]){
      if(parts.length!==3||!/^\d+$/.test(parts[1])||!/^\d+$/.test(parts[2]))
        return {ok:false,error:'Line '+(i+1)+': '+op+' <pwm 0-100> <ms>'};
      const pwm=Number(parts[1]),dur=Number(parts[2]);
      if(pwm<0||pwm>100)return {ok:false,error:'Line '+(i+1)+': pwm must be 0..100'};
      if(dur<1||dur>60000)return {ok:false,error:'Line '+(i+1)+': ms must be 1..60000'};
      totalMs+=dur;steps.push({op,kind:'M',pwm,dur});continue;
    }
    return {ok:false,error:'Line '+(i+1)+': unknown command '+op};
  }
  if(!steps.length)return {ok:false,error:'Sequence is empty'};
  if(steps.length>24)return {ok:false,error:'Max 24 steps'};
  if(totalMs>120000)return {ok:false,error:'Max total duration 120000 ms (2 min)'};
  return {ok:true,steps,totalMs};
}
function renderPreview(showMsg=true){
  const res=parseSequence(seqText.value);
  if(!res.ok){
    parsedSteps=null;seqPreview.className='seq-preview seq-err';seqPreview.textContent=res.error;
    setUI();return false;
  }
  parsedSteps=res.steps;seqPreview.className='seq-preview';
  const rows=res.steps.map((s,i)=>{
    if(s.kind==='S')return (i+1)+'. STOP (auto-disarm)';
    if(s.kind==='W')return (i+1)+'. WAIT '+s.dur+' ms';
    const [l,r]=applyCal(s.op,s.pwm);
    return (i+1)+'. '+s.op+' '+s.pwm+'% '+s.dur+' ms  [cal L='+l+'% R='+r+'%]';
  });
  rows.push('Total: '+(res.totalMs/1000).toFixed(2)+' s (excl. 150 ms reversal pauses)');
  seqPreview.textContent=rows.join('\n');
  if(showMsg)seqProg.textContent='Sequence: VALID ('+res.steps.length+' steps)';
  setUI();return true;
}
valSeqBtn.onclick=()=>renderPreview(true);
seqText.oninput=()=>{renderPreview(false);};
saveSeqBtn.onclick=()=>{try{localStorage.setItem('hauhis.v3.sequence',seqText.value);seqProg.textContent='Sequence saved locally (no token stored).';}catch{seqProg.textContent='Save failed.';}};
loadSeqBtn.onclick=()=>{try{const v=localStorage.getItem('hauhis.v3.sequence');if(v!==null){seqText.value=v;renderPreview(true);}else seqProg.textContent='No saved sequence.';}catch{seqProg.textContent='Load failed.';}};
try{const sv=localStorage.getItem('hauhis.v3.sequence');if(sv!==null)seqText.value=sv;}catch{}
renderPreview(false);
async function doStop(reason){
  const hadHold=!!heldDir||armed||seqActive;
  clearHold();clearSeqHb();seqActive=false;armed=false;owner='';
  seqProg.textContent='Sequence: STOPPED ('+reason+')';
  setUI('STOPPING ('+reason+')...');
  try{
    const r=await fetch('/api/stop',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'});
    if(r.ok){const d=await r.json();epoch=d.stop_epoch||epoch;setUI('STOPPED · '+reason+' ('+(d.last_reason||'OK')+')');}
    else setUI('STOP SENT · HTTP '+r.status);
  }catch(e){setUI('STOP FAILED (ESP watchdog active): '+reason);}
  if(hadHold)setUI();
}
async function sendSeqHeartbeat(){
  if(!seqActive||!armed||!owner||seqHbInFlight)return;
  const mySeq=++seq,myEpoch=epoch,myOwner=owner;
  seqHbInFlight=true;
  try{
    const r=await fetch('/api/seq/heartbeat',{
      method:'POST',headers:hdrs(),
      body:JSON.stringify({owner:myOwner,epoch:myEpoch,seq:mySeq,hb_ttl_ms:250})
    });
    if(!r.ok){await doStop('SEQ_HB_ERR_'+r.status);return;}
    const d=await r.json();
    if(d.stop_epoch!==epoch||!d.seq_running){
      clearSeqHb();seqActive=false;
      if(!d.armed){armed=false;owner='';}
      seqProg.textContent='Sequence: '+(d.last_reason||'DONE')+' (disarmed)';
      setUI((d.armed?'ARMED':'DISARMED')+' · '+(d.last_reason||'DONE'));
      return;
    }
    const coast=d.seq_reversing?' [150ms coast]':'';
    seqProg.textContent='Step '+d.seq_step+' / '+d.seq_count+' · '+d.seq_remaining_ms+' ms left'+coast;
    setUI('SEQ RUN · L='+d.applied_l+'% R='+d.applied_r+'%');
  }catch(e){await doStop('SEQ_LINK_ERROR');}
  finally{seqHbInFlight=false;}
}
runSeqBtn.onclick=async()=>{
  if(!armed||seqActive||!renderPreview(false))return;
  clearHold();
  const enc=parsedSteps.map(s=>{
    if(s.kind==='S')return 'S,0,0,0';
    if(s.kind==='W')return 'W,0,0,'+s.dur;
    const [l,r]=applyCal(s.op,s.pwm);
    return 'M,'+l+','+r+','+s.dur;
  }).join(';');
  const mySeq=++seq,myEpoch=epoch,myOwner=owner;
  try{
    const r=await fetch('/api/seq/start',{
      method:'POST',headers:hdrs(),
      body:JSON.stringify({owner:myOwner,epoch:myEpoch,seq:mySeq,hb_ttl_ms:250,steps:enc})
    });
    const d=await r.json();
    if(!r.ok){await doStop('SEQ_START_ERR_'+r.status);statusEl.textContent='SEQ REFUSED: '+(d.error||r.status);return;}
    seqActive=true;seqProg.textContent='Step '+d.seq_step+' / '+d.seq_count+' · starting…';
    setUI('SEQ RUNNING (supervised)');
    seqHbTimer=setInterval(()=>{if(seqActive&&armed&&!document.hidden)sendSeqHeartbeat();},100);
  }catch(e){await doStop('SEQ_START_LINK_ERR');}
};
async function sendDrive(dir){
  if(!armed||seqActive||!owner||inFlight)return;
  const v=Number(pwmEl.value)||0,[l,r]=applyCal(dir,v);
  const mySeq=++seq,myEpoch=epoch,myOwner=owner;
  inFlight=true;
  try{
    const resp=await fetch('/api/drive',{
      method:'POST',headers:hdrs(),
      body:JSON.stringify({owner:myOwner,epoch:myEpoch,seq:mySeq,left:l,right:r,ttl_ms:250})
    });
    if(!resp.ok){
      const t=await resp.text();
      await doStop('DRIVE_ERR_'+resp.status);
      statusEl.textContent='DISARMED: '+t;
      return;
    }
    const d=await resp.json();
    if(d.stop_epoch!==epoch){clearHold();armed=false;owner='';setUI('STOPPED (epoch changed)');return;}
    setUI('ARMED · L='+d.applied_l+'% R='+d.applied_r+'% (req '+d.target_l+'/'+d.target_r+'%)');
  }catch(e){
    await doStop('LINK_ERROR');
  }finally{inFlight=false;}
}
function startHold(dir){
  if(!armed||seqActive)return;
  clearHold();heldDir=dir;setUI();
  sendDrive(dir);
  timer=setInterval(()=>{if(armed&&!seqActive&&heldDir===dir&&!document.hidden)sendDrive(dir);},100);
}
armBtn.onclick=async()=>{
  clearHold();clearSeqHb();seqActive=false;
  if(!tokEl.value.trim()){setUI('Enter access token first.');return;}
  try{
    const r=await fetch('/api/arm',{method:'POST',headers:hdrs(),body:'{}'});
    const d=await r.json();
    if(!r.ok){armed=false;owner='';setUI('ARM REFUSED: '+(d.error||r.status));return;}
    armed=true;owner=d.owner;epoch=d.stop_epoch;seq=d.last_seq||0;
    setUI('ARMED · hold button, WASD/Arrows, or Run once');
  }catch(e){armed=false;owner='';setUI('ARM FAILED (network error)');}
};
stopBtn.onclick=()=>doStop('STOP_BTN');
refreshBtn.onclick=async()=>{
  try{
    const r=await fetch('/api/status',{headers:hdrs()});
    const d=await r.json();
    if(!r.ok){setUI('STATUS ERR: '+(d.error||r.status));return;}
    epoch=d.stop_epoch;
    if(!d.armed){armed=false;owner='';clearHold();clearSeqHb();seqActive=false;}
    else seqActive=!!d.seq_running;
    setUI((d.armed?'ARMED':'DISARMED')+' · '+d.last_reason+' · L='+d.applied_l+'% R='+d.applied_r+'%');
  }catch(e){setUI('STATUS UNREACHABLE');}
};
pwmEl.oninput=()=>{pwmVal.textContent=pwmEl.value+'%';if(armed&&heldDir)ctrLbl.textContent=heldDir+' '+pwmEl.value+'%';};

dirBtns.forEach(b=>{
  const d=b.dataset.dir;
  b.oncontextmenu=e=>e.preventDefault();
  b.onpointerdown=e=>{if(e.pointerType==='mouse'&&e.button!==0)return;if(!armed||seqActive)return;e.preventDefault();b.setPointerCapture?.(e.pointerId);startHold(d);};
  b.onpointerup=()=>{if(heldDir)doStop('RELEASE');};
  b.onpointercancel=()=>{if(heldDir)doStop('POINTER_CANCEL');};
  b.onlostpointercapture=()=>{if(heldDir)doStop('LOST_CAPTURE');};
});
window.addEventListener('keydown',e=>{
  if((e.target===tokEl||e.target===seqText) && e.key!=='Escape')return;
  if(e.key==='Escape'||(e.key===' '&&e.target!==seqText)){e.preventDefault();doStop('KEY_STOP');return;}
  const d=KEYS[e.key];
  if(!d||!armed||seqActive||e.ctrlKey||e.metaKey||e.altKey)return;
  e.preventDefault();
  if(e.repeat||heldKey===e.key)return;
  startHold(d);heldKey=e.key;
});
window.addEventListener('keyup',e=>{
  const d=KEYS[e.key];
  if(!d)return;
  if(heldKey===e.key||heldDir===d){e.preventDefault();doStop('KEY_RELEASE');}
});
window.addEventListener('blur',()=>{if(armed||heldDir||seqActive)doStop('BLUR');});
window.addEventListener('pagehide',()=>{if(armed||heldDir||seqActive)doStop('PAGEHIDE');});
document.addEventListener('visibilitychange',()=>{if(document.hidden&&(armed||heldDir||seqActive))doStop('TAB_HIDDEN');});
</script>
</body>
</html>
)rawliteral";

// ---- Low-level PWM & GPIO helpers ----
static inline int sign_of(int v) { return (v > 0) - (v < 0); }
static inline bool time_reached(uint32_t now, uint32_t deadline) {
  return static_cast<int32_t>(now - deadline) >= 0;
}
static inline uint8_t pct_to_duty(int abs_pct) {
  if (abs_pct <= 0) return 0;
  if (abs_pct >= 100) return 255;
  return static_cast<uint8_t>((abs_pct * 255) / 100);
}

static bool pwm_attach(uint8_t pin, uint8_t ch) {
#if MANUAL_CORE_V3
  (void)ch;
  bool ok = ledcAttach(pin, PWM_FREQ_HZ, PWM_RES_BITS);
  if (ok) ledcWrite(pin, 0);
  return ok;
#else
  double f = ledcSetup(ch, PWM_FREQ_HZ, PWM_RES_BITS);
  if (f <= 0) return false;
  ledcAttachPin(pin, ch);
  ledcWrite(ch, 0);
  return true;
#endif
}

static void pwm_write(uint8_t pin, uint8_t ch, uint8_t duty) {
#if MANUAL_CORE_V3
  (void)ch;
  if (!ledcWrite(pin, duty)) {
    digitalWrite(PIN_SLEEP, LOW);
  }
#else
  (void)pin;
  ledcWrite(ch, duty);
#endif
}

// Call ONLY while holding g_mutex.
static void apply_outputs_locked() {
  if (!g_pwm_ok || !g_armed || (g_applied_l == 0 && g_applied_r == 0)) {
    if (g_pwm_ok) {
      pwm_write(PIN_IN1, CH_IN1, 0);
      pwm_write(PIN_IN2, CH_IN2, 0);
      pwm_write(PIN_IN3, CH_IN3, 0);
      pwm_write(PIN_IN4, CH_IN4, 0);
    } else {
      digitalWrite(PIN_IN1, LOW);
      digitalWrite(PIN_IN2, LOW);
      digitalWrite(PIN_IN3, LOW);
      digitalWrite(PIN_IN4, LOW);
    }
    digitalWrite(PIN_SLEEP, LOW);
    return;
  }
  uint8_t l1 = g_applied_l > 0 ? pct_to_duty(g_applied_l) : 0;
  uint8_t l2 = g_applied_l < 0 ? pct_to_duty(-g_applied_l) : 0;
  uint8_t r1 = g_applied_r > 0 ? pct_to_duty(g_applied_r) : 0;
  uint8_t r2 = g_applied_r < 0 ? pct_to_duty(-g_applied_r) : 0;
  pwm_write(PIN_IN1, CH_IN1, l1);
  pwm_write(PIN_IN2, CH_IN2, l2);
  pwm_write(PIN_IN3, CH_IN3, r1);
  pwm_write(PIN_IN4, CH_IN4, r2);
  digitalWrite(PIN_SLEEP, HIGH);
}

// Call ONLY while holding g_mutex.
static void stop_and_disarm_locked(const char* reason) {
  g_stop_epoch++;
  if (g_stop_epoch == 0) g_stop_epoch = 1;
  g_armed = false;
  g_moving = false;
  g_seq_running = false;
  g_seq_count = 0;
  g_seq_idx = -1;
  g_seq_step_started = false;
  g_seq_remaining_ms = 0;
  g_seq_step_total_ms = 0;
  g_owner_id[0] = '\0';
  g_target_l = 0;
  g_target_r = 0;
  g_applied_l = 0;
  g_applied_r = 0;
  // Preserve the remaining coast interval across rapid stop/rearm.
  if (!reversing && (g_last_nz_sign_l || g_last_nz_sign_r)) {
    reversing = true;
    resumeAt = millis() + REVERSAL_DEADTIME_MS;
  }
  g_last_reason = reason ? reason : "STOP";
  apply_outputs_locked();
}

// Call ONLY while holding g_mutex.
static void update_applied_locked(uint32_t now) {
  if (!g_armed || !g_moving) {
    g_applied_l = 0;
    g_applied_r = 0;
    apply_outputs_locked();
    return;
  }
  // Pause both channels together, once per change. Refreshes never extend the pause.
  if (reversing && time_reached(now, resumeAt)) {
    reversing = false;
    g_last_nz_sign_l = g_last_nz_sign_r = 0;
  }
  const bool flipL = g_target_l && g_last_nz_sign_l && sign_of(g_target_l) != g_last_nz_sign_l;
  const bool flipR = g_target_r && g_last_nz_sign_r && sign_of(g_target_r) != g_last_nz_sign_r;
  if (!reversing && (flipL || flipR)) {
    reversing = true;
    resumeAt = now + REVERSAL_DEADTIME_MS;
  }
  g_applied_l = reversing ? 0 : g_target_l;
  g_applied_r = reversing ? 0 : g_target_r;
  if (g_applied_l) g_last_nz_sign_l = sign_of(g_applied_l);
  if (g_applied_r) g_last_nz_sign_r = sign_of(g_applied_r);
  apply_outputs_locked();
}

// Call ONLY while holding g_mutex.
static void begin_seq_step_locked(uint32_t now) {
  if (g_seq_idx < 0 || g_seq_idx >= g_seq_count) {
    stop_and_disarm_locked("SEQ_COMPLETE");
    return;
  }
  const SeqStep& st = g_seq_steps[g_seq_idx];
  g_seq_step_total_ms = st.dur_ms;
  g_seq_remaining_ms = st.dur_ms;
  if (st.kind == 'S') {
    stop_and_disarm_locked("SEQ_COMPLETE");
    return;
  }
  if (st.kind == 'W') {
    g_moving = false;
    g_target_l = 0;
    g_target_r = 0;
    g_applied_l = 0;
    g_applied_r = 0;
    g_seq_step_started = true;
    g_seq_step_deadline_ms = now + st.dur_ms;
    g_last_reason = "SEQ_WAIT";
    apply_outputs_locked();
    return;
  }
  g_target_l = st.left;
  g_target_r = st.right;
  g_moving = true;
  g_seq_step_started = false;  // Duration timer starts AFTER reversal pause completes.
  g_last_reason = "SEQ_MOVE";
  update_applied_locked(now);
  if (!reversing) {
    g_seq_step_started = true;
    g_seq_step_deadline_ms = now + st.dur_ms;
  }
}

// Call ONLY while holding g_mutex.
static void tick_sequence_locked(uint32_t now) {
  if (!g_seq_running) return;
  if (!g_armed) {
    stop_and_disarm_locked("SEQ_DISARMED");
    return;
  }
  if (time_reached(now, g_seq_hb_deadline_ms)) {
    stop_and_disarm_locked("SEQ_HEARTBEAT_LOST");
    return;
  }
  if (g_seq_idx < 0 || g_seq_idx >= g_seq_count) {
    stop_and_disarm_locked("SEQ_COMPLETE");
    return;
  }
  const SeqStep& st = g_seq_steps[g_seq_idx];
  if (st.kind == 'M') {
    update_applied_locked(now);
    if (!g_seq_step_started && !reversing) {
      g_seq_step_started = true;
      g_seq_step_deadline_ms = now + st.dur_ms;
    }
  }
  if (g_seq_step_started) {
    int32_t rem = static_cast<int32_t>(g_seq_step_deadline_ms - now);
    g_seq_remaining_ms = rem > 0 ? static_cast<uint32_t>(rem) : 0;
    if (rem <= 0) {
      g_seq_idx++;
      begin_seq_step_locked(now);
    }
  } else {
    g_seq_remaining_ms = st.dur_ms;
  }
}

static bool parse_seq_wire(const String& wire, SeqStep out_steps[MAX_SEQ_STEPS], int& out_count) {
  out_count = 0;
  uint32_t total_ms = 0;
  int start = 0;
  int len = wire.length();
  while (start < len) {
    int semi = wire.indexOf(';', start);
    if (semi < 0) semi = len;
    String tok = wire.substring(start, semi);
    start = semi + 1;
    if (tok.length() == 0) continue;
    if (out_count >= MAX_SEQ_STEPS) return false;
    int c1 = tok.indexOf(',');
    int c2 = (c1 < 0) ? -1 : tok.indexOf(',', c1 + 1);
    int c3 = (c2 < 0) ? -1 : tok.indexOf(',', c2 + 1);
    if (c1 < 0 || c2 < 0 || c3 < 0 || tok.indexOf(',', c3 + 1) >= 0) return false;
    String kindS = tok.substring(0, c1);
    String lS = tok.substring(c1 + 1, c2);
    String rS = tok.substring(c2 + 1, c3);
    String dS = tok.substring(c3 + 1);
    if (kindS.length() != 1 || lS.length() == 0 || rS.length() == 0 || dS.length() == 0) return false;
    char kind = kindS[0];
    if (kind != 'M' && kind != 'W' && kind != 'S') return false;
    char* ep = nullptr;
    long lv = strtol(lS.c_str(), &ep, 10); if (*ep != '\0') return false;
    long rv = strtol(rS.c_str(), &ep, 10); if (*ep != '\0') return false;
    long dv = strtol(dS.c_str(), &ep, 10); if (*ep != '\0') return false;
    if (lv < -100 || lv > 100 || rv < -100 || rv > 100) return false;
    if (kind == 'S') {
      if (lv != 0 || rv != 0 || dv != 0) return false;
    } else {
      if (dv < 1 || dv > (long)MAX_STEP_MS) return false;
      if (kind == 'W' && (lv != 0 || rv != 0)) return false;
      total_ms += static_cast<uint32_t>(dv);
      if (total_ms > MAX_SEQ_TOTAL_MS) return false;
    }
    out_steps[out_count++] = {static_cast<int8_t>(lv), static_cast<int8_t>(rv), static_cast<uint32_t>(dv), kind};
    if (kind == 'S') break;
  }
  return out_count > 0;
}

// ---- Independent FreeRTOS Watchdog Task (runs even if HTTP blocks) ----
static void watchdog_task(void*) {
  for (;;) {
    bool wifi_ok = (WiFi.status() == WL_CONNECTED);
    if (xSemaphoreTake(g_mutex, portMAX_DELAY) == pdTRUE) {
      uint32_t now = millis();
      if (g_wifi_was_connected && !wifi_ok) {
        stop_and_disarm_locked("WIFI_DISCONNECTED");
      }
      g_wifi_was_connected = wifi_ok;
      if (g_seq_running) {
        tick_sequence_locked(now);
      } else if (g_moving && time_reached(now, g_drive_deadline_ms)) {
        stop_and_disarm_locked("TTL_EXPIRED");
      } else if (g_armed && time_reached(now, g_last_activity_ms + OPERATOR_TIMEOUT_MS)) {
        stop_and_disarm_locked("OPERATOR_TIMEOUT");
      } else if (g_armed && g_moving) {
        update_applied_locked(now);
      }
      xSemaphoreGive(g_mutex);
    }
    vTaskDelay(pdMS_TO_TICKS(WATCHDOG_PERIOD_MS));
  }
}

// ---- Security & JSON helpers ----
static bool is_token_configured() {
  const char* tok = HAUHIS_ACCESS_TOKEN;
  if (!tok || tok[0] == '\0') return false;
  if (strcmp(tok, "REPLACE_WITH_RANDOM_ACCESS_TOKEN") == 0) return false;
  return true;
}

static bool const_time_eq(const char* a, const char* b) {
  size_t la = strlen(a), lb = strlen(b);
  size_t diff = la ^ lb;
  size_t n = la < lb ? la : lb;
  for (size_t i = 0; i < n; ++i) {
    diff |= static_cast<unsigned char>(a[i]) ^ static_cast<unsigned char>(b[i]);
  }
  return diff == 0;
}

static void generate_owner_id(char out[33]) {
  for (int i = 0; i < 4; ++i) {
    snprintf(out + (i * 8), 9, "%08lx", (unsigned long)esp_random());
  }
  out[32] = '\0';
}

static void send_json(int code, const String& body) {
  g_server.sendHeader("Cache-Control", "no-store");
  g_server.sendHeader("X-Content-Type-Options", "nosniff");
  g_server.send(code, "application/json", body);
}

static bool require_token() {
  if (!is_token_configured()) {
    send_json(503, "{\"ok\":false,\"error\":\"ACCESS_TOKEN_NOT_CONFIGURED\"}");
    return false;
  }
  if (!g_server.hasHeader("X-Access-Token")) {
    send_json(401, "{\"ok\":false,\"error\":\"X-Access-Token required\"}");
    return false;
  }
  String provided = g_server.header("X-Access-Token");
  if (!const_time_eq(provided.c_str(), HAUHIS_ACCESS_TOKEN)) {
    send_json(401, "{\"ok\":false,\"error\":\"Invalid token\"}");
    return false;
  }
  return true;
}

static bool json_get_int(const String& body, const char* key, int32_t& out) {
  String pat = String("\"") + key + "\"";
  int idx = body.indexOf(pat);
  if (idx < 0) return false;
  int colon = body.indexOf(':', idx + pat.length());
  if (colon < 0) return false;
  int p = colon + 1;
  while (p < (int)body.length() && (body[p] == ' ' || body[p] == '\t' || body[p] == '\r' || body[p] == '\n')) p++;
  int start = p;
  if (p < (int)body.length() && body[p] == '-') p++;
  if (p >= (int)body.length() || body[p] < '0' || body[p] > '9') return false;
  while (p < (int)body.length() && body[p] >= '0' && body[p] <= '9') p++;
  if (p < (int)body.length() && (body[p] == '.' || body[p] == 'e' || body[p] == 'E')) return false;
  out = static_cast<int32_t>(strtol(body.substring(start, p).c_str(), nullptr, 10));
  return true;
}

static bool json_get_str(const String& body, const char* key, char* out, size_t max_len) {
  out[0] = '\0';
  String pat = String("\"") + key + "\"";
  int idx = body.indexOf(pat);
  if (idx < 0) return false;
  int colon = body.indexOf(':', idx + pat.length());
  if (colon < 0) return false;
  int p = colon + 1;
  while (p < (int)body.length() && (body[p] == ' ' || body[p] == '\t')) p++;
  if (p >= (int)body.length() || body[p] != '"') return false;
  int end = body.indexOf('"', p + 1);
  if (end < 0) return false;
  String v = body.substring(p + 1, end);
  strncpy(out, v.c_str(), max_len - 1);
  out[max_len - 1] = '\0';
  return true;
}

static String status_json_locked(bool include_owner = false) {
  char buf[512];
  int step1 = (g_seq_running && g_seq_idx >= 0) ? (g_seq_idx + 1) : 0;
  if (include_owner) {
    snprintf(buf, sizeof(buf),
             "{\"ok\":true,\"armed\":%s,\"owner\":\"%s\",\"stop_epoch\":%lu,"
             "\"last_seq\":%lu,\"target_l\":%d,\"target_r\":%d,"
             "\"applied_l\":%d,\"applied_r\":%d,\"pwm_ok\":%s,\"last_reason\":\"%s\","
             "\"seq_running\":%s,\"seq_step\":%d,\"seq_count\":%d,"
             "\"seq_remaining_ms\":%lu,\"seq_reversing\":%s}",
             g_armed ? "true" : "false", g_owner_id,
             (unsigned long)g_stop_epoch, (unsigned long)g_last_seq,
             g_target_l, g_target_r, g_applied_l, g_applied_r,
             g_pwm_ok ? "true" : "false", g_last_reason,
             g_seq_running ? "true" : "false", step1, g_seq_count,
             (unsigned long)g_seq_remaining_ms, reversing ? "true" : "false");
  } else {
    snprintf(buf, sizeof(buf),
             "{\"ok\":true,\"armed\":%s,\"stop_epoch\":%lu,"
             "\"last_seq\":%lu,\"target_l\":%d,\"target_r\":%d,"
             "\"applied_l\":%d,\"applied_r\":%d,\"pwm_ok\":%s,\"last_reason\":\"%s\","
             "\"seq_running\":%s,\"seq_step\":%d,\"seq_count\":%d,"
             "\"seq_remaining_ms\":%lu,\"seq_reversing\":%s}",
             g_armed ? "true" : "false",
             (unsigned long)g_stop_epoch, (unsigned long)g_last_seq,
             g_target_l, g_target_r, g_applied_l, g_applied_r,
             g_pwm_ok ? "true" : "false", g_last_reason,
             g_seq_running ? "true" : "false", step1, g_seq_count,
             (unsigned long)g_seq_remaining_ms, reversing ? "true" : "false");
  }
  return String(buf);
}

static void register_routes() {
  const char* headers[] = {"X-Access-Token"};
  g_server.collectHeaders(headers, 1);

  g_server.on("/", HTTP_GET, []() {
    g_server.sendHeader("Cache-Control", "no-store");
    g_server.send_P(200, "text/html; charset=utf-8", INDEX_HTML);
  });

  g_server.on("/api/status", HTTP_GET, []() {
    if (!require_token()) return;
    if (xSemaphoreTake(g_mutex, portMAX_DELAY) == pdTRUE) {
      String out = status_json_locked(false);
      xSemaphoreGive(g_mutex);
      send_json(200, out);
    }
  });

  g_server.on("/api/stop", HTTP_POST, []() {
    // STOP is always allowed without token so emergency halt always works.
    if (xSemaphoreTake(g_mutex, portMAX_DELAY) == pdTRUE) {
      stop_and_disarm_locked("API_STOP");
      String out = status_json_locked(false);
      xSemaphoreGive(g_mutex);
      send_json(200, out);
    }
  });

  g_server.on("/api/arm", HTTP_POST, []() {
    if (!require_token()) return;
    if (xSemaphoreTake(g_mutex, portMAX_DELAY) == pdTRUE) {
      if (!g_pwm_ok) {
        stop_and_disarm_locked("PWM_INIT_FAILED");
        xSemaphoreGive(g_mutex);
        send_json(503, "{\"ok\":false,\"error\":\"PWM_INIT_FAILED\"}");
        return;
      }
      if (g_armed) {
        xSemaphoreGive(g_mutex);
        send_json(409, "{\"ok\":false,\"error\":\"ALREADY_ARMED_BY_ANOTHER_OWNER\"}");
        return;
      }
      stop_and_disarm_locked("ARMING");
      generate_owner_id(g_owner_id);
      g_armed = true;
      g_last_activity_ms = millis();
      g_last_reason = "ARMED_IDLE";
      String out = status_json_locked(true);
      xSemaphoreGive(g_mutex);
      send_json(200, out);
    }
  });

  g_server.on("/api/drive", HTTP_POST, []() {
    if (!require_token()) return;
    String body = g_server.arg("plain");
    char owner[33] = {0};
    int32_t epoch = 0, seq = 0, left = 0, right = 0, ttl = DEFAULT_TTL_MS;
    if (!json_get_str(body, "owner", owner, sizeof(owner)) ||
        !json_get_int(body, "epoch", epoch) ||
        !json_get_int(body, "seq", seq) ||
        !json_get_int(body, "left", left) ||
        !json_get_int(body, "right", right)) {
      if (xSemaphoreTake(g_mutex, portMAX_DELAY) == pdTRUE) {
        stop_and_disarm_locked("INVALID_DRIVE_JSON");
        xSemaphoreGive(g_mutex);
      }
      send_json(422, "{\"ok\":false,\"error\":\"INVALID_PAYLOAD\"}");
      return;
    }
    if (body.indexOf("\"ttl_ms\"") >= 0 && !json_get_int(body, "ttl_ms", ttl)) {
      if (xSemaphoreTake(g_mutex, portMAX_DELAY) == pdTRUE) {
        stop_and_disarm_locked("INVALID_TTL");
        xSemaphoreGive(g_mutex);
      }
      send_json(422, "{\"ok\":false,\"error\":\"INVALID_TTL\"}");
      return;
    }
    if (ttl < 1 || ttl > (int32_t)MAX_TTL_MS) {
      send_json(422, "{\"ok\":false,\"error\":\"TTL_MUST_BE_1_TO_300\"}");
      return;
    }
    if (left < -100 || left > 100 || right < -100 || right > 100) {
      send_json(422, "{\"ok\":false,\"error\":\"PWM_MUST_BE_MINUS_100_TO_100\"}");
      return;
    }

    if (xSemaphoreTake(g_mutex, portMAX_DELAY) == pdTRUE) {
      uint32_t now = millis();
      if (!g_pwm_ok || !g_armed) {
        xSemaphoreGive(g_mutex);
        send_json(409, "{\"ok\":false,\"error\":\"NOT_ARMED\"}");
        return;
      }
      if (g_seq_running) {
        xSemaphoreGive(g_mutex);
        send_json(409, "{\"ok\":false,\"error\":\"SEQ_ACTIVE_CONFLICT\"}");
        return;
      }
      if (!const_time_eq(owner, g_owner_id) || static_cast<uint32_t>(epoch) != g_stop_epoch) {
        // Reject delayed/stale/other-owner packet WITHOUT restarting motion.
        xSemaphoreGive(g_mutex);
        send_json(409, "{\"ok\":false,\"error\":\"STALE_OWNER_OR_EPOCH\"}");
        return;
      }
      if (seq <= 0 || (g_has_seq && static_cast<uint32_t>(seq) <= g_last_seq)) {
        xSemaphoreGive(g_mutex);
        send_json(409, "{\"ok\":false,\"error\":\"REPLAY_OR_OUT_OF_ORDER_SEQ\"}");
        return;
      }
      g_has_seq = true;
      g_last_seq = static_cast<uint32_t>(seq);
      g_last_activity_ms = now;

      if (left == 0 && right == 0) {
        g_moving = false;
        g_target_l = 0;
        g_target_r = 0;
        g_applied_l = 0;
        g_applied_r = 0;
        g_last_reason = "ZERO_RELEASE";
        apply_outputs_locked();
      } else {
        g_target_l = left;
        g_target_r = right;
        g_moving = true;
        g_drive_deadline_ms = now + static_cast<uint32_t>(ttl);
        g_last_reason = "MANUAL_DRIVE";
        update_applied_locked(now);
      }
      String out = status_json_locked(false);
      xSemaphoreGive(g_mutex);
      send_json(200, out);
    }
  });

  g_server.on("/api/seq/start", HTTP_POST, []() {
    if (!require_token()) return;
    String body = g_server.arg("plain");
    char owner[33] = {0};
    char wire_buf[1024] = {0};
    int32_t epoch = 0, seq = 0, hb_ttl = DEFAULT_TTL_MS;
    if (!json_get_str(body, "owner", owner, sizeof(owner)) ||
        !json_get_int(body, "epoch", epoch) ||
        !json_get_int(body, "seq", seq) ||
        !json_get_str(body, "steps", wire_buf, sizeof(wire_buf))) {
      send_json(422, "{\"ok\":false,\"error\":\"INVALID_SEQ_PAYLOAD\"}");
      return;
    }
    if (body.indexOf("\"hb_ttl_ms\"") >= 0 && !json_get_int(body, "hb_ttl_ms", hb_ttl)) {
      send_json(422, "{\"ok\":false,\"error\":\"INVALID_HB_TTL\"}");
      return;
    }
    if (hb_ttl < 1 || hb_ttl > (int32_t)MAX_TTL_MS) {
      send_json(422, "{\"ok\":false,\"error\":\"HB_TTL_MUST_BE_1_TO_300\"}");
      return;
    }
    SeqStep parsed[MAX_SEQ_STEPS];
    int parsed_count = 0;
    if (!parse_seq_wire(String(wire_buf), parsed, parsed_count)) {
      send_json(422, "{\"ok\":false,\"error\":\"INVALID_SEQUENCE_SYNTAX_OR_LIMIT\"}");
      return;
    }
    if (xSemaphoreTake(g_mutex, portMAX_DELAY) == pdTRUE) {
      uint32_t now = millis();
      if (!g_pwm_ok || !g_armed) {
        xSemaphoreGive(g_mutex);
        send_json(409, "{\"ok\":false,\"error\":\"NOT_ARMED\"}");
        return;
      }
      if (g_seq_running || g_moving) {
        xSemaphoreGive(g_mutex);
        send_json(409, "{\"ok\":false,\"error\":\"BUSY\"}");
        return;
      }
      if (!const_time_eq(owner, g_owner_id) || static_cast<uint32_t>(epoch) != g_stop_epoch) {
        xSemaphoreGive(g_mutex);
        send_json(409, "{\"ok\":false,\"error\":\"STALE_OWNER_OR_EPOCH\"}");
        return;
      }
      if (seq <= 0 || (g_has_seq && static_cast<uint32_t>(seq) <= g_last_seq)) {
        xSemaphoreGive(g_mutex);
        send_json(409, "{\"ok\":false,\"error\":\"REPLAY_OR_OUT_OF_ORDER_SEQ\"}");
        return;
      }
      g_has_seq = true;
      g_last_seq = static_cast<uint32_t>(seq);
      g_last_activity_ms = now;
      for (int i = 0; i < parsed_count; ++i) g_seq_steps[i] = parsed[i];
      g_seq_count = parsed_count;
      g_seq_idx = 0;
      g_seq_running = true;
      g_seq_hb_deadline_ms = now + static_cast<uint32_t>(hb_ttl);
      begin_seq_step_locked(now);
      String out = status_json_locked(false);
      xSemaphoreGive(g_mutex);
      send_json(200, out);
    }
  });

  g_server.on("/api/seq/heartbeat", HTTP_POST, []() {
    if (!require_token()) return;
    String body = g_server.arg("plain");
    char owner[33] = {0};
    int32_t epoch = 0, seq = 0, hb_ttl = DEFAULT_TTL_MS;
    if (!json_get_str(body, "owner", owner, sizeof(owner)) ||
        !json_get_int(body, "epoch", epoch) ||
        !json_get_int(body, "seq", seq)) {
      send_json(422, "{\"ok\":false,\"error\":\"INVALID_HB_PAYLOAD\"}");
      return;
    }
    if (body.indexOf("\"hb_ttl_ms\"") >= 0 && !json_get_int(body, "hb_ttl_ms", hb_ttl)) {
      send_json(422, "{\"ok\":false,\"error\":\"INVALID_HB_TTL\"}");
      return;
    }
    if (hb_ttl < 1 || hb_ttl > (int32_t)MAX_TTL_MS) {
      send_json(422, "{\"ok\":false,\"error\":\"HB_TTL_MUST_BE_1_TO_300\"}");
      return;
    }
    if (xSemaphoreTake(g_mutex, portMAX_DELAY) == pdTRUE) {
      uint32_t now = millis();
      if (!g_seq_running || !g_armed) {
        String out = status_json_locked(false);
        xSemaphoreGive(g_mutex);
        send_json(200, out);
        return;
      }
      if (!const_time_eq(owner, g_owner_id) || static_cast<uint32_t>(epoch) != g_stop_epoch) {
        xSemaphoreGive(g_mutex);
        send_json(409, "{\"ok\":false,\"error\":\"STALE_OWNER_OR_EPOCH\"}");
        return;
      }
      if (seq <= 0 || (g_has_seq && static_cast<uint32_t>(seq) <= g_last_seq)) {
        xSemaphoreGive(g_mutex);
        send_json(409, "{\"ok\":false,\"error\":\"REPLAY_OR_OUT_OF_ORDER_SEQ\"}");
        return;
      }
      g_has_seq = true;
      g_last_seq = static_cast<uint32_t>(seq);
      g_last_activity_ms = now;
      // Refresh ONLY heartbeat watchdog — never extend reversing coast or step deadline.
      g_seq_hb_deadline_ms = now + static_cast<uint32_t>(hb_ttl);
      tick_sequence_locked(now);
      String out = status_json_locked(false);
      xSemaphoreGive(g_mutex);
      send_json(200, out);
    }
  });

  g_server.onNotFound([]() {
    send_json(404, "{\"ok\":false,\"error\":\"NOT_FOUND\"}");
  });
}

void setup() {
  // FIRST: force nSLEEP LOW and all motor inputs LOW before Serial or Wi-Fi.
  pinMode(PIN_SLEEP, OUTPUT);
  digitalWrite(PIN_SLEEP, LOW);
  pinMode(PIN_IN1, OUTPUT); digitalWrite(PIN_IN1, LOW);
  pinMode(PIN_IN2, OUTPUT); digitalWrite(PIN_IN2, LOW);
  pinMode(PIN_IN3, OUTPUT); digitalWrite(PIN_IN3, LOW);
  pinMode(PIN_IN4, OUTPUT); digitalWrite(PIN_IN4, LOW);

  bool ok1 = pwm_attach(PIN_IN1, CH_IN1);
  bool ok2 = pwm_attach(PIN_IN2, CH_IN2);
  bool ok3 = pwm_attach(PIN_IN3, CH_IN3);
  bool ok4 = pwm_attach(PIN_IN4, CH_IN4);
  g_pwm_ok = ok1 && ok2 && ok3 && ok4;

  g_mutex = xSemaphoreCreateMutex();
  if (!g_mutex || xTaskCreate(watchdog_task, "hauhis_wd", 4096, nullptr, 3, nullptr) != pdPASS) {
    digitalWrite(PIN_SLEEP, LOW);
    Serial.begin(115200);
    Serial.println("Watchdog unavailable. Motors locked.");
    for (;;) delay(1000);
  }

  Serial.begin(115200);
  delay(300);
  Serial.println("========================================");
  Serial.println("HAUHIS Manual Wi-Fi Controller (Standalone)");
  Serial.printf("PWM init: %s (%lu Hz, 8-bit)\n", g_pwm_ok ? "OK" : "FAILED (LOCKED)", (unsigned long)PWM_FREQ_HZ);
  Serial.printf("Access token configured: %s\n", is_token_configured() ? "YES" : "NO (locked)");
  Serial.println("Boot state: DISARMED, nSLEEP=LOW, PWM=[0,0,0,0]");
  Serial.println("Watchdog: independent FreeRTOS task (TTL <= 300 ms)");
  Serial.println("========================================");

  WiFi.mode(WIFI_STA);
  WiFi.setSleep(false);
  if (strcmp(HAUHIS_WIFI_SSID, "REPLACE_WITH_PHONE_HOTSPOT_SSID") == 0) {
    Serial.println("[INFO] Fill in WiFi credentials in secrets.h or the sketch.");
  } else {
    WiFi.begin(HAUHIS_WIFI_SSID, HAUHIS_WIFI_PASSWORD);
    Serial.print("Connecting to hotspot");
    uint32_t t0 = millis();
    while (WiFi.status() != WL_CONNECTED && millis() - t0 < 25000) {
      delay(400);
      Serial.print('.');
    }
    Serial.println();
    if (WiFi.status() == WL_CONNECTED) {
      g_wifi_was_connected = true;
      Serial.print("[READY] Open: http://");
      Serial.print(WiFi.localIP());
      Serial.println("/");
    } else {
      Serial.println("[WARN] Wi-Fi connection failed; outputs stay locked LOW.");
    }
  }

  register_routes();
  g_server.begin();
}

void loop() {
  g_server.handleClient();
  delay(2);
}
