"""Rebuild the offline UTC offset snapshot or verify it against the pinned wheel."""
from bisect import bisect_right
from calendar import monthrange, timegm
from datetime import datetime, timezone
from importlib.metadata import version
from importlib.resources import files
from io import BytesIO
import json
from pathlib import Path
import re
from struct import unpack_from
import subprocess
import sys
from zoneinfo import ZoneInfo
import tzdata

ROOT = Path(__file__).resolve().parent
OUT = ROOT / 'zones.mjs'
START = timegm((2023,12,29,0,0,0)) // 60
STOP = timegm((2030,6,2,0,0,0)) // 60
VERSION = '2026f'


def require(ok, message):
    if not ok:
        raise ValueError(message)


def utc_minute(text):
    return timegm(datetime.fromisoformat(text).timetuple()) // 60


def offset_at(z, minute):
    dt = datetime.fromtimestamp(minute * 60, timezone.utc).astimezone(z)
    sec = int(dt.utcoffset().total_seconds())
    require(sec % 60 == 0, 'fractional minute offset')
    return sec // 60


def scan(z):
    """Measure once per UTC day. Locate a change to the first affected minute."""
    rows = [[START, offset_at(z, START)]]
    for day in range(START, STOP, 1440):
        lo, hi = day, min(day + 1440, STOP - 1)
        current = rows[-1][1]
        following = offset_at(z, hi)
        if current == following:
            continue
        while hi - lo > 1:
            mid = (lo + hi) // 2
            if offset_at(z, mid) == current:
                lo = mid
            else:
                hi = mid
        rows.append([hi, following])
    return rows


def minutes(text):
    a, _, b = text.lstrip('+-').partition(':')
    return (-1 if text.startswith('-') else 1) * (60 * int(a) + int(b or 0))


def transition(year, rule, old):
    """M.month.week.weekday counted from Sunday, in the preceding wall clock."""
    when, _, hour = rule.partition('/')
    require(when.startswith('M'), 'unexpected TZif footer rule')
    month, week, weekday = map(int, when[1:].split('.'))
    first, size = monthrange(year, month)
    day = 1 + (weekday - first - 1) % 7 + 7 * (week - 1)
    if day > size:
        day -= 7
    return timegm((year,month,day,0,0,0)) // 60 + minutes(hour or '2') - old


def candidates(data):
    """Audit scan completeness using actual TZif 64-bit timestamps and annual rules."""
    require(data[:5] in (b'TZif2', b'TZif3'), 'unexpected TZif format')
    def header(pos, width):
        utc, std, leaps, count, types, chars = unpack_from('>6I', data, pos+20)
        require(leaps == 0, 'leap table outside this model')
        return count, pos+44 + count*(width+1) + 6*types + chars + std + utc
    _, pos = header(0, 4)
    count, end = header(pos, 8)
    times = unpack_from('>'+str(count)+'q', data, pos+44)
    for sec in times:
        if START*60 < sec < STOP*60:
            require(sec % 60 == 0, 'sub-minute transition')
            yield sec // 60
    parts = data[end:].decode('ascii').strip().split(',')
    if len(parts) == 1:
        require(re.fullmatch(r'(?:<[+-]\d+>|[A-Za-z]+)[+-]?\d+(?::\d+)?',parts[0]),
                'unsupported fixed footer')
        return
    names, spring, fall = parts
    label = r'(?:<[+-]\d+>|[A-Za-z]+)'
    span = r'([+-]?\d+(?::\d+)?)'
    parsed = re.fullmatch(label+span+label+span+'?', names)
    require(parsed is not None, 'unexpected annual rule')
    base, summer = parsed.groups()
    # POSIX zone offsets use the reverse sign to offsets east of UTC.
    standard = -minutes(base)
    daylight = -minutes(summer) if summer else standard + 60
    for year in range(2023, 2031):
        for rule, old in ((spring,standard),(fall,daylight)):
            t = transition(year, rule, old)
            if START < t < STOP and (not times or t*60 > times[-1]):
                yield t


def at(rows, t):
    return rows[bisect_right(rows,t,key=lambda pair:pair[0])-1][1]


def validate(z, data, rows):
    expected = []
    for t in sorted(set(candidates(data))):
        before, after = offset_at(z, t-1), offset_at(z, t)
        if before != after:
            expected.append([t,after])
        for m in (t-1,t,t+1):
            require(at(rows,m) == offset_at(z,m), 'incorrect local conversion')
    require(rows[1:] == expected, 'scan disagrees with TZif transition list')
    for m in (START,STOP-1):
        require(at(rows,m) == offset_at(z,m), 'incorrect endpoint')


