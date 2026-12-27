import {plan,parse,byteLimit} from './export.mjs'
onmessage=({data})=>{
  const {id,file,spec}=data
  try{
    if(file&&file.size>byteLimit)throw Error('16 KiB file limit / 文件过大')
    const input=file?parse(new TextDecoder('utf8',{fatal:true}).decode(new FileReaderSync().readAsArrayBuffer(file))):spec
    postMessage({id,result:plan(input)})
  }catch(e){postMessage({id,error:e.message})}
}
