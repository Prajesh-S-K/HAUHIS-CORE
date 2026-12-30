import httpx
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from backend.manual_rover import install, target, POSTS

HOST = "http://127.0.0.1:8000"
IP = "http://192.168.43.5"
ROOT = "/rover-v2/"
CONFIG = "/api/v1/manual-rover/config"


def client(url=IP, handler=None):
    app = FastAPI()
    install(app, url, httpx.MockTransport(handler))
    return TestClient(app, base_url=HOST, client=("127.0.0.1", 1234))


def test_disabled():
    c = client(None)
    assert c.get(CONFIG).json() == {"enabled": False}
    assert c.get(ROOT).status_code == 404


@pytest.mark.parametrize("url", ["http://example.com", "http://127.0.0.1", "http://8.8.8.8",
                                 IP + "/path", IP + ":444", IP + "?redirect", "https://192.168.1.1"])
def test_bad_target(url):
    with pytest.raises(ValueError):
        target(url)


def test_bridge():
    seen = []
    def capture(request):
        seen.append(request)
        return httpx.Response(200, json={"ok": True})

    c = client(handler=capture)
    assert c.get(CONFIG).json()["enabled"]
    page = c.get(ROOT).text
    assert "Reverse left" in page and "Run once" in page
    assert "fetch('/api/" not in page
    for action in sorted(POSTS | {"status"}):
        path = ROOT + "api/" + action
        assert path in page
        headers = {"Origin": HOST, "Authorization": "do-not-forward"}
        if action != "stop":
            headers["X-Access-Token"] = "example"
        if action == "status":
            r = c.get(path, headers=headers)
        else:
            r = c.post(path, headers=headers, json={"seq": 3})
            assert seen[-1].content == r.request.content
        assert r.json() == {"ok": True}
        assert str(seen[-1].url) == IP + "/api/" + action
        assert "authorization" not in seen[-1].headers
        assert seen[-1].headers.get("x-access-token") == headers.get("X-Access-Token")


def test_refusals():
    c = client()
    assert c.get(ROOT, headers={"host": "invalid.example"}).status_code == 403
    assert c.post(ROOT + "api/stop", json={}).status_code == 403
    assert c.post(ROOT + "api/arm", headers={"origin": HOST}, json={}).status_code == 401
    assert c.get(ROOT + "api/drive").status_code == 404
    assert c.post(ROOT + "api/reset").status_code == 404


def test_unreachable():
    def timeout(request):
        raise httpx.ReadTimeout("offline")
    c = client(handler=timeout)
    assert c.post(ROOT + "api/stop", headers={"origin": HOST}, json={}).status_code == 502
