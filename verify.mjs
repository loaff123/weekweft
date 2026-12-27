import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {matrix,solve} from './engine.mjs'
import {examples} from './examples.mjs'

const all='00:00-24:00'
const site=(zone='UTC',preferred=all,available=all,days='1234567')=>
  ({zone,preferred,available,days})
const spec=(options={})=>({
  start:'2024-01-01',weeks:1,minutes:60,budget:0,slots:['09:00'],
  sites:[site(),site()],blocks:[],...options
})
const cell=(start,at,minutes,first)=>matrix(spec({
  start,minutes,slots:[at],sites:[first,site()]
}))[0][0]

test('calendar dates must be real, canonical and within the input range',()=>{
  for(const start of ['2023-12-31','2030-01-01','2025-02-29','2024-02-30',
    '2027-04-31','2027-13-01','2028-2-29','2026-01-01T00:00Z',null]){
    assert.throws(()=>matrix(spec({start})))
  }
  assert.equal(matrix(spec({start:'2028-02-29',weeks:2}))[1][0].start,'2028-03-07T09:00Z')
})

test('numeric limits, shape, types and cardinalities are enforced',()=>{
  for(const patch of [{weeks:0},{weeks:17},{weeks:'1'},{weeks:NaN},{weeks:1.5},
    {minutes:14},{minutes:181},{minutes:Infinity},{minutes:15.5},{minutes:'60'},
    {budget:-1},{budget:1},{budget:false},{budget:0.5},{slots:[]},{slots:Array(9).fill('01:00')},
    {sites:[site()]},{sites:Array(7).fill(site())},{sites:[null,site()]},
    {sites:[{...site(),extra:1},site()]},{extra:true},{blocks:null}]){
    assert.throws(()=>solve(spec(patch)))
  }
  const {blocks,...missing}=spec()
  assert.throws(()=>solve(missing))
  assert.throws(()=>solve(null))
})

test('slot offsets specify days in the week, sorted by elapsed UTC time',()=>{
  for(const slots of [['9:00'],['24:00'],['07:60'],['00:00Z'],['0@09:00'],
    ['6@07:30'],['1@24:00'],['23:00','23:00'],['08:30','08:29'],['1@00:00','23:59']]){
    assert.throws(()=>matrix(spec({slots})))
  }
  const row=matrix(spec({slots:['23:59','1@00:00','5@12:01']}))[0]
  assert.deepEqual(row.map(c=>c.start),['2024-01-01T23:59Z','2024-01-02T00:00Z','2024-01-06T12:01Z'])
})

test('reject unknown zones, malformed weekday sets and invalid time windows',()=>{
  for(const patch of [{zone:'Not/A_Zone'},{zone:'__proto__'},{zone:'constructor'},
    {days:''},{days:'0'},{days:'21'},{days:'118'},{days:'11'},{days:123},
    {available:'00:00-00:00'},{available:'24:00-02:00'},{preferred:'00:00-24:01'},
    {preferred:'9:00-17:00'},{preferred:'09:00/17:00'}]){
    assert.throws(()=>matrix(spec({sites:[{...site(),...patch},site()]})))
  }
})

test('blocks are unique one-based references to existing slots',()=>{
  const one={week:1,slot:'09:00'}
  for(const blocks of [[one,one],[{...one,week:0}],[{...one,week:3}],
    [{...one,slot:'10:00'}],[{...one,week:'1'}],[{...one,extra:1}]]){
    assert.throws(()=>solve(spec({weeks:2,blocks})))
  }
  const r=solve(spec({weeks:2,blocks:[one]}))
  assert.deepEqual(r.gaps,[1])
  assert.equal(r.table[0][0].blocked,true)
  assert(r.table[0][0].local.every(v=>!v.bad))
  assert.equal(r.table[1][0].feasible,true)
  assert.deepEqual(r.frontier,[null,null])
})

test('a half-open end can coincide with close, but one excess minute counts',()=>{
  const p=site('UTC','09:00-10:00','09:00-10:01')
  const row=matrix(spec({slots:['09:00','09:01','09:02'],sites:[p,site()]}))[0]
  assert.deepEqual(row.map(c=>[c.feasible,c.local[0].off,c.local[0].bad]),
    [[true,0,0],[true,1,0],[false,2,1]])
  const plan=solve(spec({slots:['09:01'],sites:[p,site()]})).frontier[0]
  assert.deepEqual([plan.worst,plan.total,plan.minutes],[1,1,1])
})

