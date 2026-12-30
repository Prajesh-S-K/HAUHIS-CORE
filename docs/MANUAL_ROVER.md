# Rover V2 on a phone hotspot

Use the [ESP32 motion sketch](../firmware/hauhis_manual_wifi/hauhis_manual_wifi.ino). Skip flashing if timed sequences already work. For a new DevKit, copy `secrets.example.h` to the local `secrets.h` and set the network details and a strong device token. Use Arduino IDE with ESP32 Dev Module and core 3.3.11. Disconnect rover power before USB programming.

Connect the laptop and motion board to the same trusted private network. Get the motion board IP from its 115200 baud serial log or hotspot client list. Replace the example address below. Check it again after a reconnect. The camera has a different address.

## Launch from the repository root

Use Python 3.11+ and Node 22+. The first setup downloads dependencies. On subsequent starts omit `--setup`.

macOS or Linux

```sh
HAUHIS_MANUAL_ROVER_URL=http://192.168.43.5 python3 start.py --setup
```

Windows PowerShell

```powershell
$env:HAUHIS_MANUAL_ROVER_URL = "http://192.168.43.5"
py start.py --setup
```

Open [Rover operations](http://127.0.0.1:8000/#control) and follow the live rover link. The [controller](http://127.0.0.1:8000/rover-v2/) runs on the same server. Only this dedicated page commands the physical motors. The rest of the dashboard stays simulated. The gateway, camera and sensor nodes are optional. Telemetry, hardware and demo modes disable this bridge.

Use one control page at a time. HTTP on the hotspot is unencrypted. Keep this server local and never expose it to the internet. The bridge forwards the token from the page without saving it. A configured address does not prove the rover is reachable. Use Status before arming.

## Run a supervised sequence

Secure the chassis with wheels lifted. Confirm Reverse left checked and Reverse right unchecked. Enter the access token, paste the sequence, select Validate, review the wheel outputs, then ARM and Run once.

```text
F 100 500
WAIT 500
R 100 250
WAIT 500
F 100 500
STOP
```

F and B drive forward and backward. L and R pivot. Each takes PWM percent (0–100) and milliseconds (1–60000). WAIT takes milliseconds only. Use up to 24 steps and 120 seconds total. Reversals may add 150 ms coast time. Turning time cannot guarantee an angle or distance. Saved sequences stay in this browser for this site.

Keep this tab foregrounded. STOP, Escape, Space or loss of supervision cancels the run. The ESP32 enforces its own heartbeat timeout. Re-arm manually for each run. Do not operate unattended. To disable the live page, stop the server, clear HAUHIS_MANUAL_ROVER_URL and restart.
