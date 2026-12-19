"""C-A05: evidence confidence remains independent of severity."""
class ConfidenceExplainability:
    def evaluate(self, fusion, health):
        a = fusion['active']
        reasons = [f"{x['device']}: {'Severe' if x['severe'] else 'Persistent'} {x['sensor']} departure ({x['ratio']} × demo threshold)" for x in a]
        if fusion['nearby_pairs']: reasons.append('Neighbouring node evidence within configured distance and time window')
        if fusion['conflicting_devices']: reasons.append('Non-supporting healthy nodes: '+', '.join(fusion['conflicting_devices']))
        if health != 'OK': reasons.append('Evidence unavailable or stale; last hazard remains latched')
        if not reasons: reasons = ['No sustained departure in available observations']
        score = min(95, 30+min(len(a),3)*10+20*bool(fusion['nearby_pairs'])+10*any(x['persistent'] for x in a)) if a else (80 if health=='OK' else 20)
        if fusion['conflicting_devices']: score -= 10
        if health != 'OK': score = min(score,25)
        return max(0,score),reasons
