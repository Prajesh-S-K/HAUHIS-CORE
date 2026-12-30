"""Local, opt-in bridge to the ESP32 manual Wi-Fi sketch."""
from ipaddress import IPv4Address, IPv4Network
from urllib.parse import urlsplit

import httpx
from fastapi import HTTPException, Request
from fastapi.responses import HTMLResponse, JSONResponse, Response

from .config import ROOT

POSTS = {"arm", "drive", "stop", "seq/start", "seq/heartbeat"}


def target(value):
    url = urlsplit(value)
    ip = IPv4Address(url.hostname or "")
    if value not in (f"http://{ip}", f"http://{ip}/") or not any(
        ip in IPv4Network(net) for net in ("10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16")
    ):
        raise ValueError("Use http:// followed by the rover's private IPv4 address")
    return f"http://{ip}"


def controller_page():
    # Use only the static page, never the sketch's configuration or device data.
    sketch = ROOT / "firmware/hauhis_manual_wifi/hauhis_manual_wifi.ino"
    html = sketch.read_text(encoding="utf-8").split('R"rawliteral(', 1)[1].split(')rawliteral"', 1)[0]
    return html.replace("fetch('/api/", "fetch('/rover-v2/api/").replace(
        "<body>", '<body><nav><a style="color:inherit" href="/#control">← HAUHIS dashboard</a>'
        ' · LIVE HARDWARE · Hotspot</nav>'
    )


def local(request):
    return (request.client and request.client.host in {"127.0.0.1", "::1"}
            and request.url.hostname in {"localhost", "127.0.0.1", "::1"})


def install(app, value, transport=None):
    base = target(value) if value else None

    @app.get("/api/v1/manual-rover/config")
    async def config(request: Request):
        return {"enabled": bool(base and local(request))}

    if not base:
        return
    html = controller_page()

    @app.get("/rover-v2/")
    async def page(request: Request):
        if not local(request):
            raise HTTPException(403)
        return HTMLResponse(html, headers={"X-Frame-Options": "DENY",
            "Content-Security-Policy": "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'"})

    @app.api_route("/rover-v2/api/{action:path}", methods=["GET", "POST"])
    async def relay(action: str, request: Request):
        if not local(request):
            raise HTTPException(403)
        if request.method == "POST":
            if action not in POSTS:
                raise HTTPException(404)
            if request.headers.get("origin") != str(request.base_url).rstrip("/"):
                raise HTTPException(403)
            if request.headers.get("content-type", "").split(";")[0] != "application/json":
                raise HTTPException(415)
        elif action != "status":
            raise HTTPException(404)
        headers = {"Content-Type": "application/json"}
        if action != "stop":
            token = request.headers.get("x-access-token", "")
            if not token or not token.isascii():
                raise HTTPException(401)
            headers["X-Access-Token"] = token
        body = await request.body()
        if len(body) > 8192:
            raise HTTPException(413)
        try:
            async with httpx.AsyncClient(transport=transport, trust_env=False, timeout=0.25) as client:
                result = await client.request(request.method, f"{base}/api/{action}",
                                              headers=headers, content=body)
            if 300 <= result.status_code < 400:
                raise ValueError("Unexpected redirect")
            result.json()
            return Response(result.content, result.status_code, media_type="application/json")
        except (ValueError, httpx.HTTPError):
            return JSONResponse({"ok": False, "error": "ROVER_UNAVAILABLE"}, status_code=502)
