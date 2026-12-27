import assert from 'node:assert/strict'
import {solve} from './engine.mjs'
import {examples} from './examples.mjs'
const seed=172911
let state=seed
const rand=n=>Math.floor(((state=(Math.imul(1664525,state)+1013904223)>>>0)/4294967296)*n)
const pick=a=>a[rand(a.length)]
function check(r,b,p){
  if(!p){assert(r.minimum===null||b<r.minimum);return}
  const counts=r.table[0][0].local.map(()=>0)
  let minutes=0,changes=0
  assert.equal(p.path.length,r.table.length)
  p.path.forEach((j,i)=>{
    const c=r.table[i][j];assert(c.feasible)
    if(i&&p.path[i-1]!==j)changes++
    c.local.forEach((v,k)=>{counts[k]+=Number(v.off>0);minutes+=v.off})
  })
  assert(changes<=b)
  assert.deepEqual(p,{path:p.path,counts,minutes,changes,worst:Math.max(...counts),total:counts.reduce((a,b)=>a+b)})
}
function inputs(){
  const regions=[
    ['America/New_York','Europe/London','Australia/Melbourne'],
    ['America/Los_Angeles','America/Chicago','Europe/Paris','Asia/Kolkata'],
    ['Pacific/Auckland','Asia/Tokyo','Asia/Kathmandu','Europe/Lisbon'],
    ['America/Sao_Paulo','Africa/Nairobi','Europe/Berlin'],
    ['Australia/Perth','Asia/Shanghai','Asia/Kathmandu','America/Vancouver']
  ]
  return [...Object.values(examples),...Array.from({length:90},(_,i)=>{
    const weeks=5+rand(5),slots=pick([
      ['06:00','09:00','13:00','16:00','20:00'],
      ['07:00','11:00','12:00','20:00','21:00','22:00'],
      ['00:00','07:00','14:00','2@06:00','2@16:00'],
      ['01:30','06:00','15:30','20:45']
    ])
    const sites=regions[i%regions.length].map(zone=>({zone,days:'12345',
      preferred:pick(['08:00-17:30','09:00-17:00','07:30-18:30','10:00-19:00']),
      available:i%4===0?'06:00-23:00':'00:00-24:00'}))
    const blocks=[]
    if(i%3!==0)for(let w=1;w<=weeks;w++)if(rand(3)===0)blocks.push({week:w,slot:pick(slots)})
    return {start:pick(['2026-10-14','2027-03-03','2027-09-29','2028-03-01']),weeks,
      minutes:pick([30,45,60,90]),budget:1+rand(3),slots,sites,blocks}
  }),...[1,2,3,4].map(i=>({...examples.forced,minutes:15*i+15,budget:2,
    blocks:[{week:i,slot:'11:00'},{week:i+2,slot:'21:00'},{week:i+4,slot:'11:00'}]}))]
}
function trial(){
  const specs=inputs()
  assert.equal(new Set(specs.map(x=>JSON.stringify(x))).size,specs.length)
  const counts={total:specs.length,feasible:0,greedyBetter:0,greedyWorstTies:0,greedyMore:0,
    fixedFeasible:0,fixedMore:0,fixedWorstTies:0,minimaxMoreMinutesThanGreedy:0}
  const timings=[]
  const panels=specs.map(spec=>{
    const start=performance.now(),r=solve(spec),ms=performance.now()-start
    assert(ms<8000);timings.push(ms)
    const b=spec.budget,exact=r.frontier[b],greedy=r.greedy[b],fixed=r.frontier[0]
    check(r,b,exact);check(r,b,greedy);check(r,0,fixed)
    if(exact){
      counts.feasible++
      if(greedy.worst>exact.worst)counts.greedyMore++
      else if(greedy.worst===exact.worst)counts.greedyWorstTies++
      else counts.greedyBetter++
      if(exact.minutes>greedy.minutes)counts.minimaxMoreMinutesThanGreedy++
      if(fixed){
        counts.fixedFeasible++
        assert(fixed.worst>=exact.worst)
        if(fixed.worst>exact.worst)counts.fixedMore++
        else counts.fixedWorstTies++
      }
    }
    return {spec,exact,greedy,fixed}
  })
  assert.equal(counts.greedyBetter,0)
  timings.sort((a,b)=>a-b)
  console.log(JSON.stringify({seed,counts,panels},null,2))
  console.error(JSON.stringify({node:process.version,medianMs:(timings[49]+timings[50])/2,maxMs:timings.at(-1)},null,2))
}
function stress(){
  const results=[]
  for(const [i,start] of ['2024-03-06','2025-09-17','2026-10-14','2027-03-03','2028-03-01','2029-09-12'].entries()){
    const sites=['America/Los_Angeles','America/New_York','Europe/Berlin','Asia/Kolkata','Asia/Tokyo','Australia/Melbourne'].map(zone=>({
      zone,available:'00:00-24:00',preferred:'08:00-18:00',days:'1234567'}))
    const slots=['00:00','07:00','08:00','12:00','16:00','20:00','2@08:00','2@20:00']
    const spec={start,weeks:16,budget:4,minutes:30+15*i,sites,slots,blocks:[{week:i+1,slot:'08:00'}]}
    const before=performance.now(),r=solve(spec),ms=performance.now()-before
    r.frontier.forEach((v,j)=>check(r,j,v))
    const peakKiB=process.resourceUsage().maxRSS
    results.push({spec,selected:r.frontier[4],...r.stats,ms:+ms.toFixed(3),peakKiB})
    console.error(i,ms,peakKiB,r.stats)
    assert(ms<8000&&peakKiB<393216)
  }
  console.log(JSON.stringify({env:[process.version,process.platform,process.arch],results},null,2))
}
if(process.argv[2]==='--stress')stress()
else trial()
