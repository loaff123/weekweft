"""Check every change budget against full path enumeration and IANA zoneinfo."""
from collections import Counter
from copy import deepcopy
from datetime import datetime, timedelta, timezone
from functools import lru_cache
from importlib.resources import files
from itertools import product
import json
from pathlib import Path
from random import Random
import subprocess
from zoneinfo import ZoneInfo

import tzdata

ROOT = Path(__file__).resolve().parent
SEED = 572031
ZONES = (
    "UTC", "America/Los_Angeles", "America/New_York", "America/Santiago",
    "America/St_Johns", "America/Phoenix", "America/Sao_Paulo", "America/Chicago",
    "Europe/London", "Europe/Paris", "Europe/Helsinki", "Europe/Dublin",
    "Australia/Melbourne", "Australia/Perth", "Australia/Lord_Howe", "Australia/Adelaide",
    "Pacific/Auckland", "Pacific/Chatham", "Pacific/Honolulu", "Pacific/Kiritimati",
    "Asia/Kathmandu", "Asia/Kolkata", "Asia/Shanghai", "Asia/Tokyo", "Asia/Singapore",
    "Asia/Dubai", "Asia/Seoul", "Asia/Bangkok", "Africa/Cairo", "Africa/Johannesburg",
    "Atlantic/Reykjavik", "Africa/Casablanca",
)
ALL = "00:00-24:00"
DAYS = "1234567"
MINUTE = timedelta(minutes=1)


@lru_cache(None)
def zone(key):
    # Explicit package resource, never the system timezone or JS transition table.
    path = files("tzdata.zoneinfo").joinpath(*key.split("/"))
    with path.open("rb") as f:
        return ZoneInfo.from_file(f, key=key)


def clock(hm):
    h, m = hm.split(":")
    return int(h)*60 + int(m)


@lru_cache(None)
def window(hm):
    left, right = map(clock, hm.split("-"))
    if left < right:
        return frozenset(range(left, right))
    return frozenset(range(left, 1440)) | frozenset(range(right))


def observe(s, w, slot):
    """Actual minute instants preserve both occurrences in a backward shift."""
    d, _, hm = slot.rpartition("@")
    first = datetime.fromisoformat(s["start"]).replace(tzinfo=timezone.utc)
    first += timedelta(weeks=w, days=int(d or 0), minutes=clock(hm))
    end = first + MINUTE*s["minutes"]
    readings = []
    for site in s["sites"]:
        local = zone(site["zone"])
        hard, soft = window(site["available"]), window(site["preferred"])
        bad = off = 0
        for i in range(s["minutes"]):
            minute = (first + MINUTE*i).astimezone(local)
            label = minute.hour*60 + minute.minute
            bad += str(minute.isoweekday()) not in site["days"] or label not in hard
            off += label not in soft
        readings.append(dict(start=first.astimezone(local).isoformat(timespec="minutes"),
                             end=end.astimezone(local).isoformat(timespec="minutes"),
                             off=off, bad=bad))
    return dict(start=first.strftime("%Y-%m-%dT%H:%MZ"),
                end=end.strftime("%Y-%m-%dT%H:%MZ"), local=readings)


def enumerate_paths(s, stats):
    weeks, sites = s["weeks"], len(s["sites"])
    blocked = {(r["week"]-1, r["slot"]) for r in s["blocks"]}
    rows, table = [], []
    for w in range(weeks):
        row, cells = [], []
        for j, slot in enumerate(s["slots"]):
            cell = observe(s, w, slot)
            disabled = (w, slot) in blocked
            allowed = not disabled and not any(x["bad"] for x in cell["local"])
            cell.update(slot=j, blocked=disabled, feasible=allowed)
            cells.append(cell)
            stats["local_checks"] += sites
            stats["cells"] += 1
            v = [x["off"] for x in cell["local"]]
            row.append((sum(v), tuple(int(k > 0) for k in v)) if allowed else None)
        rows.append(row)
        table.append(cells)
    # Enumerate entire Cartesian product, including paths through blocked cells.
    exact = [None]*weeks
    tied = [0]*weeks
    paths = feasible = 0
    for path in product(range(len(s["slots"])), repeat=weeks):
        paths += 1
        cells = [row[j] for row, j in zip(rows, path)]
        if None in cells:
            continue
        feasible += 1
        changes = sum(x != y for x, y in zip(path, path[1:]))
        mins, hits = zip(*cells)
        counts = list(map(sum, zip(*hits)))
        key = (max(counts), sum(counts), sum(mins), changes, path)
        prev = exact[changes]
        if prev is None or key < prev[0]:
            exact[changes] = (key, counts)
            tied[changes] = 1
        elif key[:4] == prev[0][:4]:
            tied[changes] += 1
    if paths != len(s["slots"])**weeks:
        raise AssertionError("Cartesian search incomplete")
    stats["paths"] += paths
    stats["valid_paths"] += feasible
    out = []
    for k in range(weeks):
        candidates = [entry for entry in exact[:k+1] if entry is not None]
        stats["budgets"] += 1
        if not candidates:
            stats["infeasible_budgets"] += 1
            out.append(None)
        else:
            (worst, total, minutes, changes, path), counts = min(candidates)
            stats["lex_tie_budgets"] += tied[changes] > 1
            out.append(dict(worst=worst, total=total, minutes=minutes,
                            changes=changes, path=list(path), counts=counts))
    minimum = next((j for j, x in enumerate(out) if x is not None), None)
    gaps = [j+1 for j, row in enumerate(rows) if all(x is None for x in row)]
    return dict(frontier=out, table=table, minimum=minimum, gaps=gaps)


