import {examples} from './examples.mjs'
import {zones} from './zones.mjs'
import {calendar,files,selected} from './export.mjs'
const $=id=>document.getElementById(id)
const el=(tag,text='',cls='')=>{
  const node=document.createElement(tag)
  node.className=cls;node.textContent=text
  return node
}
const put=(id,v)=>$(id).textContent=v
const words=Array.from(document.querySelectorAll('[data-zh]'),n=>[n,n.textContent])
const t=(en,cn)=>zh?cn:en
let zh=false,id='relay',saved=examples.relay,active=null,blocks=[],week=0,generation=0,worker
let state='busy',message='',changed=false,cap=2
function shortName({zone}){
  if(zone.startsWith('Etc/GMT')){
    const minutes=zones[zone][0][1]
    return 'UTC'+(minutes<0?'−':'+')+String(Math.abs(minutes)/60).padStart(2,'0')+':00'
  }
  return zone.split('/').pop().replaceAll('_',' ')
}
function zoneName(site){
  const list=active.spec.sites,name=shortName(site)
  if(list.filter(v=>shortName(v)===name).length===1)return name
  return '#'+(list.indexOf(site)+1)+' '+(site.zone.startsWith('Etc/GMT')?name:site.zone)
}
const date=s=>zh?Number(s.slice(5,7))+'月'+Number(s.slice(8,10))+'日':
  ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'][Number(s.slice(5,7))-1]+' '+Number(s.slice(8,10))
