# Submission verification

[Overview](../README.md) · [Team demonstration log](../FINAL_TASK04_REPORT.md) · [Wireless setup](../DEMO_SETUP.md)

## Evidence and scope

| Check on the submitted source | Result | Scope |
|---|---|---|
| Python 3.14.6, pytest | 68 passed | Backend behavior including mocked S3 packets and E1 HTTP responses. One Starlette test-client deprecation warning. |
| Node 24.21.0, Vitest | 65 passed in six files | Frontend regression suite. |
| Vite | Production build passed | Dashboard assets generated locally. |
| C++17 host tests | Six groups passed | Route parsing, including malformed instructions. |
| Arduino CLI, ESP32 core 3.3.11 | Build passed | Generic ESP32 target. 1,122,355 bytes program, 52,292 bytes global data. No upload. |

The team separately reported a build with ESP32 core 4.0.0 and a physical run. The software checks above did not repeat the hardware test. The [report](../FINAL_TASK04_REPORT.md) records IDs, times and controller settings. The raw SQLite database and video are outside this distribution. Earlier UI and bench notes describe previous milestones.

## Run the checks

First run the launcher with `--setup` and stop it after the dashboard opens. From the repository root on macOS or Linux run

```sh
.venv/bin/python -m pytest tests -q
npm --prefix frontend test
npm --prefix frontend run build
c++ -std=c++17 -Wall -Wextra -Werror firmware/HAUHIS_Rover_v1_2/tests/test_route_parser.cpp -o /tmp/hauhis-parser
/tmp/hauhis-parser
```

On Windows use `.venv\\Scripts\\python.exe` and `npm.cmd`. The C++ tests need a host compiler. A focused check for reviewers without hardware is

```sh
.venv/bin/python -m pytest tests/test_demo_dispatch.py -q
```

The [test](../tests/test_demo_dispatch.py) supplies artificial time and packets, checks the dispatch count, reports completion and checks reset and read-only behavior. A passing test cannot measure chassis position.

## Rover build

Open the [sketch](../firmware/HAUHIS_Rover_v1_2/HAUHIS_Rover_v1_2.ino) in Arduino IDE with all adjacent headers present. Install Espressif's ESP32 board support and the Adafruit MPU6050, BusIO and Unified Sensor libraries. Headers are required even when the physical sensor is absent. The equivalent compile-only CLI sequence for the locally checked target is

```sh
arduino-cli core update-index
arduino-cli core install esp32:esp32@3.3.11
arduino-cli lib install "Adafruit MPU6050@2.2.9"
arduino-cli compile --warnings all --fqbn esp32:esp32:esp32 firmware/HAUHIS_Rover_v1_2
```

The build used BusIO 1.17.4 and Unified Sensor 1.1.15. Before any hardware run, check [power, isolation, wiring and stop conditions](../DEMO_SETUP.md#before-the-run).

## Interpreting the demonstration

- A node with a frozen packet counter can be offline while its gateway still responds. That distinction allows the operator to investigate a single point of failure.
- A dispatch acknowledgement means E1 accepted the command. Completion means the timed program ended. No external position reference verified arrival.
- The controller tracks a dispatch per outage episode. A reset clears that state. Restore both nodes before rearming.
- The largest remaining validation tasks are measured travel and turn error, independent power qualification and obstacle sensing. No claim of underground deployment readiness is made.
