"""Read frozen reports without rerunning acceptance or changing its receipts."""
import hashlib
import json
import statistics
import sys
from datetime import datetime
from pathlib import Path

benchmark = Path(sys.argv[1]).resolve()
read = lambda path: json.loads(Path(path).read_text())
data = read(benchmark)
batch = read(Path(data['batch']) / 'Batch.json')
requests = {row['output']: row for row in batch['requests']}
sample_file = benchmark.parent / 'Resource-samples.ndjson'
samples = [json.loads(line) for line in sample_file.read_text().splitlines()] if sample_file.exists() else []
rows, identities = [], {}
seconds = lambda start, end: (datetime.fromisoformat(end) - datetime.fromisoformat(start)).total_seconds()
for trial in data['trials']:
    if not trial.get('passed'):
        continue
    report = read(trial['report'])
    assert hashlib.sha256(Path(data['candidate']['path']).read_bytes()).hexdigest() == data['candidate']['sha256']
    assert report['candidate']['sha256'] == data['candidate']['sha256']
    assert sorted(row['id'] for row in report['cases']) == sorted(data['coverage'])
    assert all(row['status'] == 'passed' for row in report['cases'])
    context = report['executionContext']
    assert context['windowsJobs'] == trial['jobs']
    assert {key: context['budget'][key] for key in ['cpu', 'memory', 'startup']} == {'cpu': 2, 'memory': 16, 'startup': 2}
    request = requests[trial['directory']]
    row = {'name': trial['name'], 'jobs': trial['jobs'], 'warmup': trial['warmup'],
           'clientSeconds': trial['wallMs'] / 1000,
           'queueSeconds': request['queueWaitMs'] / 1000,
           'executionSeconds': seconds(request['startedAt'], request['finishedAt']),
           'comparable': trial['power']['performanceComparable'], 'cases': []}
    for case in report['cases']:
        actual = read(case['evidence'])
        assert actual.get('hostExits') and all(exit['code'] in [0, 130] and not exit['signal'] and not exit['forced'] and exit['portReleased'] for exit in actual['hostExits']), 'Host cleanup changed'
        identity = {'checks': actual['checks'], 'version': actual['version'],
                    'resolvedVersions': actual.get('resolvedVersions'), 'candidate': actual['archiveSha256']}
        if case['id'] in identities:
            assert identity == identities[case['id']], 'Coverage or host changed: ' + case['id']
        identities[case['id']] = identity
        row['cases'].append({'id': case['id'], 'seconds': actual['timing']['durationMs'] / 1000,
                             'assertions': len(actual['checks']), 'confirmedExits': len(actual.get('hostExits', [])),
                             'phasesSeconds': {name: sum(phase['durationMs'] for phase in actual['timing']['phases'] if phase['name'] == name) / 1000 for name in sorted({phase['name'] for phase in actual['timing']['phases']})},
                             'evidence': case['evidence'], 'sha256': hashlib.sha256(Path(case['evidence']).read_bytes()).hexdigest()})
    inputs = [environment['inputs']['scriptDigest'] for environment in report['environment'] if 'inputs' in environment]
    assert inputs and len(set(inputs)) == 1
    if 'scripts' in identities:
        assert identities['scripts'] == inputs[0], 'Guest executable scripts changed'
    identities['scripts'] = inputs[0]
    events = [json.loads(line) for line in (Path(trial['directory']) / 'win32/Host-schedule.ndjson').read_text().splitlines()]
    active, peak = set(), 0
    for event in events:
        if event['state'] == 'started':
            active.add(event['id'])
            peak = max(peak, len(active))
        if event['state'] in ['passed', 'failed']:
            active.remove(event['id'])
    assert not active
    row['peakDispatchedCases'] = peak
    load = [sample['load'][0] for sample in samples if sample['trial'] == trial['name']]
    row['hostLoad1m'] = {'samples': len(load), 'min': min(load), 'max': max(load), 'median': statistics.median(load)} if load else None
    rows.append(row)
measured = [row for row in rows if not row['warmup'] and row['comparable']]
summary = {'complete': bool(data.get('finishedAt')) and len(measured) == 6,
           'candidate': data['candidate'], 'coverage': data['coverage'], 'budget': data['budget'],
           'order': data['order'], 'trials': rows, 'groups': {}}
for jobs in [1, 2]:
    values = [row['executionSeconds'] for row in measured if row['jobs'] == jobs]
    if values:
        summary['groups'][str(jobs)] = {'n': len(values), 'medianSeconds': statistics.median(values), 'minSeconds': min(values), 'maxSeconds': max(values)}
if summary['complete']:
    baseline = summary['groups']['1']['medianSeconds']
    parallel = summary['groups']['2']['medianSeconds']
    summary['twoLaneReductionPercent'] = (baseline - parallel) / baseline * 100
    summary['speedup'] = baseline / parallel
summary['clockRule'] = 'Compare host request timestamps; guest durations use its own monotonic clock; never subtract guest and host wall clocks.'
output = benchmark.parent / 'Comparison.json'
output.write_text(json.dumps(summary, ensure_ascii=False, indent=2) + '\n')
print(json.dumps({key: summary[key] for key in ['complete', 'groups']}, ensure_ascii=False))
