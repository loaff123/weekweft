import {existsSync,statSync,readFileSync,writeFileSync,mkdirSync} from 'node:fs'
import {join} from 'node:path'
import {examples} from './examples.mjs'
import {plan,parse,files,calendar,summary,selected,byteLimit} from './export.mjs'
function read(path,max){
  const stat=statSync(path)
  if(!stat.isFile()||stat.size>max)throw Error('Invalid file type or size')
  return readFileSync(path)
}
function main([action,...args]){
  const usage='demo [NEW_DIR] | sample ID [NEW_DIR] | run INPUT [NEW_DIR] | check INPUT DIR'
  const check=action==='check'
  let spec
  if(action==='demo') spec=examples.relay
  else if(action==='sample'){
    const name=args.shift()
    if(!Object.hasOwn(examples,name))throw Error(Object.keys(examples).join(', '))
    spec=examples[name]
  }else if((action==='run'||check)&&args.length){
    spec=parse(new TextDecoder('utf8',{fatal:true}).decode(read(args.shift(),byteLimit)))
  }else throw Error(usage)
  const dir=args.shift()
  if(args.length||dir===''||check&&!dir)throw Error(usage)
  const r=plan(spec)
  if(dir){
    const data=files(r),file='draft.ics',path=join(dir,file)
    if(selected(r)){
      if(check){
        const body=read(path,32000).toString('utf8')
        const uid=/\r\nUID:([0-9a-f-]+)-1\r\n/.exec(body),stamp=/\r\nDTSTAMP:([0-9TZ]+)\r\n/.exec(body)
        if(!uid||!stamp)throw Error('Invalid draft')
        data[file]=calendar(r,uid[1],stamp[1])
      }else data[file]=calendar(r)
    }else if(check&&existsSync(path))throw Error('Unexpected draft')
    if(!check) mkdirSync(dir)
    for(const [name,body] of Object.entries(data)){
      const dst=join(dir,name)
      if(check){
        if(!read(dst,2000000).equals(Buffer.from(body)))throw Error('Mismatch '+name)
      }else writeFileSync(dst,body,{flag:'wx'})
    }
  }
  console.log(JSON.stringify({...summary(r),...(check?{verified:true}:{})},null,2))
}
try{main(process.argv.slice(2))}catch(e){console.error(e.message);process.exitCode=2}