function weekday(s){
  const i=new Date(s.slice(0,10)+'T00:00Z').getUTCDay()
  return zh?'周'+'日一二三四五六'[i]:['Sun','Mon','Tue','Wed','Thu','Fri','Sat'][i]
}
function options(){
  const names=zh?['三地轮换','公开会议时间','跨日时段','至少改时两次','重复的 01:30','无共同时间']:
    ['Three-city rotation','Published event','Two weekdays','Two changes needed','The repeated 01:30','No shared time']
  $('example').replaceChildren(...Object.keys(examples).map((k,i)=>new Option(names[i],k)))
  if(id==='file')$('example').add(new Option(t('Imported plan','导入的计划'),'file'))
  $('example').value=id
}
function readSites(){
  return Array.from($('sites').children,row=>Object.fromEntries(Array.from(row.querySelectorAll('input'),e=>[e.name,e.value])))
}
function sites(list){
  $('sites').replaceChildren(...list.map((site,i)=>{
    const row=el('div','','site')
    for(const [k,title] of Object.entries({zone:t('IANA zone','时区'),days:t('Days','星期'),available:t('Available','允许时段'),preferred:t('Preferred','偏好时段')})){
      const label=el('label',title),v=el('input')
      v.name=k;v.value=site[k];v.autocomplete='off';v.spellcheck=false
      if(k==='zone')v.setAttribute('list','zones')
      label.append(v);row.append(label)
    }
    const remove=el('button','×')
    remove.setAttribute('aria-label',t('Remove site ','删除地区 ')+(i+1))
    remove.disabled=list.length<=2
    remove.onclick=()=>{sites(readSites().filter((_,j)=>i!==j));dirty()}
    row.append(remove)
    return row
  }))
  $('add').disabled=list.length>=6
}
function status(next,msg=''){
  state=next;message=msg
  $('status').hidden=state==='ready'
  $('output').hidden=state!=='ready'
  $('apply').disabled=state==='busy'
  $('status').className=state==='error'?'error':''
  put('status',state==='busy'?t('Checking all change limits…','正在计算各改时上限…'):state==='edit'?
    t('Inputs changed. Calculate a new rotation.','输入已变更，请重新计算。'):msg)
}
function dirty(){
  generation++;active=null;changed=true;status('edit')
  put('brief',t('Edited','已编辑'))
}
function run(payload,kind){
  const ticket=++generation
  status('busy');active=null
  worker??=new Worker('./worker.mjs',{type:'module'})
  const job=worker
  job.onmessage=({data})=>{
    if(data.id!==generation||ticket!==generation)return
    if(data.error){status('error',data.error);return}
    active=data.result
    const s=active.spec
    if(kind==='import'){saved=s;id='file';changed=false;options()}
    if(kind!=='block'){
      week=active.gaps.length?active.gaps[0]-1:0
      display(s);$('edit').open=false
    }
    blocks=s.blocks;cap=s.budget
    status('ready');render()
    if(kind==='block')$('week').focus({preventScroll:true})
  }
  job.onerror=()=>{
    if(worker!==job)return
    worker=null;active=null
    status('error',t('Worker failed. Reload and try a smaller problem.','计算失败，请刷新并缩小问题。'))
  }
  worker.postMessage({id:ticket,...payload})
}
function display(s){
  $('start').value=s.start;$('weeks').value=s.weeks;$('duration').value=s.minutes
  $('slots').value=s.slots.join(', ');cap=s.budget;blocks=s.blocks;sites(s.sites)
}
function restore(){
  changed=false;display(saved);run({spec:saved},'restore')
}
function apply(){
  const whole=k=>/^[1-9]\d{0,2}$/.test($(k).value)?Number($(k).value):0
  const weeks=whole('weeks')
  run({spec:{start:$('start').value,weeks,minutes:whole('duration'),budget:Math.min(cap,weeks-1),
    slots:$('slots').value.split(',').map(v=>v.trim()),sites:readSites(),blocks}},'edit')
}
function explain(){
  const s=active.spec
  put('brief',s.start+'  ·  '+s.weeks+t(' weeks',' 周')+'  ·  '+s.minutes+t(' min',' 分钟')+'  ·  '+s.sites.length+t(' sites',' 地区')+'  ·  '+blocks.length+t(' excluded',' 项排除'))
  const notes={
    relay:t('Example · The US, UK and Australia change clocks in different weeks. Three late slots are blocked in week 4. Try one change, then three.',
      '模拟 · 美国、英国与澳大利亚在不同周调钟。第 4 周已排除三个较晚时段。试试允许改时一次和三次。'),
    published:t('Published WebML call · 31 March 2025, 07:00–08:00 UTC. Meeting time is historical. Sites and preferences are illustrative.',
      '公开 WebML 会议 · 2025 年 3 月 31 日 UTC 07:00–08:00。时间来自公开记录，地点和偏好为示例。'),
    rotate:t('Illustration · Monday 07:00 or Wednesday 00:00 UTC. The latter falls on Tuesday in Los Angeles.',
      '模拟 · UTC 周一 07:00 或周三 00:00。后者在洛杉矶仍是周二。'),
    forced:t('Illustration · Three exclusions force two changes. Increase the limit to see a valid plan.',
      '模拟 · 三个排除项要求至少改时两次。调高上限可查看可行方案。'),
    closed:t('Illustration · New York cannot join either slot in the first two weeks. Edit the availability or add a later slot.',
      '模拟 · 前两周纽约均无法参加。请修改允许时段或增加较晚时段。'),
    fold:t('Illustration · On 1 November 2026 New York sees 01:30 twice. Inspect week 2 to compare UTC offsets.',
      '模拟 · 2026 年 11 月 1 日纽约出现两次 01:30。查看第 2 周比较 UTC 偏移量。')
  }
  put('story',changed||id==='file'?t('Custom plan · An off-hours meeting has at least one minute outside preference.','自定义排期 · 会议中只要有一分钟在偏好时段外就会计入。'):notes[id])
}
function score(){
  const {spec:s,minimum,gaps,frontier,greedy}=active,p=selected(active)
  $('rotation').hidden=!p;$('ics').disabled=!p
  $('budget').max=s.weeks-1;$('budget').value=s.budget
  $('budget').disabled=s.weeks===1
  put('budgetValue',s.budget)
  $('score').replaceChildren(el('strong',p?p.worst:'—'),el('span',p?t('of '+s.weeks+' weeks','／ '+s.weeks+' 周'):t('No schedule','无可行方案')))
  if(!p){
    put('compare',gaps.length?t('No available slot in week(s) ','以下周次无可行时段 ')+gaps.join(', '):t('At least '+minimum+' changes required.','至少要改时 '+minimum+' 次。'))
    put('detail',t('Review exclusions and local availability.','请检查排除项和当地允许时段。'))
  }else{
    put('compare',t('Best fixed slot ','最佳固定时段 ')+(frontier[0]?.worst??t('infeasible','不可行'))+'   ·   '+t('Greedy ','贪心方案 ')+greedy[s.budget].worst)
    put('detail',p.total+t(' affected site-meetings',' 个受影响地区场次')+' · '+p.minutes+t(' off-hours min',' 分钟在偏好外')+' · '+p.changes+t(' changes used',' 次实际改时'))
  }
  const next=frontier[s.budget+1]
  let delta=''
  if(p&&next&&(p.worst!==next.worst||p.total!==next.total||p.minutes!==next.minutes)){
    delta=t('With one more change allowed · worst '+next.worst+', '+next.total+' affected, '+next.minutes+' min',
      '上限再加一次 · 最多 '+next.worst+' 次，共影响 '+next.total+' 个地区场次，合计 '+next.minutes+' 分钟')
  }
  put('delta',delta)
  $('bars').replaceChildren(...frontier.map((q,b)=>{
    const item=el('button')
    item.setAttribute('aria-pressed',s.budget===b)
    item.setAttribute('aria-label',t('Limit ','上限 ')+b+' · '+(q?t('Worst ','最多 ')+q.worst:t('Infeasible','不可行')))
    const v=el('span',q?q.worst:'–')
    v.style.height=(q?24+36*q.worst/s.weeks:22)+'px'
    item.append(v,el('small',b))
    item.onclick=()=>{adjust(b);$('bars').children[b].focus({preventScroll:true})}
    return item
  }))
}
function rotation(){
  const {spec:s,table}=active,p=selected(active)
  const grid=$('rotationTable')
  grid.replaceChildren()
  if(!p)return
  const head=grid.createTHead().insertRow()
  head.append(el('th',t('UTC slot','UTC 时段')))
  p.path.forEach((j,i)=>{
    const cell=table[i][j],th=el('th'),b=el('button')
    b.append(el('small',date(cell.start)),el('b',cell.start.slice(11,16)))
    b.setAttribute('aria-pressed',week===i)
    b.onclick=()=>{week=i;inspect();$('week').focus()}
    th.append(b);head.append(th)
  })
  const body=grid.createTBody()
  s.sites.forEach((site,k)=>{
    const tr=body.insertRow(),th=el('th')
    th.append(el('b',zoneName(site)),el('small',p.counts[k]+t(p.counts[k]===1?' off-hours call':' off-hours calls',' 次偏好外')))
    th.title=site.zone
    tr.append(th)
    p.path.forEach((j,i)=>{
      const v=table[i][j].local[k],cell=tr.insertCell()
      cell.className=v.off?'off':'good'
      cell.append(el('b',v.start.slice(11,16)),el('small',weekday(v.start)+(v.off?' · '+v.off+'m':' ✓')))
      cell.title=v.start+' → '+v.end
    })
  })
}
function inspect(){
  const {spec:s,table}=active
  $('week').replaceChildren(...table.map((row,i)=>new Option(t('Week ','第 ')+(i+1)+t('',' 周')+' · '+date(new Date(Date.parse(s.start)+604800000*i).toISOString()),i)))
  $('week').value=week
  $('next').disabled=week===s.weeks-1;$('prev').disabled=week===0
  document.querySelectorAll('#rotationTable button').forEach((node,i)=>node.setAttribute('aria-pressed',i===week))
  $('candidates').replaceChildren(...table[week].map((cell,j)=>{
    const chosen=selected(active)?.path[week]===j
    const row=el('div','',chosen?'candidate chosen':'candidate')
    const details=el('details'),summary=el('summary')
    const note=cell.blocked?t('Excluded','已排除'):!cell.feasible?t('Unavailable','不可用'):chosen?t('Selected','已选中'):t('Available','可选')
    summary.append(el('strong',date(cell.start)+' · '+cell.start.slice(11,16)+' UTC'),el('span',note,'badge'))
    const starts=el('div','','starts')
    cell.local.forEach((v,k)=>{
      const a=el('span',zoneName(s.sites[k])+' '+v.start.slice(11,16)+(v.bad?' ×':v.off?' ●':' ✓'),v.bad?'bad':v.off?'late':'')
      starts.append(a)
    })
    summary.append(starts)
    details.append(summary)
    cell.local.forEach((v,k)=>details.append(el('p',s.sites[k].zone+' · '+v.start+' → '+v.end+' · '+
      v.off+t(' min outside preference',' 分钟在偏好外')+' · '+v.bad+t(' min unavailable',' 分钟不可用'))))
    const toggle=el('button',cell.blocked?t('Restore','恢复'):t('Exclude','排除'))
    toggle.setAttribute('aria-label',toggle.textContent+' '+s.slots[j])
    toggle.onclick=()=>{
      const rest=blocks.filter(x=>x.week!==week+1||x.slot!==s.slots[j])
      if(!cell.blocked)rest.push({week:week+1,slot:s.slots[j]})
      changed=true;run({spec:{...s,blocks:rest}},'block')
    }
    row.append(details,toggle)
    return row
  }))
}
function render(){explain();score();rotation();inspect()}
function adjust(v){
  cap=v;active.spec={...active.spec,budget:v}
  score();rotation();inspect()
}
$('budget').oninput=()=>adjust(Number($('budget').value))
$('next').onclick=()=>{week++;inspect()}
$('prev').onclick=()=>{week--;inspect()}
$('week').onchange=()=>{week=Number($('week').value);inspect()}
$('example').onchange=()=>{
  id=$('example').value;saved=examples[id];options();restore()
}
$('edit').oninput=dirty
$('apply').onclick=apply
$('reset').onclick=restore
$('add').onclick=()=>{sites([...readSites(),{zone:'UTC',available:'06:00-24:00',preferred:'09:00-17:00',days:'12345'}]);dirty()}
$('unblock').onclick=()=>{blocks=[];dirty();put('brief',t('Exclusions cleared','已清除排除项'))}
$('import').onclick=()=>$('file').click()
$('file').onchange=()=>{const file=$('file').files[0];$('file').value='';if(file)run({file},'import')}
$('lang').onclick=()=>{
  zh=!zh
  document.documentElement.lang=t('en','zh-CN')
  document.title=t('WeekWeft · Weekly meeting planner','WeekWeft · 跨时区周会排期')
  $('lang').lang=t('zh-CN','en');put('lang',t('简体中文','English'))
  for(const [node,en] of words)node.textContent=t(en,node.dataset.zh)
  sites(readSites());options();status(state,message)
  if(active)render()
}
for(const [key,name] of Object.entries({input:'input.json',audit:'audit.json',times:'times.csv',budgets:'budgets.csv',ics:'draft.ics'})){
  $(key).onclick=()=>{
    const link=el('a'),ics=key==='ics'
    const body=ics?calendar(active):files(active)[name]
    link.href=URL.createObjectURL(new Blob([body],{type:ics?'text/calendar;charset=utf-8':'text/plain;charset=utf-8'}))
    link.download=name;link.click()
    setTimeout(()=>URL.revokeObjectURL(link.href),10000)
  }
}
$('zones').replaceChildren(...Object.keys(zones).map(name=>new Option(name,name)))
options();restore()
