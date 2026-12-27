import {solve} from './engine.mjs'
export const byteLimit=16384
const pretty=v=>JSON.stringify(v,null,2)+'\n'
function fail(){throw Error('Invalid input JSON / 输入 JSON 无效')}
// JSON.parse normally keeps the last duplicate, which could conceal a constraint.
export function parse(text){
  if(typeof text!=='string'||text.length>byteLimit||new TextEncoder().encode(text).length>byteLimit)fail()
  let obj
  try{obj=JSON.parse(text)}catch{fail()}
  // Reject lexical rounding or underflow before using any integer.
  const bare=text.replace(/"(?:[^"\\]|\\.)*"/g,' ')
  if(/[0-9][.eE]/.test(bare))fail()
  const stack=[]
  for(const match of text.matchAll(/"(?:[^"\\]|\\.)*"|[{}]/g)){
    const token=match[0]
    if(token==='{')stack.push(new Set())
    else if(token==='}')stack.pop()
    else if(/^\s*:/.test(text.slice(match.index+token.length))){
      const key=JSON.parse(token),set=stack.at(-1)
      if(set.has(key))throw Error('Duplicate JSON key / 字段重复')
      set.add(key)
    }
  }
  return obj
}
function canonical(spec){
  const {start,weeks,minutes,budget,slots,sites,blocks}=spec
  return {start,weeks,minutes,budget,slots,sites:sites.map(({zone,available,preferred,days})=>({zone,available,preferred,days})),
    blocks:blocks.map(({week,slot})=>({week,slot})).sort((a,b)=>a.week-b.week||slots.indexOf(a.slot)-slots.indexOf(b.slot))}
}
export function plan(spec){
  const result=solve(spec)
  return {spec:canonical(spec),...result}
}
export const selected=r=>r.frontier[r.spec.budget]
export function summary(r){
  const pick=selected(r)
  const {version,minimum,gaps,spec}=r
  return {version,minimum,gaps,budget:spec.budget,selected:pick,
    fixedWorst:r.frontier[0]?.worst??null,greedyWorst:r.greedy[spec.budget]?.worst??null,
    utc:pick?pick.path.map((j,i)=>r.table[i][j].start):[]}
}
const icsTime=s=>s.slice(0,16).replace(/[-:]/g,'')+'00Z'
export function calendar(r,id=crypto.randomUUID(),time=new Date().toISOString().slice(0,19).replace(/[-:]/g,'')+'Z'){
  const pick=selected(r)
  if(!pick)throw Error('No schedule / 无可行排期')
  if(!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(id)||!/^\d{8}T\d{6}Z$/.test(time))fail()
  const raw=time.replace(/^(....)(..)(..)T(..)(..)(..)Z$/,'$1-$2-$3T$4:$5:$6Z')
  if(new Date(raw).toISOString().slice(0,19)+'Z'!==raw)fail()
  const lines=['BEGIN:VCALENDAR','VERSION:2.0','PRODID:-//WeekWeft//Meeting planner 1//EN']
  pick.path.forEach((j,i)=>{
    const item=r.table[i][j]
    lines.push('BEGIN:VEVENT','UID:'+id+'-'+(i+1),'DTSTAMP:'+time,'DTSTART:'+icsTime(item.start),
      'DTEND:'+icsTime(item.end),'SUMMARY:Team meeting '+(i+1)+' of '+pick.path.length,
      'STATUS:TENTATIVE','TRANSP:TRANSPARENT','END:VEVENT')
  })
  return [...lines,'END:VCALENDAR',''].join('\r\n')
}
export function files(r){
  const schedules=['week,selected,slot,utc_start,utc_end,blocked,feasible,site,zone,local_start,local_end,unavailable_minutes,outside_preference_minutes']
  const {spec,table,frontier}=r,pick=selected(r)
  table.forEach((row,w)=>row.forEach((cell,j)=>cell.local.forEach((v,i)=>{
    schedules.push([w+1,Number(pick?.path[w]===j),spec.slots[j],cell.start,cell.end,Number(cell.blocked),Number(cell.feasible),
      i+1,spec.sites[i].zone,v.start,v.end,v.bad,v.off].join(','))
  })))
  const scores=['budget,feasible,changes,worst_site_count,affected_site_meetings,off_minutes,greedy_worst,'+spec.sites.map((_,i)=>'site_'+(i+1)).join(',')]
  frontier.forEach((p,b)=>scores.push([b,Number(!!p),p?.changes,p?.worst,p?.total,p?.minutes,r.greedy[b]?.worst,...(p?.counts??spec.sites.map(()=>null))].join(',')))
  return {'input.json':pretty(spec),'audit.json':pretty(r),'times.csv':schedules.join('\n')+'\n','budgets.csv':scores.join('\n')+'\n'}
}
