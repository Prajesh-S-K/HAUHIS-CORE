import os
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DEFAULT_RULES = {
    'baseline': {'gas_deviation_pct': 0, 'temperature_c': 25, 'humidity_pct': 50,
                 'roll_deg': 0, 'pitch_deg': 0, 'vibration_rms_g': 0, 'displacement_pct': 18},
    'delta': {'gas_deviation_pct': 30, 'temperature_c': 12, 'humidity_pct': 30,
              'roll_deg': 5, 'pitch_deg': 5, 'vibration_rms_g': .15, 'displacement_pct': 15},
    'severe_multiplier': 3, 'persistence_s': 2, 'min_samples': 3,
    'correlation_s': 5, 'nearby_m': 3, 'stale_s': 3, 'offline_s': 10,
    'nodes': {'N01': {'zone_id': 'ZONE_A', 'x': 2, 'y': 2},
              'N02': {'zone_id': 'ZONE_A', 'x': 4, 'y': 2}},
}
# Timed demonstration course. These are NOT localized coordinates or verified odometry.
ROUTES = {'ROUTE_A': {'zone_id': 'ZONE_A', 'max_duration_s': 8,
    'segments': [{'direction': 'FORWARD', 'speed_pct': 20, 'duration_ms': 1000},
                 {'direction': 'STOP', 'speed_pct': 0, 'duration_ms': 500}],
    'localization': 'UNVERIFIED_TIMED_DEMO'}}

class Settings:
    def __init__(self, mode=None, data_dir=None, gateway_url=None):
        self.mode = mode or os.getenv('HAUHIS_MODE', 'simulator')
        if self.mode not in ('simulator', 'hardware', 'telemetry', 'demo'):
            raise ValueError('HAUHIS_MODE must be simulator, hardware, telemetry, or demo')
        self.data_dir = Path(data_dir or os.getenv('HAUHIS_DATA_DIR', str(ROOT / 'data' / self.mode)))
        default_gw = 'http://192.168.4.1' if self.mode in ('telemetry', 'demo') else 'http://192.168.4.1:80'
        self.gateway_url = gateway_url or os.getenv('HAUHIS_GATEWAY_URL', default_gw)
        self.rover_url = os.getenv('HAUHIS_ROVER_URL', '')
        self.gateway_token = os.getenv('HAUHIS_GATEWAY_TOKEN', '')
        self.operator_key = os.getenv('HAUHIS_OPERATOR_KEY', '')
        self.camera_key = os.getenv('HAUHIS_CAMERA_KEY', '')
        self.hardware_enabled = os.getenv('HAUHIS_ENABLE_HARDWARE') == 'YES'
        if self.mode == 'hardware' and not (self.hardware_enabled and self.gateway_token and self.operator_key and self.camera_key):
            raise ValueError('Hardware needs explicit enable and gateway/operator/camera keys; see README')
