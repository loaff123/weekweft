// WeekWeft. UTC epoch minutes and a fixed transition snapshot are the sole clocks.
import {zones,version} from './zones.mjs'
const DAY=1440,WEEK=7*DAY
const two=x=>String(x).padStart(2,'0')
const stamp=m=>new Date(m*60000).toISOString().slice(0,16)
function check(ok,msg){if(!ok) throw Error(msg)}
function shape(obj,list){
  check(obj&&typeof obj==='object'&&!Array.isArray(obj)&&
    Object.keys(obj).length===list.length&&list.every(k=>Object.hasOwn(obj,k)),
    'Expected fields / 需要字段 '+list.join(', '))
}
function integer(x,min,max,name){
  check(Number.isSafeInteger(x)&&x>=min&&x<=max,name+' ∈ ['+min+', '+max+']')
}
function time(s){
  check(typeof s==='string'&&/^([01]\d|2[0-3]):[0-5]\d$/.test(s),'HH:MM (00:00–23:59)')
  return Number(s.slice(0,2))*60+Number(s.slice(3))
}
function windowOf(s){
  check(typeof s==='string'&&s.length===11&&s[5]==='-','HH:MM-HH:MM')
  const from=time(s.slice(0,5)),to=s.slice(6)==='24:00'?DAY:time(s.slice(6))
  check(from!==to,'Empty window / 时段起止不能相同')
  return minute=>from<to?from<=minute&&minute<to:from<=minute||minute<to
}
function slot(s){
  check(typeof s==='string','Slot / 候选时间')
  return /^[1-5]@/.test(s)?Number(s[0])*DAY+time(s.slice(2)):time(s)
}
function prepare(spec){
  shape(spec,['start','weeks','minutes','budget','slots','sites','blocks'])
  const {start,weeks,minutes,budget,slots,sites,blocks}=spec
  check(typeof start==='string'&&/^202[4-9]-\d\d-\d\d$/.test(start),'YYYY-MM-DD (2024–2029)')
  const day=Date.parse(start+'T00:00Z')/60000
  check(Number.isInteger(day)&&stamp(day).slice(0,10)===start,'Invalid date / 日期无效')
  integer(weeks,1,16,'Weeks / 周数')
  integer(minutes,15,180,'Minutes / 分钟')
  integer(budget,0,weeks-1,'Changes / 改时次数')
  check(Array.isArray(slots)&&slots.length>=1&&slots.length<=8,'1–8 UTC slots / 候选时间')
  const times=Array.from(slots,slot)
  check(times.every((v,i)=>!i||v>times[i-1]),'Order unique UTC slots / 时间须递增且不重复')
  check(Array.isArray(sites)&&sites.length>=2&&sites.length<=6,'2–6 sites / 地区')
  const people=Array.from(sites,(site,i)=>{
    shape(site,['zone','days','available','preferred'])
    const {zone,days,available,preferred}=site
    check(typeof zone==='string'&&Object.hasOwn(zones,zone),'Unknown zone / 未知时区 #'+(i+1))
    check(typeof days==='string'&&/^[1-7]{1,7}$/.test(days)&&[...days].every((v,k)=>!k||days[k-1]<v),'Weekdays / 星期 1234567')
    return {transitions:zones[zone],days,can:windowOf(available),like:windowOf(preferred)}
  })
  check(Array.isArray(blocks)&&blocks.length<=weeks*slots.length,'Invalid blocks / 禁用项无效')
  const disabled=new Set()
  for(const item of blocks){
    shape(item,['week','slot'])
    integer(item.week,1,weeks,'Week / 周次')
    const j=slots.indexOf(item.slot),key=(item.week-1)*8+j
    check(j>=0&&!disabled.has(key),'Unknown or duplicate block / 禁用时间缺失或重复')
    disabled.add(key)
  }
  return {day,times,people,disabled}
}
function local(m,offset){
  const d=Math.abs(offset)
  return stamp(m+offset)+(offset<0?'-':'+')+two(Math.floor(d/60))+':'+two(d%60)
}
function observe(start,minutes,{transitions:t,can,like,days}){
  let i=0,bad=0,off=0
  while(i+1<t.length&&t[i+1][0]<=start)i++
  const first=t[i][1]
  for(let u=start;u<start+minutes;u++){
    if(i+1<t.length&&t[i+1][0]===u)i++
    const wall=u+t[i][1],minute=wall%DAY,weekday=(Math.floor(wall/DAY)+3)%7+1
    if(!days.includes(String(weekday))||!can(minute)) bad++
    if(!like(minute)) off++
  }
  if(i+1<t.length&&t[i+1][0]===start+minutes)i++
  return {start:local(start,first),end:local(start+minutes,t[i][1]),bad,off}
}
export function matrix(spec){
  const {day,times,people,disabled}=prepare(spec)
  return Array.from({length:spec.weeks},(_,w)=>times.map((v,j)=>{
    const start=day+w*WEEK+v,blocked=disabled.has(w*8+j)
    const local=people.map(p=>observe(start,spec.minutes,p))
    return {slot:j,start:stamp(start)+'Z',end:stamp(start+spec.minutes)+'Z',blocked,
      feasible:!blocked&&local.every(v=>!v.bad),local}
  }))
}
const compare=(a,b)=>a.worst-b.worst||a.total-b.total||a.minutes-b.minutes||
  a.changes-b.changes||a.code-b.code
