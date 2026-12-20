# HAUHIS Rover v1.2 — Route Format & Website Alignment

## 1. Instruction Grammar (`route_parser.h`)

Routes are plain ASCII text stored onboard in ESP32 NVS (`Preferences` namespace `hauhis_r1`, key `route_v1`) so they **survive power cycling**.

- **Delimiters:** newline (`\n`), semicolon (`;`), comma (`,`), spaces, or tabs.
- **Comments:** `#` through end of line (ignored).
- **Case sensitivity:** case-insensitive (`f3`, `F3`, `stop`, `STOP`).
- **Limits:** max `32` steps, max `255` characters text buffer.
- **Termination:** **MUST** end with `STOP`. No instructions allowed after `STOP`.

| Instruction | Meaning | Valid Range | Execution Model |
|---|---|---|---|
| `F<N>` | Move forward `N × 10 cm` | `N = 1..99` (`F0` rejected) | Timed (`baseStartMs + N × msPer10cm`) + gyro heading correction + HC-SR04 obstacle stop |
| `L` | Turn left `90°` (CCW) | — | Gyro-assisted (`leftTurnDeg`, default `90°`) with slowdown window & timeout |
| `R` | Turn right `90°` (CW) | — | Gyro-assisted (`rightTurnDeg`, default `90°`) with slowdown window & timeout |
| `U` / `U180` | U-turn `180°` (CW) | — | Gyro-assisted (`2 × rightTurnDeg`) with extended timeout (`8 s`) |
| `STOP` | Finish route permanently | Required last token | Motors disabled, latches `STATE_DONE` until deliberate button clear/start |

---

## 2. Inverted-L example

The compiled default is `F3;STOP`. The following example adds a right turn and a second leg.

```text
F3
R
F2
STOP
```

Expected motion (`50 cm` total forward, `1` right turn):
1. Move forward **`30 cm`** (`F3`).
2. Pause `250 ms` (settle).
3. Turn right **`90°`** (`R`).
4. Pause `250 ms` (settle).
5. Move forward **`20 cm`** (`F2`).
6. Stop permanently (`STOP` → `STATE_DONE`).

---

## 3. Compatibility with HAUHIS Website Grid Planner

Planner source in this repository:
- `docs/GRID_ROUTES.md`
- `frontend/src/lib/grid-routes.js`

| Website (`grid-routes.js`) Output | Standalone Rover Instruction | Exact Match |
|---|---|---|
| `CELL_SIZE_CM = 10` | `GRID_CELL_CM = 10.0f` | Identical `10 cm` per grid block |
| `{ type: 'move', cells: n, lengthCm: n*10 }` | `F<n>` | Direct 1:1 mapping |
| `{ type: 'turn', direction: 'LEFT', degrees: 90 }` | `L` | Direct 1:1 mapping |
| `{ type: 'turn', direction: 'RIGHT', degrees: 90 }` | `R` | Direct 1:1 mapping |
| `{ type: 'turn', direction: 'U_TURN', degrees: 180 }` | `U` | Direct 1:1 mapping |
| End of `steps[]` | `STOP` | Explicit terminator |
| `distance_cm <= 25` (`checkRoverSafetyBlock`) | `obstacleStopCm = 25.0f` | Identical obstacle stop threshold |

### Example Conversion (for Future Website Integration)
The website's built-in inverted-L example (`createExampleMap()` in `grid-routes.js`: `(2,5) N → (2,2) → N01 (4,2)`) emits:
1. `Forward 30 cm` (`cells: 3`) → `F3`
2. `Turn right 90°` → `R`
3. `Forward 20 cm` (`cells: 2`) → `F2`
4. End → `STOP`

Serialized for serial `SETROUTE`:
```text
SETROUTE F3;R;F2;STOP
```

The demo panel sends its assigned route over Wi-Fi. The onboard route is a separate setting.

---

## 4. Rejected / Invalid Route Examples
The parser explicitly rejects malformed inputs before modifying NVS:
- Empty text → `Empty route`
- Missing `STOP` → `Route must end with STOP`
- Tokens after `STOP` → `Unexpected token after STOP`
- `F0`, `F-2`, `F100`, `Fabc` → `F0 not allowed` / `Invalid F<N> distance` / `F<N> exceeds 99 blocks`
- Unknown opcode (`X`, `LEFT`, `M3`) → `Unknown route token`
- `> 32` steps → `Too many route steps`
