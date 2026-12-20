# ESP32-S3 field test

Open a fresh checkout in Antigravity. The tester needs a computer with Wi-Fi, a browser, the gateway running its existing firmware and both nodes. Keep rover motor power disconnected. This test uses HTTP only. No firmware flash, serial driver, Arduino IDE or PlatformIO is required.

```sh
git clone --branch test/s3-telemetry --single-branch https://github.com/Prajesh-S-K/HAUHIS-CORE.git HAUHIS-S3-test
cd HAUHIS-S3-test
git rev-parse HEAD
```

## Paste into Antigravity

> Run this guide in batches. Check the tools below, run setup and tests, and ask me when a physical action is needed. Use your terminal and browser if available. Give me manual checks for any inaccessible browser or hardware step. Keep the checkout unchanged and write only the local report under data. Never send hardware commands, flash firmware, push, change network settings or include credentials in logs. Record actual failures even if later steps are blocked. Return the report for review before making fixes.

## While online

Check [Git](https://git-scm.com/downloads), [Python 3.11+](https://www.python.org/downloads/) with pip and venv, and [Node.js 22+ with npm](https://nodejs.org/). Use official installers for missing tools. Record versions. On Windows use PowerShell. Open a fresh terminal after installing.

| From repository root | Windows | macOS or Linux |
|---|---|---|
| Install locked dependencies, build and start simulator | `py start.py --setup` | `python3 start.py --setup` |
| Backend tests after stopping simulator | `.venv\Scripts\python.exe -m pytest tests -q` | `.venv/bin/python -m pytest tests -q` |
| Frontend tests | `npm --prefix frontend test` | `npm --prefix frontend test` |
| Start live test after switching Wi-Fi | `py start.py --telemetry` | `python3 start.py --telemetry` |

Verify [overview](http://127.0.0.1:8000/#overview) shows simulator, Connections and planner. Stop your server with Ctrl+C before tests. Baseline is 66 backend and 65 frontend passes. Save these instructions locally before switching networks. If Antigravity loses internet, run the last row manually and collect results for it to review when back online.

## With gateway Wi-Fi connected

1. Open [N01](http://192.168.4.1/latest/N01) and [N02](http://192.168.4.1/latest/N02) twice a few seconds apart. Record status, sanitized JSON and whether packet numbers change. Expect NODE_01 and NODE_02 respectively. Capture any mismatch. See [protocol](PROTOCOL.md).
2. Start live mode using the last row. Refresh the overview and check [state](http://127.0.0.1:8000/api/v1/state) for telemetry mode. Confirm LIVE S3 READ ONLY, gateway status, independent node freshness and unavailable rover. Verify disabled controls visually. Never issue commands.
3. Compare matching packets with Devices & sensors for temperature, humidity, raw MQ-2, potentiometer, acceleration and gyro axes. Check validity flags and history. Mark missing fields explicitly.
4. If the operator can pause one node safely, leave the gateway and other node running. Record status after 4 and 12 seconds without new packets. Expect stale then offline while the other node updates. Resume and time recovery. Repeat for the other node if possible. Mark untested steps blocked. Stop the server.
5. Return the report privately to the project owner. Keep personal details, passwords and tokens out of screenshots and logs.

## Report template

Save as `data/S3-REPORT.md`. Include evidence even for partial runs.

- Date, OS, commit, Git, Python, Node and npm versions
- Setup, build and test counts with first error if any
- Gateway address and firmware version if known
- N01 and N02 HTTP results, sanitized packet examples, compared values and packet numbers
- Dashboard screenshot, gateway status, node drop and recovery times
- PASS, FAIL or BLOCKED for each check with a reason
- For each failure give steps, expected behavior, actual behavior, exact error, evidence and suggested fix. Label guesses separately.