const min=(a,b)=>!a?b:!b?a:compare(a,b)<=0?a:b
function initial(k){
  return {counts:Array(k).fill(0),worst:0,total:0,minutes:0,changes:0,code:0,last:-1}
}
function step(s,c){
  const counts=s.counts.map((v,i)=>v+c.hits[i])
  return {counts,worst:Math.max(...counts),total:s.total+c.total,minutes:s.minutes+c.minutes,
    changes:s.changes+Number(s.last>=0&&s.last!==c.slot),code:8*s.code+c.slot,last:c.slot}
}
function output(s,n){
  if(!s)return null
  const {counts,worst,total,minutes,changes,code}=s
  return {counts,worst,total,minutes,changes,path:[...code.toString(8).padStart(n,'0')].map(Number)}
}
export const limits=Object.freeze({layer:120000,edges:5000000})
function stop(){throw Error('Search limit. Reduce slots or weeks / 超出计算上限，请减少候选时间或周数')}
export function solve(spec,{layer=limits.layer,edges=limits.edges}={}){
  integer(layer,1,limits.layer,'State cap')
  integer(edges,1,limits.edges,'Edge cap')
  const table=matrix(spec),n=spec.weeks,k=spec.sites.length,m=spec.slots.length
  const rows=table.map(row=>row.filter(c=>c.feasible).map(c=>{
    const hits=c.local.map(v=>Number(v.off>0))
    return {slot:c.slot,hits,total:hits.reduce((a,b)=>a+b),minutes:c.local.reduce((a,b)=>a+b.off,0)}
  }))
  const gaps=rows.flatMap((r,i)=>r.length?[]:[i+1])
  const empty=()=>Array(n).fill(null)
  const stats={edges:0,peak:0,pruned:0}
  const result={version,table,gaps,minimum:null,frontier:empty(),greedy:empty(),stats}
  if(gaps.length) return result
  // suffix[i] gives exact minimum switches from each prior slot and separate
  // optimistic lower bounds on remaining burden. These minima need not coincide.
  const suffix=Array(n+1)
  suffix[n]={next:Array(m).fill(0),hits:Array(k).fill(0),minutes:0,total:0}
  for(let i=n-1;i>=0;i--){
    const r=rows[i],f=suffix[i+1]
    suffix[i]={
      next:Array.from({length:m},(_,j)=>Math.min(...r.map(c=>Number(j!==c.slot)+f.next[c.slot]))),
      hits:f.hits.map((x,j)=>x+Math.min(...r.map(c=>c.hits[j]))),
      minutes:f.minutes+Math.min(...r.map(c=>c.minutes)),
      total:f.total+Math.min(...r.map(c=>c.total))
    }
  }
  const required=Math.min(...suffix[0].next)
  result.minimum=required
  const incumbent=empty()
  for(let b=required;b<n;b++){
    let s=initial(k)
    for(const [i,row] of rows.entries()){
      let pick=null
      for(const c of row){
        const t=step(s,c)
        if(t.changes+suffix[i+1].next[t.last]<=b)pick=min(pick,t)
      }
      s=pick
    }
    result.greedy[b]=output(s,n)
    incumbent[b]=min(incumbent[b-1],s)
  }
  // Replacing every occurrence of one slot by the same alternative cannot
  // create a switch. Require a componentwise improvement, or a strictly
  // better minutes/index tie break, in every week where the slot can occur.
  const dominated=new Set()
  for(let j=0;j<m;j++)for(let h=0;h<m;h++)if(h!==j&&rows.every(row=>{
    const a=row.find(c=>c.slot===j)
    if(!a)return true
    const b=row.find(c=>c.slot===h)
    return b&&b.hits.every((v,k)=>v<=a.hits[k])&&
      (b.total<a.total||b.minutes<a.minutes||b.minutes===a.minutes&&h<j)
  })){dominated.add(j);break}
  stats.dominated=dominated.size
  const search=rows.map(row=>row.filter(c=>!dominated.has(c.slot)))
  // Base-8 codes and mixed-radix keys are exact integers for these limits.
  let states=[initial(k)]
  for(const [i,row] of search.entries()){
    const next=new Map(),f=suffix[i+1]
    let size=0
    for(const s of states)for(const c of row){
      if(++stats.edges>edges)stop()
      const t=step(s,c),need=t.changes+f.next[t.last]
      const best=incumbent[need]
      let worst=0,key=0
      for(let j=0;j<k;j++){
        worst=Math.max(worst,t.counts[j]+f.hits[j])
        key=(n+1)*key+t.counts[j]
      }
      // Every possible final budget >= need has an incumbent at least as good.
      if(compare({worst,total:t.total+f.total,minutes:t.minutes+f.minutes,changes:need,code:0},best)>0){
        stats.pruned++;continue
      }
      // When exposure counts and last slot coincide, suffixes are identical.
      // Keep the nondominated pairs of (switches, minutes), resolving equal
      // pairs by their prefix code. Removing a label never alters a tie.
      key=key*m+t.last
      const group=next.get(key)
      if(!group)next.set(key,[t])
      else{
        if(group.some(v=>v.changes<=t.changes&&compare(v,t)<=0))continue
        for(let j=group.length-1;j>=0;j--){
          if(t.changes<=group[j].changes&&compare(t,group[j])<0){
            group.splice(j,1);size--
          }
        }
        group.push(t)
      }
      if(++size>layer)stop()
      stats.peak=Math.max(stats.peak,size)
    }
    states=[]
    for(const group of next.values())states.push(...group)
  }
  for(const s of states.values())incumbent[s.changes]=min(incumbent[s.changes],s)
  for(let b=required;b<n;b++){
    incumbent[b]=min(incumbent[b],incumbent[b-1])
    result.frontier[b]=output(incumbent[b],n)
  }
  return result
}
