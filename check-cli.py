"""Run the CLI in isolation. Treat the input, not the exported audit, as trusted."""
import csv
from datetime import datetime, timedelta, timezone
import json
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory
from uuid import UUID

ROOT = Path(__file__).resolve().parent
EX = ROOT / 'examples'
SOURCE = EX / 'relay.json'
STATIC = {'input.json', 'audit.json', 'times.csv', 'budgets.csv'}
UTC = timezone.utc


def require(ok, why):
    if not ok:
        raise AssertionError(why)


def cli(*args, reject=False):
    p = subprocess.run(['node', ROOT / 'cli.mjs', *args], text=True,
                       capture_output=True, timeout=20)
    if reject:
        require(p.returncode == 2 and not p.stdout and p.stderr.strip(),
                ('Expected refusal', args, p.returncode, p.stderr))
        return
    require(p.returncode == 0 and not p.stderr, (args, p.stderr))
    return json.loads(p.stdout)


def rows(path):
    with path.open(encoding='utf-8', newline='') as f:
        return list(csv.DictReader(f))


def expected_start(spec, week, index):
    slot = spec['slots'][index]
    days, _, clock = slot.rpartition('@')
    hh, mm = map(int, clock.split(':'))
    day = datetime.fromisoformat(spec['start']).replace(tzinfo=UTC)
    return day + timedelta(weeks=week, days=int(days or '0'), hours=hh, minutes=mm)


def read_draft(path, spec, schedule):
    """Independently reconstruct each UTC interval. No calendar service involved."""
    raw = path.read_bytes()
    lines = raw.decode('ascii').split('\r\n')
    require(lines[:2] == ['BEGIN:VCALENDAR', 'VERSION:2.0']
            and lines[-2:] == ['END:VCALENDAR', ''], 'Invalid calendar boundary')
    require(all(len(s) <= 75 and '\n' not in s and '\r' not in s for s in lines),
            'Calendar line endings or length')
    require(lines[2].startswith('PRODID:'), 'Missing product ID')
    body = lines[3:-2]
    require(len(body) == 9 * spec['weeks'], 'Extra event, property or invitation')
    prefix, stamp = None, None
    for w, j in enumerate(schedule['selected']['path']):
        block = body[9*w:9*w+9]
        require(block[0] == 'BEGIN:VEVENT' and block[-1] == 'END:VEVENT', 'Event bounds')
        event = dict(s.split(':', 1) for s in block[1:-1])
        require(set(event) == {'UID', 'DTSTAMP', 'DTSTART', 'DTEND',
                               'SUMMARY', 'STATUS', 'TRANSP'}, 'Unexpected event property')
        require(event['STATUS'] == 'TENTATIVE' and event['TRANSP'] == 'TRANSPARENT',
                'Tentative, non-blocking events expected')
        uid, _, index = event['UID'].rpartition('-')
        require(str(UUID(uid)) == uid and index == str(w+1), 'Bad event identifier')
        if w == 0:
            prefix, stamp = uid, event['DTSTAMP']
            datetime.strptime(stamp, '%Y%m%dT%H%M%SZ')
        require(uid == prefix and event['DTSTAMP'] == stamp, 'Inconsistent export metadata')
        begin = expected_start(spec, w, j)
        end = begin + timedelta(minutes=spec['minutes'])
        require(event['DTSTART'] == begin.strftime('%Y%m%dT%H%M%SZ') and
                event['DTEND'] == end.strftime('%Y%m%dT%H%M%SZ'), ('Event time', w))
        require(schedule['utc'][w] == begin.strftime('%Y-%m-%dT%H:%MZ'), 'Summary time')
    return raw, prefix.encode(), stamp.encode()


def inspect(folder, source, schedule):
    spec = json.loads(source.read_text(encoding='utf-8'))
    selected = schedule['selected']
    expected = STATIC | ({'draft.ics'} if selected else set())
    require({p.name for p in folder.iterdir()} == expected, 'Wrong file set')
    replay = cli('check', source, folder)
    require(replay == dict(schedule, verified=True), 'Replay summary')
    audit = json.loads((folder / 'audit.json').read_bytes())
    require(audit['spec'] == spec == json.loads((folder / 'input.json').read_bytes()), 'Input')
    require(audit['frontier'][spec['budget']] == selected, 'Wrong selected budget')
    budgets = rows(folder / 'budgets.csv')
    require(len(budgets) == spec['weeks'], 'Wrong number of budgets')
    for b, r in enumerate(budgets):
        p = audit['frontier'][b]
        require(int(r['budget']) == b and r['feasible'] == str(int(bool(p))), 'Budget flags')
        if p:
            counts = [int(r[f'site_{i+1}']) for i in range(len(spec['sites']))]
            require(counts == p['counts'] and max(counts) == int(r['worst_site_count'])
                    and sum(counts) == int(r['affected_site_meetings']), 'Budget counts')
    times = rows(folder / 'times.csv')
    require(len(times) == spec['weeks']*len(spec['slots'])*len(spec['sites']), 'Time rows')
    marked = [r for r in times if r['selected'] == '1']
    if not selected:
        require(not marked and not schedule['utc'], 'Infeasible draft')
        return
    require(len(marked) == spec['weeks']*len(spec['sites']), 'Selected rows')
    for r in marked:
        w = int(r['week']) - 1
        begin = expected_start(spec, w, selected['path'][w])
        end = begin + timedelta(minutes=spec['minutes'])
        require(r['feasible'] == '1' and r['blocked'] == '0', 'Invalid selection')
        for side, target in [('start', begin), ('end', end)]:
            for scale in ['utc_', 'local_']:
                require(datetime.fromisoformat(r[scale+side]) == target, 'Offset mismatch')
    if source.name == 'published.json':
        require(schedule['utc'] == ['2025-03-31T07:00Z'] and
                all(r['utc_end'] == '2025-03-31T08:00Z' for r in marked), 'Published UTC')
        require([r['local_start'] for r in marked] == ['2025-03-31T08:00+01:00',
                '2025-03-31T16:00+09:00', '2025-03-31T18:00+11:00'], 'Published local')
    return read_draft(folder / 'draft.ics', spec, schedule)