def site(key, pref=ALL, avail=ALL, days=DAYS):
    return dict(zone=key, preferred=pref, available=avail, days=days)


def problem(date, slots, sites, weeks=1, minutes=60, blocks=(), budget=0):
    return dict(start=date, slots=slots, sites=sites, weeks=weeks, minutes=minutes,
                blocks=[dict(week=w, slot=h) for w, h in blocks], budget=budget)


def edges():
    # Each fixed expectation is the number of affected minutes for the first site.
    cases = [
        ("2026-03-08", "06:30", site("America/New_York","01:30-02:00","01:30-03:30"), 30),
        ("2026-11-01", "05:30", site("America/New_York","01:00-01:30","01:00-02:00"), 30),
        ("2026-11-01", "05:30", site("America/New_York",ALL,"01:30-02:30"), None),
        ("2026-04-04", "14:30", site("Australia/Lord_Howe","01:30-01:45","01:30-02:00"), 30),
        ("2026-10-03", "15:15", site("Australia/Lord_Howe","02:00-03:15","01:45-03:15"), 15),
        ("2026-03-29", "00:30", site("Europe/London","00:00-02:00","00:30-03:00"), 30),
        ("2024-01-07", "18:00", site("Asia/Kathmandu","23:30-00:15","22:00-01:00","7"), None),
        ("2024-01-07", "18:00", site("Asia/Kathmandu","23:30-00:15","22:00-01:00","17"), 30),
        ("2024-01-01", "2@23:00", site("UTC","23:01-24:00",ALL,"3"), 1),
        ("2029-12-31", "5@23:59", site("Pacific/Kiritimati","14:00-15:00"), 1),
    ]
    for date, slot, first, minutes in cases:
        s = problem(date,[slot],[first, site("Asia/Tokyo")])
        reading = observe(s, 0, slot)["local"][0]
        if (None if reading["bad"] else reading["off"]) != minutes:
            raise AssertionError(("clock fixture", s))
        yield s
    yield problem("2029-12-31", ["5@23:59"], [site("Pacific/Chatham"),site("Europe/Dublin")],
                  weeks=16, minutes=180)
    yield problem("2026-04-01", ["07:00","08:00"],
                  [site("UTC","07:00-08:00"),site("UTC","08:00-09:00")], weeks=4)
    yield problem("2026-04-01", ["07:00","2@07:00"], [site("UTC"),site("Asia/Tokyo")],
                  weeks=3, blocks=[(1,"2@07:00"),(2,"07:00"),(3,"2@07:00")], budget=2)
    yield problem("2024-02-29", ["00:00","00:01","02:00","12:00","23:59",
                  "1@00:00","4@12:01","5@23:59"], [site("UTC"),site("Asia/Kathmandu")],
                  weeks=3, minutes=15)


def stamp(i):
    day, j = divmod(i, 1440)
    h, m = divmod(j, 60)
    return (f"{day}@" if day else "") + f"{h:02}:{m:02}"


