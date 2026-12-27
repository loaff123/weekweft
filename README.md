# WeekWeft

[Open the planner](https://loaff123.github.io/weekweft/) · [简体中文](#简体中文)

In the eight-week example, the best fixed UTC slot gives Melbourne eight calls outside its preferred hours. Two changes bring the highest count down to four. A third change saves another hour across the three sites.

WeekWeft plans a weekly meeting across time zones. Give it local availability, preferred hours and a shortlist of UTC slots. It finds the smallest possible burden on the worst-affected site for each limit on rescheduling. One minute outside preference counts as an affected meeting. Every minute must still be available.

## Try it offline

With Node.js 24.22.3, run these commands from the project directory. No package installation is needed for the planner.

```sh
node cli.mjs demo
node cli.mjs sample published
node cli.mjs run examples/relay.json rotation
node cli.mjs check examples/relay.json rotation
node --test verify.mjs
```

The output directory must be new. The [demo result](evidence/demo.json) uses 21:00 UTC for weeks 1–3, 12:00 for weeks 4–7 and 22:00 for week 8. The [published example](evidence/published.json) uses a real meeting time with illustrative preferences. It starts at 08:00 in London, 16:00 in Tokyo and 18:00 in Melbourne.

For a local browser session, run the following from the project directory and open [the local planner](http://127.0.0.1:8080/weekweft/).

```sh
python3 -B release.py --site ../preview/weekweft
python3 -m http.server 8080 --bind 127.0.0.1 --directory ../preview
```

1. Move **Allowed slot changes** from 0 to 3. The bars show how many off-hours calls the most affected site would have. A dash means no valid schedule.
2. Select a date. Expand an option to check local dates and offsets. Exclude a slot to recalculate the series. Try **The repeated 01:30** in week 2 to see two different instants with the same local time.
3. Edit constraints and calculate again, or import [a JSON example](examples/relay.json). Download the input, audit, all candidate times, budget comparison or draft calendar. The browser computes locally and makes no calendar requests. Refreshing clears edits.

## Plan format

Use UTF-8 JSON up to 16 KiB, with exactly the fields in the example. Use integer literals for numbers.

| Field | Meaning |
|---|---|
| start, weeks, minutes | First UTC anchor date in 2024–2029, 1–16 weekly occurrences, each 15–180 elapsed minutes |
| slots | 1–8 distinct starts in chronological order. Use HH:MM on the anchor day or 1@HH:MM through 5@HH:MM on later days |
| budget | Maximum changes between adjacent slot choices, from zero to weeks minus one. A local clock change alone costs nothing |
| sites | 2–6 equal-weight rows. Each has an IANA zone, local days in increasing order (Monday 1 through Sunday 7), available and preferred |
| available, preferred | Local HH:MM-HH:MM intervals. End excluded. Overnight is allowed, with each minute tested on its own local date. Use 00:00-24:00 for all day |
| blocks | Pairs of one-based week and exact slot. They move with the anchor. Remove old blocks before deleting slots or weeks |

The audit includes zero-based slot indices, all budgets and local timestamps with offsets. A missing week has no available option. Otherwise the planner gives the minimum changes required. Infeasible plans have no calendar file. Draft events are tentative, transparent and separate. Importing twice may create duplicates. Check against the original trusted input. File checks detect inconsistencies and do not authenticate the author.

**Limits.** Preferences are assumptions. The model has one daily interval of each kind per row, no automatic holidays, calendar sync, participant counts or partial attendance. Check current clock rules before use. Search stops explicitly if the work limit is reached. The [technical report](REPORT.md) covers validation, trade-offs, limits and reproduction. See [clock sources](DATA.md) and [acceptance criteria](ACCEPTANCE.md).

No separate software licence is granted. Public-domain time-zone facts are described in DATA.md. No third-party software is bundled.

## 简体中文

默认案例里，固定 UTC 时段会让墨尔本连续八周在偏好时间外开会。允许改时两次后，纽约、伦敦和墨尔本分别受影响 1、4、4 次。第三次改时还能让三地合计少承担一小时。

在项目目录用 Node.js 24.22.3 运行 `node cli.mjs demo`，无需安装依赖。运行 `node cli.mjs sample published` 可复算一次公开会议的当地时间，地点与偏好为示例。上方命令可启动本地网页。点“简体中文”，调整改时上限，选择日期检查全部时段，也可排除某个选项后重新计算。刷新会清空修改。

按 [输入样例](examples/relay.json) 准备不超过 16 KiB 的 UTF-8 JSON。支持 2 至 6 个等权地区、1 至 16 周、每周 1 至 8 个候选时间，每次 15 至 180 分钟。起始日按 UTC，年份限 2024 至 2029。比如周一起算时，`2@00:00` 表示 UTC 周三零点。排除项跟随周次移动。星期一至日用 1 至 7 表示，按实际当地日期逐分钟检查。允许跨午夜，结束时刻不计入。

任何一分钟超出允许时段都会使该候选失效。超出偏好时段一分钟就计一次受影响会议。先降低单个地区最多受影响的次数，再依次减少受影响地区场次、偏好外总分钟数和实际改时次数。当地调钟不算改时。搜索超限会报错。偏好不代表实际出席意愿，节假日需手动排除，使用前请复核时区规则。

运行 `node cli.mjs run examples/relay.json rotation` 导出至新目录，再用 `node cli.mjs check examples/relay.json rotation` 核对。网页和命令行均不连接个人日历。日历草稿只含独立的暂定事件，重复导入可能产生重复记录。详见[验证报告](REPORT.md)和[数据说明](DATA.md)。本项目未另授软件许可。