def tamper(folder, draft):
    raw, uid, stamp = draft
    changed = raw.replace(uid, b'0fd9220c-bebe-4c35-ae93-8cc063fe21ae').replace(stamp, b'20250331T083500Z')
    calendar = folder / 'draft.ics'
    calendar.write_bytes(changed)
    # Metadata are regenerated at export. The replay validates consistency, not identity.
    require(cli('check', SOURCE, folder)['verified'], 'Consistent metadata refused')
    calendar.write_bytes(raw)
    for before, after in [(uid, b'bb056eb8-b826-4f93-aa9f-63ba75c83584'),
                          (stamp, b'20200201T000000Z'),
                          (b'DTSTART:20270303T210000Z', b'DTSTART:20270303T211500Z'),
                          (b'DTEND:20270303T220000Z', b'DTEND:20270303T221500Z'),
                          (b'VERSION:2.0', b'VERSION:2.0\r\nMETHOD:REQUEST')]:
        bad = raw.replace(before, after, 1)
        require(bad != raw, 'Ineffective calendar mutation')
        calendar.write_bytes(bad)
        cli('check', SOURCE, folder, reject=True)
    calendar.write_bytes(raw.replace(stamp, b'20250230T000000Z'))
    cli('check', SOURCE, folder, reject=True)
    calendar.write_bytes(raw)
    for name, before, after in [
            ('input.json', b'"budget": 2', b'"budget": 1'),
            ('audit.json', b'"worst": 8', b'"worst": 7'),
            ('times.csv', b'2027-03-03T11:00Z', b'2027-03-03T11:01Z'),
            ('budgets.csv', b'0,1,0,8,10,600,', b'0,1,0,8,10,599,')]:
        file = folder / name
        original = file.read_bytes()
        bad = original.replace(before, after, 1)
        require(bad != original, ('Ineffective mutation', name))
        file.write_bytes(bad)
        cli('check', SOURCE, folder, reject=True)
        file.write_bytes(original)
    cli('check', EX / 'rotate.json', folder, reject=True)
    require(cli('check', SOURCE, folder)['verified'], 'Restored export failed')


def failures(root):
    raw = SOURCE.read_bytes()
    source, output = root / 'bad.json', root / 'must-not-exist'
    malformed = [b'\xff', b'{"x":', raw + b' '*16384,
                 raw.replace(b'2027-03-03', b'2027-02-29'),
                 raw.replace(b'"budget": 2', b'"budget": 1, "budget": 2'),
                 raw.replace(b'"zone":', b'"zo\\u006ee": "UTC", "zone":', 1),
                 raw.replace(b'"budget": 2', b'"budget": 1.5'),
                 raw.replace(b'"budget": 2', b'"budget": 1e-400'),
                 raw.replace(b'"budget": 2', b'"budget": 1.999999999999999999')]
    for data in malformed:
        require(data != raw, 'Malformed test did not change input')
        source.write_bytes(data)
        cli('run', source, output, reject=True)
        require(not output.exists(), 'Invalid input created an export')
    cli('sample', '__proto__', reject=True)
    cli('check', SOURCE, reject=True)
    cli('run', root, reject=True)


def main():
    with TemporaryDirectory() as tmp:
        root = Path(tmp)
        folder = root / 'relay'
        summary = cli('demo', folder)
        draft = inspect(folder, SOURCE, summary)
        require(summary == cli('demo'), 'Printing and exporting differ')
        other = root / 'second'
        require(cli('run', SOURCE, other) == summary, 'Preset and CLI input differ')
        other_draft = inspect(other, SOURCE, summary)
        require(all((folder / f).read_bytes() == (other / f).read_bytes()
                    for f in STATIC), 'Unstable deterministic export')
        require(draft[1] != other_draft[1], 'Calendar ID reused')
        saved = {f: f.read_bytes() for f in folder.iterdir()}
        cli('demo', folder, reject=True)
        require(saved == {f: f.read_bytes() for f in folder.iterdir()}, 'Overwritten files')
        tamper(folder, draft)
        for name in ['published', 'rotate', 'fold', 'forced', 'closed']:
            out = root / name
            status = cli('sample', name, out)
            require(bool(status['selected']) == (name not in ['closed','forced']), name)
            inspect(out, EX / (name + '.json'), status)
            if not status['selected']:
                (out / 'draft.ics').write_bytes(draft[0])
                cli('check', EX / (name + '.json'), out, reject=True)
        failures(root)
    print('PASS CLI replay, UTC drafts, public times, malformed input, damaged files and refusal')


if __name__ == '__main__':
    main()