test('overnight windows use the local weekday at every occupied minute',()=>{
  const night=days=>site('UTC','23:00-01:00','22:00-02:00',days)
  const at=(duration,days)=>cell('2024-01-05','23:45',duration,night(days))
  assert.equal(at(15,'5').feasible,true)
  assert.equal(at(16,'5').local[0].bad,1)
  assert.equal(at(75,'56').feasible,true)
  assert.equal(at(76,'56').local[0].off,1)
  assert.equal(at(180,'56').local[0].bad,45)
})

test('spring gap skips wall minutes and the end uses its own offset',()=>{
  const ny=site('America/New_York','01:00-02:00','01:00-03:30','7')
  const short=cell('2027-03-14','06:30',30,ny).local[0]
  assert.deepEqual(short,{start:'2027-03-14T01:30-05:00',end:'2027-03-14T03:00-04:00',bad:0,off:0})
  const long=cell('2027-03-14','06:30',61,ny).local[0]
  assert.equal(long.end,'2027-03-14T03:31-04:00')
  assert.deepEqual([long.off,long.bad],[31,1])
})

test('fall fold counts repeated minutes and keeps the two 01:30 starts distinct',()=>{
  const [a,b]=matrix(examples.fold)[1]
  assert.deepEqual(a.local[0],{start:'2026-11-01T01:30-04:00',end:'2026-11-01T02:00-05:00',bad:0,off:0})
  assert.deepEqual(b.local[0],{start:'2026-11-01T01:30-05:00',end:'2026-11-01T03:00-05:00',bad:0,off:60})
  assert.equal(a.local[1].start,'2026-11-01T11:15+05:45')
  const ny=site('America/New_York','01:15-01:45','01:15-01:45','7')
  const folded=cell('2026-11-01','05:30',60,ny)
  assert.deepEqual([folded.local[0].off,folded.local[0].bad],[30,30])
})

test('Lord Howe changes by half an hour, and dates follow local midnight',()=>{
  const p=site('Australia/Lord_Howe','01:30-02:00','01:00-03:00','7')
  const c=cell('2027-04-03','14:45',45,p)
  assert.deepEqual(c.local[0],{start:'2027-04-04T01:45+11:00',end:'2027-04-04T02:00+10:30',bad:0,off:0})
})

test('the public Monday 07:00 UTC example spans London, Tokyo and Melbourne',()=>{
  const c=matrix(examples.published)[0][0]
  assert.deepEqual([c.start,c.end],['2025-03-31T07:00Z','2025-03-31T08:00Z'])
  assert.deepEqual(c.local.map(v=>v.start),['2025-03-31T08:00+01:00','2025-03-31T16:00+09:00','2025-03-31T18:00+11:00'])
})

test('fixed UTC time can move to another local weekday without a slot change',()=>{
  const r=solve(spec({start:'2027-03-03',weeks:6,slots:['13:00'],
    sites:['America/New_York','Europe/London','Australia/Melbourne'].map(z=>site(z))}))
  const clocks=r.table.map(([c])=>c.local.map(v=>v.start.slice(11,16)).join(' '))
  assert.deepEqual(clocks,['08:00 13:00 00:00','08:00 13:00 00:00','09:00 13:00 00:00',
    '09:00 13:00 00:00','09:00 14:00 00:00','09:00 14:00 23:00'])
  assert.equal(r.table[4][0].local[2].start,'2027-04-01T00:00+11:00')
  assert.equal(r.table[5][0].local[2].start,'2027-04-07T23:00+10:00')
  assert.equal(r.frontier[0].changes,0)
})

test('default fairness can cost aggregate minutes, then another change recovers them',()=>{
  const {frontier:f,greedy}=solve(examples.relay)
  assert.deepEqual(f.slice(0,4).map(v=>[v.worst,v.total,v.minutes,v.changes]),
    [[8,10,600,0],[5,8,480,1],[4,9,540,2],[4,8,480,3]])
  assert.deepEqual(f[2].counts,[1,4,4])
  assert.deepEqual(f[2].path,[3,3,3,1,1,1,1,4])
  assert.equal(greedy[2].worst,7)
  assert.deepEqual(f.at(-1),f[3])
})

test('a missing week and a low change cap are distinct failure modes',()=>{
  const a=solve(examples.closed),b=solve(examples.forced)
  assert.deepEqual(a.gaps,[1,2])
  assert.equal(a.minimum,null)
  assert(a.frontier.every(v=>v===null))
  assert.deepEqual(b.gaps,[])
  assert.equal(b.minimum,2)
  assert.equal(b.frontier[1],null)
  assert.equal(b.greedy[1],null)
  assert.equal(b.frontier[2].changes,2)
})

