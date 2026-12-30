# HAUHIS · Hybrid Autonomous Underground Hazard Intelligence System

**Vishwakarma Awards 2026–27 · Stage 3**
[Demo results](#what-the-team-demonstrated) · [Run locally](#run-the-dashboard) · [Hardware setup](DEMO_SETUP.md) · [Verification](docs/VERIFICATION.md) · [Rover source](firmware/HAUHIS_Rover_v1_2)

When a sensor node stops reporting, an underground operator loses visibility into that area. HAUHIS shows which node went silent and can send a small rover along a route prepared for that location. A missing reading signals a monitoring gap. It cannot establish that an area is safe or that a hazard has occurred.

The prototype combines two stationary nodes, an ESP32-S3 Wi-Fi gateway, a local dashboard and a four-wheel ESP32 rover. The operator reviews the route and arms the system. The backend watches for a previously seen node going offline and sends a route to the rover over the local network.

**Rover V2** · [Drive manually or run supervised timed sequences over a hotspot](docs/MANUAL_ROVER.md) from Rover operations. This local option is disabled by default.

## What the team demonstrated

During the recorded trial, the team disconnected **N01** while **N02** continued reporting. The dashboard issued the route `F3;STOP` over Wi-Fi. E1 acknowledged the command, ran the timed movement and reported completion.

| Recorded observation | What it establishes |
|---|---|
| Three automatic N01 dispatches reached `COMPLETED` | The system reacted to a real loss of node updates. |
| 17 acknowledged dispatches overall, including the three automatic runs | The team reported no failed dispatches or duplicates after reconnection in this session. |
| A separate `F3;R;F2;STOP` run completed in 5.6 seconds | E1 executed a sequence with a turn. The planned travel was 50 cm. |
| Remote stop produced `FAULT/REMOTE_STOP` | The controller recorded a latched stop. |

[Read the field report with dispatch IDs and timings](FINAL_TASK04_REPORT.md) · [See the demonstration sequence](DEMO_SETUP.md#demonstration-sequence)

**What completion means.** The rover finished the programmed steps. Its position was estimated from time. The final run used USB on E1 and wireless commands. Wheel encoders, onboard gyro and ultrasonic sensing were absent. The team did not verify endpoint accuracy or battery-only operation. This is a supervised laboratory prototype.

## Run the dashboard

Reviewers can explore the simulator without electronics. Install [Python 3.11+](https://www.python.org/downloads/) and [Node.js 22+ with npm](https://nodejs.org/). The first launch needs internet for dependencies.

```sh
git clone https://github.com/Prajesh-S-K/HAUHIS-CORE.git
cd HAUHIS-CORE
python3 start.py
```

On Windows use `py start.py` for the last line. Open [the local dashboard](http://127.0.0.1:8000), choose **Overview → Open planner**, choose **Load example** or draw connected cells, set the rover heading and place a node. Preview the route and try the offline drill. Stop the server with Ctrl+C.

![Simulator overview showing the connections menu, route planner, zone map and condition panel](docs/simulator.png)

*Simulator view. The field results above come from the team’s hardware report.*

| Launch from repository root | Data source | Rover behavior |
|---|---|---|
| `python3 start.py` | Local simulator | Virtual only |
| `python3 start.py --telemetry` | ESP32-S3 HTTP feeds | Read-only monitoring |
| `python3 start.py --demo` | ESP32-S3 and E1 | Physical commands possible. Read the [bench guide](DEMO_SETUP.md) first. |

## How the demonstration works

```mermaid
flowchart LR
  N1["N01"] --> G["ESP32-S3 gateway"]
  N2["N02"] --> G
  G -->|Latest packets| B["FastAPI on laptop"]
  B <-->|State and operator actions| U["React dashboard"]
  B -->|Audit events| D[("SQLite")]
  B -->|Route, ping, stop| R["E1 rover"]
  R -->|Acknowledgement and heartbeat| B
  R --> M["Two DRV8833 drivers and four motors"]
```

The browser planner searches connected cells on a 10 × 8 grid. Each edge represents 10 cm. The demo panel uses a separately configured route for each node. The operator must align the chassis with the assumed start and heading. The software does not locate the rover from the Wi-Fi signal.

## Explore the submission

| Area | Entry point |
|---|---|
| Dashboard and simulator | [Operator manual](OPERATOR.md) · [React source](frontend/src) |
| Node polling and offline decisions | [Telemetry adapter](backend/live_telemetry.py) · [Dispatch controller](backend/rover_demo.py) |
| Planning and physical execution | [Grid planner](docs/GRID_ROUTES.md) · [Route grammar](firmware/HAUHIS_Rover_v1_2/ROUTE_FORMAT.md) · [ESP32 sketch](firmware/HAUHIS_Rover_v1_2/HAUHIS_Rover_v1_2.ino) |
| Hardware and integration | [Motor pin map](firmware/HAUHIS_Rover_v1_2/PINMAP.md) · [Wireless API](firmware/HAUHIS_Rover_v1_2/NETWORK_CONFIG.md) · [Gateway data contract](docs/PROTOCOL.md) |
| Reproduction | [Verification guide](docs/VERIFICATION.md) · [Integration tests](tests/test_demo_dispatch.py) · [Third-party notices](frontend/THIRD_PARTY_NOTICES.md) |

The repository contains the dashboard, backend, simulator and rover firmware. The fixed-node and gateway firmware are external dependencies for live operation. The simulator’s risk scores, incident workflows and camera features are separate from the demonstrated node-loss response.