def public_checks(zones):
    # Local rules and sources are listed in DATA.md. These UTC expectations
    # are fixtures, computed independently of the transition arrays.
    ny, london, mel = 'America/New_York', 'Europe/London', 'Australia/Melbourne'
    events = [
        (ny,     '2026-03-08T07:00',-300,-240),
        (ny,     '2026-11-01T06:00',-240,-300),
        (ny,     '2027-03-14T07:00',-300,-240),
        (ny,     '2027-11-07T06:00',-240,-300),
        (london, '2026-03-29T01:00',   0,  60),
        (london, '2026-10-25T01:00',  60,   0),
        (london, '2027-03-28T01:00',   0,  60),
        (london, '2027-10-31T01:00',  60,   0),
        (mel,    '2026-04-04T16:00', 660, 600),
        (mel,    '2026-10-03T16:00', 600, 660),
        (mel,    '2027-04-03T16:00', 660, 600),
        (mel,    '2027-10-02T16:00', 600, 660),
    ]
    for name, stamp, before, after in events:
        t = utc_minute(stamp)
        require([at(zones[name],t-1), at(zones[name],t)]==[before, after],
                'published clock rule mismatch '+name+' '+stamp)
    start = utc_minute('2027-03-03T13:00')
    local = []
    for week in range(6):
        t = start + week * 7 * 1440
        # 13:00 UTC starts on Wednesday. Day 4 is Thursday in ISO numbering.
        row = []
        for name in (ny,london,mel):
            d = datetime.fromtimestamp((t+at(zones[name],t))*60, timezone.utc)
            row.append(f'{d.isoweekday()} {d:%H:%M}')
        local.append(row)
    require(local == [['3 08:00','3 13:00','4 00:00']]*2 +
                     [['3 09:00','3 13:00','4 00:00']]*2 +
                     [['3 09:00','3 14:00','4 00:00'],
                      ['3 09:00','3 14:00','3 23:00']], 'weekly times mismatch')
    return dict(transitions=len(events), weekly_local_times=local)


def main():
    require(sys.argv[1:] in ([],['--build']), 'usage: zones.py [--build]')
    require(version('tzdata') == '2026.6' and tzdata.IANA_VERSION == VERSION,
            'requires tzdata==2026.6')
    package = files('tzdata')
    names = sorted((package/'zones').read_text(encoding='utf-8').splitlines())
    require(len(names)==len(set(names))==598, 'zone list mismatch')
    zones, cache = {}, {}
    for name in names:
        data = (package/'zoneinfo'/name).read_bytes()
        if data not in cache:
            z = ZoneInfo.from_file(BytesIO(data), key=name)
            rows = scan(z)
            validate(z,data,rows)
            cache[data] = rows
        zones[name] = cache[data]
    text = ('// Generated by zones.py from public-domain IANA offset facts. See DATA.md.\n'
            "// UTC epoch minutes from 2023-12-29 through 2030-06-01 inclusive. East is positive.\n"
            "export const version='"+VERSION+"'\nexport const zones={\n"+
            ',\n'.join(json.dumps(name)+':'+json.dumps(rows,separators=(',',':'))
                        for name,rows in zones.items())+'\n}\n')
    if '--build' in sys.argv:
        OUT.write_bytes(text.encode())
    require(OUT.read_bytes() == text.encode(), 'rebuild zones.mjs')
    actual = subprocess.check_output(['node','--input-type=module','-e',
        "import {version,zones} from './zones.mjs';console.log(JSON.stringify([version,zones]))"],
        cwd=ROOT)
    require(json.loads(actual) == [VERSION,zones], 'incorrect JavaScript export')
    shifts = [b[1]-a[1] for rows in zones.values() for a,b in zip(rows,rows[1:])]
    print(json.dumps(dict(iana=VERSION,names=len(zones),unique_tzif=len(cache),
        changes=len(shifts),forward=sum(d>0 for d in shifts),
        backward=sum(d<0 for d in shifts),half_hour_changes=shifts.count(30)+shifts.count(-30),
        first_utc_minute=START,end_exclusive=STOP,public_checks=public_checks(zones)),indent=2))


if __name__=='__main__':
    main()