test('total affected meetings take priority over total minutes',()=>{
  const s=spec({slots:['09:00','10:00'],sites:[site('UTC','09:00-10:59'),site('UTC','10:00-10:59')]})
  const r=solve(s)
  assert.deepEqual(r.table[0].map(c=>c.local.map(p=>p.off)),[[0,60],[1,1]])
  assert.deepEqual(r.frontier[0].path,[0])
})

test('minutes break a tie before the number of changes',()=>{
  const s=spec({weeks:2,slots:['08:59','09:59'],sites:[site('UTC','09:00-10:00'),site()],
    blocks:[{week:2,slot:'08:59'}]})
  const [fixed,rotated]=solve(s).frontier
  assert.deepEqual([fixed.path,fixed.minutes],[[1,1],118])
  assert.deepEqual([rotated.path,rotated.minutes],[[0,1],60])
})

test('chronological ties keep leading zeros and favour the first possible slot',()=>{
  const p=solve(examples.rotate).frontier.at(-1)
  assert.deepEqual(p.path,[0,0,0,0,1,1,1,1])
  assert.equal(p.changes,1)
  assert.deepEqual(p.counts,[4,4,0])
})

test('maximum code and date bounds preserve the final slot and elapsed duration',()=>{
  const slots=['00:00','01:00','02:00','03:00','04:00','05:00','06:00','5@23:59']
  const s=spec({start:'2029-12-31',weeks:16,budget:15,minutes:180,slots,
    sites:Array.from({length:6},()=>site()),
    blocks:Array.from({length:16},(_,i)=>slots.slice(0,7).map(slot=>({week:i+1,slot}))).flat()})
  const r=solve(s)
  assert.deepEqual(r.frontier[15].path,Array(16).fill(7))
  assert.equal(r.table[15][7].end,'2030-04-21T02:59Z')
})

function score(r){return [r.worst,r.total,r.minutes,r.changes,...r.path]}
function noWorse(a,b){
  const x=score(a),y=score(b),i=x.findIndex((v,j)=>v!==y[j])
  assert(i===-1||x[i]<y[i])
}
function replay(table,p,cap){
  const counts=Array(table[0][0].local.length).fill(0)
  let minutes=0,changes=0
  assert.equal(p.path.length,table.length)
  p.path.forEach((j,i)=>{
    const c=table[i][j]
    assert(c.feasible&&!c.blocked)
    changes+=Number(i>0&&j!==p.path[i-1])
    c.local.forEach(({bad,off},k)=>{
      assert.equal(bad,0)
      counts[k]+=Number(off>0)
      minutes+=off
    })
  })
  assert(changes<=cap)
  assert.deepEqual(p.counts,counts)
  assert.deepEqual([p.worst,p.total,p.minutes,p.changes],
    [Math.max(...counts),counts.reduce((a,b)=>a+b),minutes,changes])
}

test('all examples replay every budget, both paths and all hard constraints',()=>{
  for(const [id,s] of Object.entries(examples)){
    const disk=JSON.parse(readFileSync(new URL('./examples/'+id+'.json',import.meta.url),'utf8'))
    assert.deepEqual(disk,s)
    const {frontier,greedy,minimum,table}=solve(s)
    assert.equal(frontier.length,s.weeks)
    assert.equal(greedy.length,s.weeks)
    for(let b=0;b<s.weeks;b++){
      if(minimum===null||b<minimum){
        assert.equal(frontier[b],null)
        assert.equal(greedy[b],null)
        continue
      }
      replay(table,frontier[b],b)
      replay(table,greedy[b],b)
      noWorse(frontier[b],greedy[b])
      if(b>minimum) noWorse(frontier[b],frontier[b-1])
    }
    assert.deepEqual(s,disk)
    assert.deepEqual(solve({...s,budget:0}).frontier,frontier)
  }
})

test('six disjoint preferences attain the counting bound for 16 weeks',()=>{
  const slots=Array.from({length:6},(_,i)=>'0'+i+':00')
  const sites=slots.map((x,i)=>site('UTC',x+'-0'+(i+1)+':00'))
  const s=spec({weeks:16,budget:15,slots,sites})
  const {frontier}=solve(s)
  assert.equal(frontier[4].worst,16)
  assert.equal(frontier[5].worst,14)
  assert.equal(frontier[15].total,80)
  assert.equal(frontier[15].changes,5)
})

test('reduced work budgets trigger refusal and cannot raise the hard limits',()=>{
  assert.throws(()=>solve(examples.relay,{layer:2}),/Search limit/)
  assert.throws(()=>solve(examples.relay,{edges:5}),/Search limit/)
  assert.throws(()=>solve(examples.relay,{edges:5000001}),/Edge cap/)
  assert.throws(()=>solve(examples.relay,{layer:120001}),/State cap/)
})