def small():
    rng = Random(SEED)
    for i in range(540):
        w = rng.randint(1,6)
        k = rng.choice((2, 3, 3, 4))
        start = datetime(2024,1,1) + timedelta(days=rng.randrange(2192))
        minutes = rng.choice((15, 30, 45, 60, 77, 90, 119, 180))
        slots = list(map(stamp, sorted(rng.sample(range(8640 if i%2 else 1440), k))))
        sites = []
        for key in rng.sample(ZONES, rng.randint(2,6)):
            pref = rng.choice(("09:00-17:00","07:10-19:01","23:00-07:15","04:45-15:45",ALL))
            avail = ALL if i%3 else rng.choice((ALL, "05:00-23:00", "20:30-12:15"))
            days = DAYS if i%4 else rng.choice((DAYS,"12345","23456"))
            sites.append(site(key, pref, avail, days))
        blocks = [(j,h) for j in range(1,w+1) for h in slots if rng.random()<.12]
        yield problem(start.date().isoformat(), slots, sites, w, minutes, blocks, rng.randrange(w))


def medium():
    sites = [site(k,"08:30-17:30") for k in ("America/Los_Angeles","Europe/London",
             "Asia/Kathmandu","Australia/Melbourne","America/New_York","Pacific/Chatham")]
    for date, w, slots in [
        ("2026-02-23",9,["00:10","08:30","14:00","3@21:40"]),
        ("2027-09-20",9,["07:17","13:24","2@00:15","4@22:00"]),
        ("2025-03-01",11,["06:00","14:10","22:01"]),
        ("2028-09-15",11,["01:27","07:42","5@15:57"]),
    ]:
        yield problem(date, slots, sites, w, 73, [(w-1,slots[-1])], w//2)


def check(expect, actual):
    # Compare JSON representations to reject booleans in integer positions.
    if json.dumps(actual,sort_keys=True) != json.dumps(expect,sort_keys=True):
        raise AssertionError({"expected":expect,"actual":actual})


def controls(results):
    truth = [r["frontier"] for r in results]
    tied, forced = truth[11:13]
    check([tied[0]["path"],tied[1]["path"]],[[0,0,0,0],[0,0,1,1]])
    check(forced[:2],[None,None])
    check(forced[2]["changes"],2)
    changes = [
        lambda a:a[11][0].update(path=[1,1,1,1],counts=[4,0]),
        lambda a:a[11][1].update(path=[1,1,0,0]),
        lambda a:a[11][2].update(minutes=0),
        lambda a:a[11][1].update(total=True),
        lambda a:a[11][2].update(counts=[1,3]),
        lambda a:a[11][3].update(worst=1),
        lambda a:a[12][2].update(changes=1),
        lambda a:a[12].__setitem__(1,a[12][2]),
        lambda a:a[12].pop(),
        lambda a:a[0][0].update(minutes=60),
        lambda a:a[3].__setitem__(0,None),
        lambda a:a[8][0].update(minutes=True),
    ]
    for corrupt in changes:
        damaged = deepcopy(truth)
        corrupt(damaged)
        try:
            check(truth,damaged)
        except AssertionError:
            continue
        raise AssertionError("accepted a corrupted schedule")
    others = [
        lambda a:a[0]["table"][0][0]["local"][0].update(end="2026-03-08T02:30-05:00"),
        lambda a:a[1]["table"][0][0]["local"][0].update(off=0),
        lambda a:a[2]["table"][0][0]["local"][0].update(bad=0),
        lambda a:a[12]["table"][0][0].update(blocked=True),
        lambda a:a[12].update(minimum=0),
        lambda a:a[2].update(gaps=[]),
    ]
    for corrupt in others:
        damaged = deepcopy(results)
        corrupt(damaged)
        try:
            check(results, damaged)
        except AssertionError:
            continue
        raise AssertionError("accepted a corrupted time audit")
    return len(changes) + len(others)


def main():
    sets = [list(edges()), list(small()), list(medium())]
    summary = dict(seed=SEED, iana=tzdata.IANA_VERSION)
    all_specs = set()
    for name, specs in zip(("edge","seeded","medium"),sets):
        stats = Counter(specs=len(specs))
        truth = [enumerate_paths(s,stats) for s in specs]
        if name == "edge":
            summary["corruptions_rejected"] = controls(truth)
        proc = subprocess.run(["node","bridge.mjs"], cwd=ROOT, text=True, check=True,
                              input=json.dumps(specs), stdout=subprocess.PIPE, timeout=60)
        actual = json.loads(proc.stdout)
        if len(actual) != len(specs):
            raise AssertionError("missing responses")
        for s,want,got in zip(specs,truth,actual,strict=True):
            all_specs.add(json.dumps(s,sort_keys=True))
            try:
                check(want,got)
            except AssertionError as e:
                raise AssertionError(s) from e
        summary[name] = stats
    if len(all_specs) != sum(map(len,sets)):
        raise AssertionError("duplicate test specifications")
    print(json.dumps(summary,sort_keys=True,indent=2))


if __name__ == "__main__":
    main()
