# Reproducing the N01 outage demonstration

[Project overview](README.md) · [Field observations](FINAL_TASK04_REPORT.md) · [Build and test record](docs/VERIFICATION.md)

This guide follows the actual N01 test. The reviewer-only path is **simulator → Overview → Open planner → Load example**. It works without a rover. The physical test below uses a separate control panel.

## Equipment and roles

| Component | Role in this run |
|---|---|
| N01 and N02 | Fixed nodes with independent packet counters. N01 is disconnected while N02 stays live. |
| G01 | ESP32-S3 running the team's gateway firmware. Provides local Wi-Fi and the latest packet for each node. |
| Laptop | Runs FastAPI, SQLite and the React dashboard on port 8000. |
| E1 / R01 | ESP32 running [v1.2](firmware/HAUHIS_Rover_v1_2). Receives HTTP commands and sends status reports. |
| Drive train | Two DRV8833 boards, four geared motors and a separately controllable motor supply. [Wiring and pin assignments](firmware/HAUHIS_Rover_v1_2/PINMAP.md). |

The two fixed-node sketches and S3 firmware were not included in the submission packages. Existing compatible hardware must implement the [S3 telemetry contract](docs/PROTOCOL.md#read-only-esp32-s3-telemetry-mode-hauhis_modetelemetry). For a software-only check of the dispatch sequence, run the [mock integration test](docs/VERIFICATION.md).

## Before the run

1. Install the dashboard with internet available. From the repository root run `python3 start.py --setup` or Windows `py start.py --setup`. Verify the simulator opens, then stop it with Ctrl+C.
2. Build the [E1 sketch](docs/VERIFICATION.md#rover-build) for the correct board. Have the operator check the wheel orientation and wiring before loading it with motor power isolated. Keep the chassis secured with wheels clear during the initial checks. The field report notes an intermittent rear-left motor contact. Resolve this before testing.
3. Use an isolated, trusted lab network. Demo mode listens on all interfaces and the rover accepts local HTTP commands without user authentication. Do not expose these services to the internet. Keep an independent motor cutoff within reach. A browser stop relies on the network.
4. The recorded setup had no wired rover sonar or gyro. It cannot be relied on to detect obstacles. Use a clear, supervised test area. Verify supply regulation, protection, motor cutoff and stop behavior before any floor run. Never infer battery readiness from the USB-connected test.

## Connect the system

1. Start G01, N01 and N02. Connect the laptop to the gateway access point. The test AP supported four clients, so leave space for both nodes, laptop and E1. The laptop and E1 must be able to reach each other.
2. Check `http://192.168.4.1/latest/N01` and `http://192.168.4.1/latest/N02` twice. Confirm the matching node IDs and advancing packet counters. Override `HAUHIS_GATEWAY_URL` before launch if the gateway address differs.
3. Run **`python3 start.py --demo`** or **`py start.py --demo`**. The launcher chooses its mode from command-line flags. Without a flag it starts the simulator. Open [Overview](http://127.0.0.1:8000/#overview).
4. Find the laptop's Wi-Fi IPv4 address. In E1's serial monitor at 115200 baud with newline termination, replace the placeholders below locally. The settings persist in NVS. Do not publish a transcript containing credentials.

```text
SET wifi_ssid <gateway-network>
SET wifi_pass <gateway-password>
SET backend_url http://<laptop-wifi-ip>:8000
WIFI
STATUS
```

5. Verify E1 appears as connected and idle, the gateway is reachable and both nodes have fresh packets. E1 posts heartbeats to the laptop. The backend contacts E1 on port 80. See the [wireless protocol](firmware/HAUHIS_Rover_v1_2/NETWORK_CONFIG.md).

## Demonstration sequence

| Step | Operator action | Expected observation |
|---|---|---|
| Baseline | Show both packet counters advancing, the gateway online and E1 idle. | The system starts disarmed. |
| Prepare | In the dispatch panel select N01. Review and save `F3;STOP`. Check both nodes' assigned paths before arming. | Three 10 cm grid steps correspond to a nominal 30 cm straight run. |
| Arm | Align the rover toward the marked target, clear the area and choose **Arm Demo**. | The system waits for a qualifying outage. Avoid manual dispatch and immediate-run presets during this test. |
| Trigger | Disconnect only N01. Keep G01 and N02 running. | An unchanged packet ages past the 3 s stale and 10 s offline thresholds. Confirm N02 continues updating. |
| Observe | Record the dispatch ID, trigger and status. | `AUTO_NODE_OFFLINE` → acknowledgement → running → completed. The rover stops and the controller disarms on completion. |
| Recover | Restore N01. Confirm fresh packets and no repeat dispatch. | Check the event record before resetting. Wait for an idle heartbeat and both nodes to recover before a new arm. |

**Important behavior.** A reachable gateway, a previously seen offline node and a fresh rover heartbeat can qualify for automatic dispatch while armed. Selecting a target edits its route. It does not limit automatic monitoring to that target. N02 freshness is an operator check in this scenario. Do not arm with an existing outage. The grid preview and demo route field are independent.

**Stopping.** Use the independent cutoff for unexpected motion. The demo panel also offers **Emergency Stop**. Disarming prevents further dispatch and should not be used to stop an active run. E1 has a remote communication watchdog with a 4.5 second default. Do not depend on it for immediate stopping.

## Troubleshooting

| Symptom | Check |
|---|---|
| Simulator appears | Stop the previous process on port 8000 and restart with `--demo`. |
| Gateway reachable, node offline | Compare packet counters and expected IDs. Check node power and gateway reception. |
| E1 missing | Confirm the four-client limit, laptop IP, reachability of port 8000 and the saved backend URL. Use the laptop's LAN address on E1. |
| Cannot rearm | Check the stop latch, restore both nodes, reset and wait for the next idle heartbeat. |
| Rover runs but endpoint differs | Time, wheel slip and power affect travel. Record measured errors using the [calibration worksheet](firmware/HAUHIS_Rover_v1_2/CALIBRATION.md). |

For a recording, keep the dashboard and physical rover visible together. Capture both counters, the disconnect, the automatic dispatch ID, the actual stop and reconnection. Keep credentials and personal information out of frame.
