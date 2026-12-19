"""C-A04: DEMO_RULES_V1 severity index, not an accident probability."""
class RiskAssessment:
    def evaluate(self, fusion):
        a = fusion['active']
        if any(x['severe'] for x in a): return 95,'CRITICAL'
        # roll and pitch are one IMU modality, not independent corroboration.
        modalities = {'imu' if x['sensor'] in ('roll_deg','pitch_deg','vibration_rms_g') else x['sensor'] for x in a}
        if len(modalities)>1: return 75,'WARNING'
        if a: return 40,'WATCH'
        return 0,'NORMAL'
