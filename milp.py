"""Independent larger-case checks using integer programming and pinned ZoneInfo."""
from datetime import datetime, timezone, timedelta
from importlib.resources import files
from pathlib import Path
import json
import subprocess
from zoneinfo import ZoneInfo

import numpy as np
from scipy.optimize import milp, Bounds, LinearConstraint
import tzdata

ROOT = Path(__file__).resolve().parent


def require(test, message):
    if not test:
        raise ValueError(message)


def site(zone, preferred, available='06:00-23:00', days='12345'):
    return dict(zone=zone, days=days, available=available, preferred=preferred)


def case(start, weeks, minutes, budget, slots, sites, closed=()):
    options = slots.split()
    blocks = [dict(week=w, slot=options[j]) for w,j in closed]
    return dict(start=start, weeks=weeks, minutes=minutes, budget=budget,
                slots=options, sites=sites, blocks=blocks)


def cases():
    # All preferences and reservations here are hypothetical. Dates and zones
    # exercise different season boundaries, day rollovers and fractional offsets.
    pacific = [
        site('America/Vancouver','09:00-16:00'),
        site('America/New_York','09:00-17:00','07:00-18:30'),
        site('America/Toronto','10:00-18:00'),
        site('Australia/Melbourne','08:30-17:30','07:00-20:00'),
        site('Australia/Adelaide','09:00-17:00'),
        site('Pacific/Auckland','08:00-16:00'),
    ]
    atlantic = [
        site('America/Los_Angeles','08:00-17:00'),
        site('America/Sao_Paulo','09:00-17:30'),
        site('Europe/London','08:00-16:30'),
        site('Asia/Kolkata','10:00-20:30'),
    ]
    yield 'pacific', case('2027-02-01',16,45,4,
        '20:00 21:00 22:00 23:00 2@20:30 2@21:30 2@22:30 2@23:30',
        pacific,[(2,2),(4,4),(7,5),(10,1),(12,4),(15,2)])
    yield 'atlantic', case('2026-09-14',14,50,2,
        '13:00 14:00 15:00 16:00 3@13:30 3@15:30',atlantic,
        [(2,1),(5,2),(9,0),(13,5)])
    yield 'fractional', case('2027-02-18',12,75,3,
        '00:30 01:15 02:00 03:00 04:00',[
        site('Asia/Kathmandu','08:30-17:00'),site('Asia/Tokyo','09:00-17:00'),
        site('Australia/Lord_Howe','08:00-14:00'),site('Pacific/Chatham','09:00-15:30')],
        [(1,1),(3,2),(12,4)])
    yield 'overnight', case('2026-09-06',13,90,2,
        '04:00 04:30 05:00 05:30 06:00 06:30 07:00',[
        site('America/New_York','00:30-02:30','22:00-05:00','67'),
        site('Europe/London','06:00-08:30','03:00-11:00','7'),
        site('Asia/Singapore','12:00-16:00','10:00-18:00','7')],
        [(3,3),(6,4),(11,2)])
    yield 'correlated-closures', case('2026-02-03',15,60,5,
        '20:30 21:00 21:30 22:00',pacific,
        [(w,j) for w in (3,8,13) for j in (0,2,3)])
    yield 'forced-rotation', case('2027-09-06',12,40,4,
        '14:30 15:00 15:30',atlantic,[(w,j) for w,j in
        [(1,1),(1,2),(5,0),(5,1),(9,1),(9,2)]])
    yield 'insufficient-changes', case('2027-09-06',12,40,1,
        '14:30 15:00 15:30',atlantic,[(w,j) for w,j in
        [(1,1),(1,2),(5,0),(5,1),(9,1),(9,2)]])


def costs(s):
    def minutes(hhmm):
        hour, minute = map(int,hhmm.split(':'))
        return hour*60+minute

    def spans(window):
        a,b = map(minutes,window.split('-'))
        return set(range(a,b)) if a<b else set(range(a,1440)) | set(range(b))

    rules = []
    for p in s['sites']:
        with (files('tzdata')/'zoneinfo'/p['zone']).open('rb') as source:
            rules.append((ZoneInfo.from_file(source),p['days'],
                         spans(p['available']), spans(p['preferred'])))
    anchor = datetime.fromisoformat(s['start']).replace(tzinfo=timezone.utc)
    closed = {(b['week']-1,b['slot']) for b in s['blocks']}
    cost = {}
    for w in range(s['weeks']):
        for j,slot in enumerate(s['slots']):
            if (w,slot) in closed:
                continue
            day, _, time = slot.rpartition('@')
            start = anchor+timedelta(weeks=w,days=int(day or 0),minutes=minutes(time))
            instants = [start+timedelta(minutes=i) for i in range(s['minutes'])]
            values = []
            for zone, weekdays, available, preferred in rules:
                clocks = [t.astimezone(zone) for t in instants]
                if any(str(dt.isoweekday()) not in weekdays or
                       dt.hour*60+dt.minute not in available for dt in clocks):
                    break
                values.append(sum(dt.hour*60+dt.minute not in preferred for dt in clocks))
            else:
                cost[w,j] = values
    return cost


