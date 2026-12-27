// Stable boundary for the independent enumerator. No planner internals shared.
import {readFileSync} from 'node:fs'
import {solve} from './engine.mjs'

const specs=JSON.parse(readFileSync(0,'utf8'))
const out=specs.map(spec=>{
  const result=solve(spec)
  const frontier=result.frontier.map(r=>{
    if(r===null) return null
    const {worst,total,minutes,changes,path,counts}=r
    return {worst,total,minutes,changes,path,counts}
  })
  const table=result.table.map(row=>row.map(({start,end,local,blocked,feasible,slot})=>({
    start,end,blocked,feasible,slot,
    local:local.map(({start,end,off,bad})=>({start,end,off,bad}))
  })))
  return {table,frontier,minimum:result.minimum,gaps:result.gaps}
})
process.stdout.write(JSON.stringify(out))
