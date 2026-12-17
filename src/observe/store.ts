import {getDb,getJsonSetting,setJsonSetting,listTrackerDefinitionFiles} from '../db.js'
import {day,hour,type Sample,type Event,type State} from './sources.js'
import {digest,type Source} from './transport.js'
export type Options={raw:number,summary:number,gap:number,threshold:number,tolerance:number,alerts:boolean,notify:boolean,latency:number,errors:number,burst:number,limits:Record<string,number>,links:Record<string,string>}
export const defaults:Options={raw:365,summary:365,gap:60,threshold:85,tolerance:1,alerts:false,notify:false,latency:5000,errors:15,burst:500,limits:{},links:{}}
export const options=()=>({...defaults,...getJsonSetting<Partial<Options>>('observe.options',{})})
export const sources=()=>getJsonSetting<Source[]>('observe.sources',[])
export type Status={last?:number,next?:number,error?:string,failures?:number,version?:string,catalog?:Sample['catalog'],live?:Sample['live'],providers?:Sample['providers'],speed?:number,page?:number,total?:number,native?:any,statsAt?:number}
export const status=(id:string)=>getJsonSetting<Status>('observe.status.'+id,{})
export const cursor=(id:string)=>getJsonSetting<State>('observe.cursor.'+id,{})
export const sql=(q:string)=>getDb().prepare(q)
export function migrate(){
 getDb().exec(`
 CREATE TABLE IF NOT EXISTS obs_events(
 source TEXT,uid TEXT,at INTEGER,idx TEXT,kind TEXT,ref TEXT,title TEXT,details TEXT,
 PRIMARY KEY(source,uid)) WITHOUT ROWID;
 CREATE INDEX IF NOT EXISTS obs_time ON obs_events(at);
 CREATE INDEX IF NOT EXISTS obs_ref ON obs_events(ref,kind);
 CREATE INDEX IF NOT EXISTS obs_title ON obs_events(title,kind);
 CREATE TABLE IF NOT EXISTS obs_hours(
 bucket INTEGER,source TEXT,idx TEXT,app TEXT,
 calls INTEGER,searches INTEGER,rss INTEGER,grabs INTEGER,errors INTEGER,ms REAL,timed INTEGER,results INTEGER,
 starts INTEGER,done INTEGER,failed INTEGER,seed INTEGER,down INTEGER,up INTEGER,
 PRIMARY KEY(bucket,source,idx,app)) WITHOUT ROWID;
 CREATE TABLE IF NOT EXISTS obs_runs(id TEXT PRIMARY KEY,at INTEGER,cache TEXT,status TEXT,data TEXT);
 CREATE INDEX IF NOT EXISTS obs_cache ON obs_runs(cache,at);
 CREATE TABLE IF NOT EXISTS obs_blocks(source TEXT,idx TEXT,until INTEGER,seen INTEGER,PRIMARY KEY(source,idx,until));
 UPDATE obs_runs SET status='interrupted' WHERE status='running';`)
}
const fields=['calls','searches','rss','grabs','errors','ms','timed','results','starts','done','failed','seed','down','up']
export function save(s:Source,r:Sample,now=Date.now()){
 const db=getDb(),insert=sql('INSERT OR IGNORE INTO obs_events VALUES(?,?,?,?,?,?,?,?)')
 const agg=sql(`INSERT INTO obs_hours VALUES(?,?,?, ?,${fields.map(()=>'?')}) ON CONFLICT DO UPDATE SET ${fields.map(k=>k+'=CASE WHEN excluded.'+k+' IS NULL THEN '+k+' ELSE coalesce('+k+',0)+excluded.'+k+' END')}`)
 db.exec('BEGIN IMMEDIATE')
 try{
 for(const e of r.events){
 const {key,at,idx='',kind,ref,title,...detail}=e
 const change=insert.run(s.id,key,at,idx,kind,ref||null,title||null,JSON.stringify(detail)) as {changes:number}
 if(!change.changes||/^TDCompare$/i.test(e.app||''))continue
 const p=s.type==='prowlarr',query=kind==='search'||kind==='rss',timed=query&&e.ms!=null
 agg.run(Math.floor(at/hour)*hour,s.id,idx,e.app||'',p?1:null,p?+(kind==='search'):null,p?+(kind==='rss'):null,p?+(kind==='grab'&&e.ok===true):null,p?+(e.ok===false):null,timed?e.ms:null,timed?1:null,e.results??null,p?null:+(kind==='start'),p?null:+(kind==='done'),s.type==='sab'?+(kind==='failed'):null,s.type==='qbit'?+(kind==='seed'):null,e.down??null,e.up??null)
 }
 for(const v of r.catalog)if(v.until&&v.until>now)sql('INSERT OR IGNORE INTO obs_blocks VALUES(?,?,?,?)').run(s.id,v.id,v.until,now)
 const {events,state,...snap}=r
 const {page,total,native,statsAt}=state
 setJsonSetting('observe.cursor.'+s.id,state)
 setJsonSetting('observe.status.'+s.id,{...snap,page,total,native,statsAt,last:now,next:now+s.minutes*60000})
 db.exec('COMMIT')
 }catch(e){db.exec('ROLLBACK');throw e}
}
export function purge(now=Date.now()){
 const o=options()
 // Retain compact identities through the aggregate window to prevent replays.
 const cut=now-o.summary*day
 sql('DELETE FROM obs_events WHERE at<?').run(cut)
 if(o.raw<o.summary)sql('UPDATE obs_events SET title=NULL,details=NULL,ref=NULL WHERE at<? AND details IS NOT NULL').run(now-o.raw*day)
 sql('DELETE FROM obs_hours WHERE bucket<?').run(Math.floor(cut/hour)*hour)
 sql('DELETE FROM obs_runs WHERE at<?').run(now-o.raw*day)
 sql('DELETE FROM obs_blocks WHERE until<?').run(cut)
}
export function inventory(){
 const list=sources(),o=options(),accounts=listTrackerDefinitionFiles().filter(x=>x.enabled).map(({id,name,baseUrl})=>{
 let host='';try{host=new URL(baseUrl).hostname.replace(/^www\./,'')}catch{}
 return {id,name,host}
 })
 const mapping=getJsonSetting<any>('beta_settings',{}).announceMappings||[]
 const hostLink=(h:string)=>{
 const matches=accounts.filter(a=>a.host&&h===a.host)
 return o.links['host:'+h]||mapping.find((x:any)=>x.announceHost===h)?.trackerId||(matches.length===1?matches[0].id:'')
 }
 const catalog=list.flatMap(s=>(status(s.id).catalog||[]).map(x=>{
 const key=s.id+':'+x.id
 return {...x,key,source:s.id,link:o.links[key]||(x.host&&hostLink(x.host))||''}
 }))
 const byKey=new Map(catalog.map(x=>[x.key,x]))
 const kind=new Map(list.map(s=>[s.id,s.type]))
 function resolve(source:string,idx:string){
 if(kind.get(source)==='qbit'){
 if(!idx)return ''
 const hosts=idx.split('|'),links=new Set(hosts.map(hostLink))
 if(links.size===1&&links.has('')===false)return [...links][0]
 return hosts.length===1?'host:'+idx:'?'
 }
 if(!idx)return ''
 const k=source+':'+idx
 return byKey.get(k)?.link||k
 }
 return {list,catalog,accounts,resolve}
}
export function report(from:number,to:number,offset:number,filter:string){
 const {list,catalog,accounts,resolve}=inventory()
 const o=options()
 const rows=sql(`SELECT bucket - bucket % ? AS at,source,idx,app,${fields.map(k=>'sum('+k+') AS '+k)}
 FROM obs_hours WHERE bucket>=? AND bucket<? GROUP BY 1,2,3,4 ORDER BY 1`).all(to-from<=2*day?hour:day,2*from-to,to)
 const decorate=(row:any)=>({...row,link:resolve(row.source,row.idx)})
 const recent=sql(`SELECT source,at,idx,kind,title,details,
 (SELECT min(g.source||':'||g.idx) FROM obs_events g WHERE g.ref=e.ref AND g.kind='grab' AND g.at<=e.at+300000 AND json_extract(g.details,'$.ok')=1 HAVING count(distinct g.source||':'||g.idx)=1) exact,
 (SELECT min(g.source||':'||g.idx) FROM obs_events g WHERE g.title=e.title AND g.kind='grab' AND g.at BETWEEN e.at-3600000 AND e.at+60000 AND json_extract(g.details,'$.ok')=1 AND (g.ref IS NULL OR e.ref IS NULL) HAVING count(distinct g.source||':'||g.idx)=1) probable
 FROM obs_events e WHERE at>=? AND at<? AND details IS NOT NULL AND kind!='transfer' AND (?='' OR kind=?) ORDER BY at DESC LIMIT 101 OFFSET ?`).all(from,to,filter,filter,offset)
 const clients=list.map(({secret,user,...s})=>{
 const {live,...state}=status(s.id)
 const groups=new Map<string,any>()
 for(const x of live||[]){
 const key=JSON.stringify([x.idx,x.category,x.tags]),g=groups.get(key)||{idx:x.idx||'',category:x.category,tags:x.tags,count:0,source:s.id}
 g.count++
 for(const k of ['active','seed','error','loading','down','up','ds','us','storage','seconds'])if(x[k]!=null)g[k]=(g[k]||0)+Number(x[k])
 groups.set(key,g)
 }
 return {...s,secured:!!secret,...state,live:[...groups.values()].map(decorate)}
 })
 return {from,to,clients,catalog,accounts,options:o,rows:rows.map(decorate),events:recent.map(r=>decorate({...r,details:JSON.parse(String(r.details))})),blocks:sql('SELECT * FROM obs_blocks WHERE until>? AND seen<? ORDER BY seen DESC').all(from,to).map(decorate),runs:sql('SELECT id,at,status,data FROM obs_runs ORDER BY at DESC LIMIT 20').all().map(r=>({...r,data:JSON.parse(String(r.data))})),alerts:o.alerts?alerts():[]}
}
export function alerts(){
 const o=options(),out:string[]=[],now=Date.now()
 for(const s of sources().filter(s=>s.enabled)){
 const st=status(s.id)
 if((st.failures||0)>=3||st.last&&now-st.last>Math.max(hour,s.minutes*180000))out.push(s.name+' · stale')
 for(const x of st.catalog||[])if(x.until&&x.until>now)out.push(s.name+' · '+x.name+' · offline')
 }
 for(const r of sql('SELECT source,idx,sum(calls) n, sum(errors)*100.0/sum(calls) rate,sum(ms)/sum(timed) latency FROM obs_hours WHERE bucket>=? GROUP BY source,idx HAVING n>=20').all(now-day)){
 const x=status(String(r.source)).catalog?.find(x=>x.id===r.idx)
 if(!x)continue
 if(Number(r.rate)>=o.errors)out.push(x.name+' · errors')
 if(Number(r.latency)>o.latency)out.push(x.name+' · latency')
 }
 for(const r of sql('SELECT app,sum(calls) n FROM obs_hours WHERE bucket>=? AND app!="" GROUP BY app HAVING n>=?'.replace('""',"''")).all(now-hour,o.burst))out.push(r.app+' · burst')
 return out
}
