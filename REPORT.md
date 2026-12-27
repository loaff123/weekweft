# How many times should the weekly call move?

| Allowed changes | New York | London | Melbourne | Highest count | Total off-hours minutes |
|---:|---:|---:|---:|---:|---:|
| 0 | 2 | 0 | 8 | 8 | 600 |
| 1 | 0 | 3 | 5 | 5 | 480 |
| 2 | 1 | 4 | 4 | 4 | 540 |
| 3 | 0 | 4 | 4 | 4 | 480 |

Each city column counts meetings with at least one minute outside that city's preference. In [this eight-week exercise](examples/relay.json) the second change improves the highest count by one at a cost of 60 aggregate minutes. The third recovers those minutes. There is no further improvement with more changes. Compare the full schedules before choosing.

## Use case and assumptions

[W3C meeting guidance](https://www.w3.org/guide/meetings/organize.html) recommends considering rotation to broaden participation. A [published WebML meeting](https://www.w3.org/events/meetings/f9da3b18-6ef5-47a4-b43a-d938ccc2b10c/) was scheduled from 07:00 to 08:00 UTC on 31 March 2025 and described alternating meeting options. The published fixture replays that interval only. The two-weekday and three-city scenarios are hypothetical. The public schedule supplies no evidence about individual attendance, preferred hours or gains in participation.

A [city and date planner](https://www.timeanddate.com/ios/meetingplanner/) helps choose a time for a given date and can account for holidays. WeekWeft asks a different question across a series. For each permitted number of changes, how low can the largest burden go while every site can attend every week? It requires manual holiday exclusions. Product documentation informed the use case. Comparisons below are with explicit scheduling rules only.

## Architecture and correctness

1. The CLI and browser worker use the same engine. For each week and slot, convert UTC minutes to local days and times with [pinned transitions](DATA.md). Count unavailable minutes and minutes outside preference separately. Evaluate the half-open interval minute by minute, so repeated wall minutes count twice when occupied twice and nonexistent minutes contribute nothing. Keep rejected options for inspection.
2. A reverse pass computes the least number of future slot switches for each possible previous slot. If a week is empty no solution exists. Otherwise the minimum over possible initial slots gives the exact switch threshold. A greedy baseline picks the best running score among options that can still finish within budget. It knows all future feasibility constraints.
3. Minimise in order the largest site count, sum of those counts, sum of off-hours minutes, switches and chronological slot-index vector. All rows weigh equally even if they share a zone. Dynamic programming stores the vector of counts and last slot. For identical keys, a prefix with no more switches and no more minutes dominates. For equal pairs retain the earlier path. Any common suffix has identical incremental costs and cannot undo that ordering. Base-eight path codes use at most 48 bits.
4. An entire slot can be removed if a single substitute is feasible whenever it is, never adds a site hit, and strictly improves the total, minutes or index in that order at each replacement. Replacing all occurrences by the same substitute cannot introduce a change. Lower bounds from separate suffix minima are optimistic even when no one suffix attains all minima. A prefix worse than the best known plan at its minimum possible change count cannot win at any looser limit. Propagate complete solutions from smaller to larger budgets.
5. Worst-case work grows rapidly with the number of sites. Before pruning there can be up to slots × weeks × (weeks + 1)^sites keys including changes per layer. Stop with an explicit error at more than 120,000 retained labels in a layer or 5,000,000 expansion attempts. No partial schedule is reported. Reducing the case changes the question. Neither the performance sample nor the limits guarantee completion on arbitrary inputs or low-memory devices.

## Recorded checks

| Gate | Observed result |
|---|---|
| [Exhaustive search](evidence/oracle.json) | Seed 572031. 540 generated, 14 edge and 4 medium cases. All 2,041 budget answers matched over 1,090,776 paths, including 467 infeasible budgets and 411 ties reaching the path rule. Checked 24,733 local intervals. Rejected 18 damaged results. |
| [Larger problems](evidence/milp.json) | SciPy with HiGHS independently matched all 7 selected budgets including 16 weeks × 8 slots × 6 sites and one impossible case. Rejected 12 corruptions. |
| [Clock rules](evidence/zones.json) | 598 names including aliases, 2,530 changes including 26 half-hour changes. Twelve government-rule transitions and 18 local starts checked separately. |
| [Baseline comparison](evidence/comparison.json) | 100 cases, 93 feasible. Highest count improved over greedy in 42, tied in 51. Fixed feasible in 89, improved over fixed in 50, tied in 39. Four feasible only with changes. Seven infeasible at the selected limit. |
| [Performance](evidence/stress.json) | Six 16 × 8 × 6 runs, 147.101–707.611 ms per solve, process peak 261,512 KiB. Gates 8 s each and 384 MiB peak. |
| CLI and interface | 21 Node test groups, independent replay, damaged files, duplicate and rounded inputs, no overwrite, keyboard, both languages, wrong-offset guard, import reset and five downloads under Chromium. |

The comparison uses six named cases and 90 generated cases with seed 172911, plus four forced rotations added after reviewing the initial 96 cases for missing fixed-slot failures. All rules share inputs, clock data, time constraints, exclusions and the same switch ceiling. Fixed always uses zero switches. The exact zero-budget answer is its best achievable score. Timing covers the combined computation, including all greedy baselines. There is no speed comparison. In **15** feasible cases the exact plan costs more total off-hours minutes than greedy. These are constructed tests with correlated examples. The fractions do not estimate population frequencies.

The first search implementation hit a resource cap on the large workload. The final version merges dominated prefixes and substitutes globally inferior slots. The stress evidence retains the inputs. Resource-limit tests also lower work caps deliberately to exercise refusal. Measurement used Linux x86-64, one logical CPU on an AMD EPYC 9V74 and a 224 MiB Node old-space cap. Resident memory includes the rest of the process and is a cumulative peak. [Comparison timing](evidence/timing.json) and stress times vary by machine.

The independent Python programs calculate local intervals with ZoneInfo from the same pinned data. Agreement cannot detect a shared error in that release. The larger reference chooses a binary assignment per available week and slot, with one assignment per week, switch indicators, a switch cap and a maximum count variable bounding each row. It locks successive optima, then resolves path ties in four-week blocks. Each solve requires a certified result within six seconds with zero requested relative gap. The rounded integer result is rechecked. This is a numerical cross-check on the selected examples.

## Reproduce

From a clean tree on Linux with the versions in [runtime.lock](runtime.lock), Chromium on PATH and CPU 0 available, use Bash. The Python packages are optional test and data-generation tools. Installation requires a package source or an existing wheel cache. The application and fixtures work offline.

```bash
set -euo pipefail
python3 -m venv ../checks
source ../checks/bin/activate
python -m pip install -r requirements.txt
node --test verify.mjs
node cli.mjs demo | cmp - evidence/demo.json
node cli.mjs sample published | cmp - evidence/published.json
python -I -B check-cli.py
for check in zones oracle milp; do
  python -I -B "$check.py" | cmp - "evidence/$check.json"
done
taskset -c 0 node --max-old-space-size=224 benchmark.mjs | cmp - evidence/comparison.json
taskset -c 0 node --max-old-space-size=224 benchmark.mjs --stress
python -B browser.py ../screenshots
python -I -B release.py ../WeekWeft.zip
```

Use a fresh output path each time. The archive adds a per-file SHA-256 manifest. The browser test serves the static allowlist at the project path, checks reload, visible controls, keyboard interaction, labels and page width at 1366, 768, 390 and 320 pixels, and compares all served assets with local bytes. During import and download the browser is offline. The CLI replays exported bytes using the draft's own UUID and creation stamp. These checks do not establish screen-reader conformance, physical device compatibility, delivery to a calendar client or human preference. No invitations are sent.