def score(s, cost, path):
    require(len(path)==s['weeks'] and all(type(j) is int and (w,j) in cost
                                         for w,j in enumerate(path)), 'invalid path')
    changes = sum(a!=b for a,b in zip(path,path[1:]))
    require(changes<=s['budget'], 'too many changes')
    rows = [cost[w,j] for w,j in enumerate(path)]
    counts = [sum(m>0 for m in site_minutes) for site_minutes in zip(*rows)]
    return dict(worst=max(counts), total=sum(counts), minutes=sum(map(sum,rows)),
                changes=changes, counts=counts, path=path)


def optimise(s, cost):
    n = s['weeks']
    # Each feasible week/slot has a binary variable. A change flag for each
    # consecutive pair must be one whenever a slot disappears from the path.
    idx = {key:i for i,key in enumerate(cost)}
    size = len(idx)+n
    upper = np.ones(size)
    upper[-1] = n
    bounds = Bounds(np.zeros(size),upper)
    zero = lambda: np.zeros(size)
    changes, maximum, total, minutes = zero(), zero(), zero(), zero()
    changes[len(idx):-1] = 1
    maximum[-1] = 1
    constraints = []
    for w in range(n):
        exactly_one = zero()
        for j in range(len(s['slots'])):
            if (w,j) not in idx:
                continue
            a = idx[w,j]
            exactly_one[a] = 1
            total[a] = sum(x>0 for x in cost[w,j])
            minutes[a] = sum(cost[w,j])
            if w<n-1:
                switched = zero()
                switched[a] = 1
                switched[len(idx)+w] = -1
                if (w+1,j) in idx:
                    switched[idx[w+1,j]] = -1
                constraints.append((switched,-np.inf,0))
        constraints.append((exactly_one,1,1))
    constraints.append((changes,0,s['budget']))
    for i in range(len(s['sites'])):
        burden = -maximum
        for key,a in idx.items():
            burden[a] = int(cost[key][i]>0)
        constraints.append((burden,-np.inf,0))

    # Lock the optimum after each solve. Small base-eight blocks implement
    # chronological tie breaking without a single huge floating-point weight.
    objectives = [maximum,total,minutes,changes]
    for start in range(0,n,4):
        path_order = zero()
        for (w,j),a in idx.items():
            if start<=w<start+4:
                path_order[a] = j * 8**(start+3-w)
        objectives.append(path_order)
    for step,objective in enumerate(objectives):
        rows,low,high = zip(*constraints)
        A = np.stack(rows)
        result = milp(objective,integrality=np.ones(size),bounds=bounds,
                      constraints=LinearConstraint(A,low,high),
                      options={'mip_rel_gap':0.0,'time_limit':6.0})
        if step==0 and result.status==2:
            return None
        require(result.status==0, 'MILP failed to certify optimum')
        x = np.rint(result.x)
        require(np.max(abs(x-result.x)) < 1e-5, 'fractional solution')
        require(np.all((0<=x)&(x<=upper)), 'invalid variable bounds')
        values = A@x
        require(np.all((values>=low)&(values<=high)), 'constraint violated')
        value = int(objective@x)
        require(abs(value-result.fun)<1e-5, 'objective mismatch')
        constraints.append((objective,value,value))
    path = [j for (w,j),a in idx.items() if x[a]]
    answer = score(s,cost,path)
    require([int(obj@x) for obj in objectives[:4]]==
            [answer[k] for k in ('worst','total','minutes','changes')], 'MILP score mismatch')
    return answer


def compare(spec, cost, answer, actual):
    if actual is not None:
        require(score(spec,cost,actual['path'])==actual, 'incorrect reported metrics')
    require(actual==answer, 'not the optimal path')


def main():
    require(tzdata.IANA_VERSION=='2026f', 'wrong rules')
    inputs = list(cases())
    js = """import {solve} from './engine.mjs'
      import {readFileSync} from 'node:fs'
      const specs=JSON.parse(readFileSync(0,'utf8'))
      console.log(JSON.stringify(specs.map(s=>solve(s).frontier[s.budget])))"""
    remote = subprocess.run(['node','--input-type=module','-e',js], cwd=ROOT,
        input=json.dumps([s for _,s in inputs]),check=True,text=True,
        capture_output=True,timeout=30)
    outcomes = []
    rejections = 0
    for (name,s),actual in zip(inputs,json.loads(remote.stdout),strict=True):
        cost = costs(s)
        answer = optimise(s,cost)
        compare(s,cost,answer,actual)
        require((answer is None)==(name=='insufficient-changes'), 'unexpected feasibility')
        if answer:
            for altered in (dict(actual,minutes=actual['minutes']+1),
                            dict(actual,path=[-1]+actual['path'][1:])):
                try:
                    compare(s,cost,answer,altered)
                except ValueError:
                    rejections+=1
                else:
                    raise AssertionError('damaged schedule passed')
        outcomes.append(dict(case=name,weeks=s['weeks'],slots=len(s['slots']),
                             sites=len(s['sites']),budget=s['budget'],allowed=len(cost),
                             optimum=answer))
    print(json.dumps(dict(cases=outcomes,corruptions_rejected=rejections),
                     separators=(',',':')))


if __name__=='__main__':
    main()
