#!/usr/bin/env python3
"""List the published benchmark cases or use the original frozen runners."""

import argparse
import json
from pathlib import Path
import subprocess
import sys

HERE = Path(__file__).resolve().parent
DEFAULT_RESEARCH = HERE.parents[2] / 'research/dev28-v040-tool-internals-20261120'
DEV_LABELS = {'dev27': 'Dev28', 'pro-v2': 'Pro v2'}
EXPECTED_COUNTS = {'dev27': 27, 'pro-v2': 8, 'test100': 100}
GROUPS = {
    'dev35': ('round33', 'run', {
        'dev35': ('Release.json', ('before', 'after')),
    }),
    'dev35-enhanced': ('harnessmm-original-dev35-20261128', 'run', {
        'dev35': ('Release.json', ('baseline', 'structured-next', 'failure-receipt', 'deliverable-check')),
    }),
    'test100': ('dsh-bench-test100-20261128', 'run', {
        'test100': ('Release.json', ('before', 'after', 'session-notes', 'session-notes-quadrants')),
    }),
    'test100-baselines': ('dsh-bench-test100-20261128-baselines', 'run', {
        'test100': ('Release.json', ('before', 'standard', 'ptc')),
    }),
    'queued': ('queued-missing-20261128', 'supervise', {
        'dev35': ('dev35/Release.json', ('standard', 'ptc')),
        'test100': ('test100/Release.json', ('structured-next', 'failure-receipt', 'deliverable-check')),
    }),
}


def read_json(path):
    try:
        return json.loads(path.read_text(encoding='utf-8'))
    except (OSError, ValueError) as error:
        raise ValueError(f'{path}: {error}') from error


def load_tasks():
    tasks = read_json(HERE / 'tasks.json')
    if {suite: len(rows) for suite, rows in tasks.items()} != EXPECTED_COUNTS:
        raise ValueError('tasks.json has unexpected suites or task counts')
    ids = [row['id'] for rows in tasks.values() for row in rows]
    if len(ids) != len(set(ids)):
        raise ValueError('tasks.json contains duplicate task IDs')
    return tasks


def dev_identity(row):
    return row['suite'], row['id'], row['identity']['promptSha256'], row['eligible']


def test_identity(row, id_key):
    return row[id_key], row['promptSha256'], row['taskSha256'], row['dimension']


def release_identities(rows, suite, tasks):
    if suite == 'dev35':
        return ([dev_identity(row) for row in rows],
                [(label, row['id'], row['promptSha256'], True)
                 for name, label in DEV_LABELS.items() for row in tasks[name]])
    return ([test_identity(row, 'task_id') for row in rows],
            [test_identity(row, 'id') for row in tasks[suite]])


def verify_release(path, suite, tasks):
    try:
        rows = read_json(path)['tasks']
        actual, expected = release_identities(rows, suite, tasks)
    except (KeyError, TypeError) as error:
        raise ValueError(f'{path}: invalid task record ({error})') from error

    if len(actual) != len(expected):
        raise ValueError(f'{path}: found {len(actual)} tasks, expected {len(expected)}')
    for position, (frozen, published) in enumerate(zip(actual, expected), 1):
        if frozen != published:
            raise ValueError(f'{path}: task {position} differs from tasks.json '
                             f'({frozen!r} != {published!r})')
    return len(expected)


def verify_group(root, releases, tasks):
    return {suite: verify_release(root / release, suite, tasks)
            for suite, (release, _) in releases.items()}


def result_counts(directory, suite, arms, tasks):
    rows = [*tasks['dev27'], *tasks['pro-v2']] if suite == 'dev35' else tasks[suite]
    runs = directory / 'runs'
    counts = {}
    for arm in arms:
        folders = (runs / row['id'] / arm if suite == 'dev35' else runs / arm / row['id'] for row in rows)
        counts[arm] = {'planned': len(rows),
                       'resultFiles': sum((folder / 'Result.json').is_file() for folder in folders)}
    return counts


def parse_args():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--research-root', type=Path, default=DEFAULT_RESEARCH,
                        help='directory containing the original frozen run folders')
    actions = parser.add_subparsers(dest='action', required=True)
    listing = actions.add_parser('list', help='print task IDs from the checked-in manifest')
    listing.add_argument('suite', choices=(*EXPECTED_COUNTS, 'dev35'))
    verification = actions.add_parser('verify', help='check task order and hashes without starting a runner')
    verification.add_argument('group', nargs='?', choices=GROUPS)
    for action, help_text in [('status', 'count result files for each frozen group'),
                              ('resume', 'resume a frozen group through its original runner')]:
        actions.add_parser(action, help=help_text).add_argument('group', choices=GROUPS)
    return parser.parse_args()


def main():
    args = parse_args()
    tasks = load_tasks()
    if args.action == 'list':
        selected = [*tasks['dev27'], *tasks['pro-v2']] if args.suite == 'dev35' else tasks[args.suite]
        print('\n'.join(row['id'] for row in selected))
        return 0

    research = args.research_root.resolve()
    if args.action == 'verify':
        groups = (args.group,) if args.group else GROUPS
        report = {}
        for group in groups:
            directory, _, releases = GROUPS[group]
            report[group] = verify_group(research / directory, releases, tasks)
        print(json.dumps(report, indent=2))
        return 0

    directory, resume_command, releases = GROUPS[args.group]
    root = research / directory
    verify_group(root, releases, tasks)
    if args.action == 'status':
        report = {suite: result_counts((root / release).parent, suite, arms, tasks)
                  for suite, (release, arms) in releases.items()}
        print(json.dumps(report, indent=2))
        return 0

    runner = root / 'run.py'
    if not runner.is_file():
        raise ValueError(f'Original runner is missing: {runner}')
    return subprocess.run([sys.executable, '-B', '-u', str(runner), resume_command], cwd=root).returncode


if __name__ == '__main__':
    try:
        sys.exit(main())
    except (OSError, ValueError) as error:
        sys.exit(str(error))
