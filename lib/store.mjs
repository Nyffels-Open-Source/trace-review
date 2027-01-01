import {DatabaseSync} from 'node:sqlite'
import {gzipSync,gunzipSync} from 'node:zlib'
import {hash} from './git.mjs'
import {buildGroups,flat,flagOf} from './analysis.mjs'

export function projectKey(doc){return doc.pull?hash(['pull',doc.pull.url.toLowerCase(),doc.pull.base]):hash([doc.root,doc.branch,doc.base])}
export function store(file){
  const db=new DatabaseSync(file)
  const revisions=new Map()
  db.exec(`PRAGMA busy_timeout=3000;
    CREATE TABLE IF NOT EXISTS reviews(k TEXT PRIMARY KEY, content TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS tab_links(tab TEXT, k TEXT, links TEXT NOT NULL, PRIMARY KEY(tab,k));
    CREATE TABLE IF NOT EXISTS active_turns(k TEXT PRIMARY KEY, pid INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS snapshots(id INTEGER PRIMARY KEY, k TEXT, meta TEXT, content BLOB);
    CREATE INDEX IF NOT EXISTS timeline_by_project ON snapshots(k,id);
    CREATE TABLE IF NOT EXISTS pending_stashes(root TEXT PRIMARY KEY, branch TEXT, oid TEXT);
    CREATE TABLE IF NOT EXISTS launch_profiles(root TEXT PRIMARY KEY, profile TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS recent(root TEXT PRIMARY KEY, base TEXT, stamp INTEGER);
  `)
  return {
    // Code, progress and the timeline belong to the Git comparison. A tab
    // keeps its own conversations even when another tab links the same repo.
    launchProfile(root){
      const row=db.prepare('SELECT profile FROM launch_profiles WHERE root=?').get(root)
      return row&&JSON.parse(row.profile)
    },
    saveLaunchProfile(root,profile){
      db.prepare('INSERT OR REPLACE INTO launch_profiles VALUES(?,?)').run(root,JSON.stringify(profile))
    },
    forTab(tab){
      if(!tab)return this
      const read=db.prepare('SELECT links FROM tab_links WHERE tab=? AND k=?')
      const write=db.prepare('INSERT OR REPLACE INTO tab_links(tab,k,links) VALUES(?,?,?)')
      const links=({sessions,sessionDirs,sessionLabels})=>({sessions,sessionDirs,sessionLabels})
      const base=this
      return {...base,
        get(doc){
          const k=projectKey(doc),state=base.get(doc)
          const row=read.get(tab,k)
          if(row)Object.assign(state,links(JSON.parse(row.links)))
          else write.run(tab,k,JSON.stringify(links(state)))
          return state
        },
        put(doc,state){
          const k=projectKey(doc),data=JSON.stringify(links(state))
          if(read.get(tab,k)?.links===data){
            // An approval in an older tab must not relink the default chat.
            base.put(doc,{...state,...links(base.get(doc))})
          }else{
            write.run(tab,k,data)
            base.put(doc,state)
          }
        }
      }
    },
    forgetTab(tab){db.prepare('DELETE FROM tab_links WHERE tab=?').run(tab)},
    version(doc){return revisions.get(projectKey(doc))||0},
    timeline(doc){
      return db.prepare('SELECT id,meta FROM snapshots WHERE k=? ORDER BY id DESC LIMIT 80').all(projectKey(doc)).map(r=>({...JSON.parse(r.meta),id:r.id}))
    },
    snapshot(doc,id){
      const row=db.prepare('SELECT meta,content FROM snapshots WHERE k=? AND id=?').get(projectKey(doc),id)
      if(!row)throw Error('Dit herstelpunt is niet meer beschikbaar voor deze review.')
      return {...JSON.parse(row.meta),...JSON.parse(gunzipSync(row.content).toString('utf8')),id}
    },
    capture(doc,meta,data){
      const k=projectKey(doc)
      const content=gzipSync(JSON.stringify(data),{level:3})
      const result=db.prepare('INSERT INTO snapshots(k,meta,content) VALUES(?,?,?)').run(k,JSON.stringify(meta),content)
      db.prepare('DELETE FROM snapshots WHERE k=? AND id NOT IN (SELECT id FROM snapshots WHERE k=? ORDER BY id DESC LIMIT 80)').run(k,k)
      return result.lastInsertRowid
    },
    busy(key){
      const row=db.prepare('SELECT pid FROM active_turns WHERE k=?').get(key)
      if(!row)return false
      try{process.kill(row.pid,0);return true}
      catch(error){
        if(error.code!=='ESRCH')return true
        db.prepare('DELETE FROM active_turns WHERE k=? AND pid=?').run(key,row.pid)
        return false
      }
    },
    claim(key){
      if(this.busy(key)||!db.prepare('INSERT OR IGNORE INTO active_turns VALUES(?,?)').run(key,process.pid).changes)return false
      return true
    },
    release:key=>db.prepare('DELETE FROM active_turns WHERE k=? AND pid=?').run(key,process.pid),
    close:()=>db.close(),
    pendingStash:root=>db.prepare('SELECT branch,oid FROM pending_stashes WHERE root=?').get(root),
    saveStash:(root,branch,oid)=>db.prepare('INSERT OR REPLACE INTO pending_stashes VALUES(?,?,?)').run(root,branch,oid),
    clearStash:(root,oid)=>db.prepare('DELETE FROM pending_stashes WHERE root=? AND oid=?').run(root,oid),
    recent:()=>db.prepare('SELECT root,base FROM recent ORDER BY stamp DESC LIMIT 12').all(),
    forget:root=>db.prepare('DELETE FROM recent WHERE root=?').run(root),
    remember:(root,base)=>db.prepare('INSERT OR REPLACE INTO recent VALUES(?,?,?)').run(root,base,Date.now()),
    get(doc){
      const row=db.prepare('SELECT content FROM reviews WHERE k=?').get(projectKey(doc))
      return row?JSON.parse(row.content):{approved:{},plan:[],messages:[],sessions:{},goal:'',ai:true}
    },
    put(doc,state){
      db.prepare('INSERT OR REPLACE INTO reviews VALUES(?,?)').run(projectKey(doc),JSON.stringify(state))
      revisions.set(projectKey(doc),this.version(doc)+1)
    }
  }
}

export function view(doc,state,allow){
  const valid=new Set(flat(doc).map(h=>h.id))
  const plan=state.ai?state.plan.filter(p=>p.ids.every(id=>valid.has(id))):[]
  let groups=buildGroups(doc,plan),files=doc.files
  if(allow){
    const visible=new Map()
    files=doc.files.flatMap(file=>{
      const hunks=file.hunks.filter(h=>allow.has(h.id))
      if(!hunks.length)return []
      for(const h of hunks)visible.set(h.id,{...h,path:file.path,status:file.status,omitted:file.omitted})
      const layout=file.hunks.length===hunks.length?undefined:file.hunks.map(h=>allow.has(h.id)?h.id:{
        hidden:true,oldStart:h.oldStart,before:h.lines.filter(l=>/^[ -]/.test(l)).length,after:h.lines.filter(l=>/^[ +]/.test(l)).length})
      return [{...file,hunks,layout,additions:hunks.reduce((s,h)=>s+h.add,0),deletions:hunks.reduce((s,h)=>s+h.del,0)}]
    })
    groups=groups.flatMap(g=>{
      const ids=g.ids.filter(id=>visible.has(id))
      if(!ids.length)return []
      if(ids.length===g.ids.length)return [g]
      const parts=ids.map(id=>visible.get(id)),paths=[...new Set(parts.map(h=>h.path))]
      return [{...g,id:hash(ids),ids,paths,flag:flagOf(parts),risk:'',summary:'Deel van dit onderdeel · '+ids.length+' van '+g.ids.length+' blokken',partial:true,
        add:parts.reduce((s,h)=>s+h.add,0),del:parts.reduce((s,h)=>s+h.del,0)}]
    })
  }
  const paths=new Set(files.map(f=>f.path))
  const notes=(state.notes||[]).map(n=>({...n,moved:!valid.has(n.hunk)})).filter(n=>!allow||allow.has(n.hunk)||n.moved&&paths.has(n.path))
  const unresolved=new Set(notes.filter(n=>!n.closed&&n.moved).map(n=>n.path))
  const approved=Object.values(state.approved).filter(a=>!doc.rechecks?.[a.id]&&!unresolved.has(a.path))
  const active=new Set(approved.map(a=>a.id))
  const oldPaths=new Set(approved.filter(a=>!valid.has(a.id)).map(a=>a.path))
  for(const g of groups){
    const visual=state.visuals?.find(v=>v.id===g.id) || (!allow&&state.visuals?.find(v=>
      v.folder===undefined&&v.title===g.title&&v.paths.length===g.paths.length&&v.paths.every(p=>g.paths.includes(p))))
    if(visual&&!g.blocked)g.visual=visual
    g.recheck=[...new Set(g.ids.flatMap(id=>doc.rechecks?.[id]||[]))]
    g.legacy=g.ids.some(id=>state.approved[id]&&!state.approved[id].receipt)
    g.limited=g.ids.some(id=>state.approved[id]?.receipt?.partial)
    g.notes=notes.filter(n=>!n.closed&&(g.ids.includes(n.hunk)||n.moved&&g.paths.includes(n.path)))
    g.checked=g.ids.filter(id=>active.has(id)).length
    g.done=!g.blocked&&g.checked===g.ids.length
    g.changed=!g.done&&(g.recheck.length>0||g.notes.some(n=>n.moved)||g.checked>0||g.paths.some(p=>oldPaths.has(p)))
  }
  return {...doc,files,groups,approved:approved.filter(a=>valid.has(a.id)&&(!allow||allow.has(a.id))).map(a=>a.id),messages:state.messages,
    folderVisuals:(state.visuals||[]).filter(v=>v.folder!==undefined&&(!allow?!v.selection:v.selection&&v.ids.every(id=>allow.has(id)))),
    notes,assessment:state.assessment,second:state.second,checks:state.checks||[],
    sessions:state.sessions,sessionLabels:state.sessionLabels||{},goal:state.goal,ai:state.ai,hasPlan:!!state.plan.length}
}

export function approve(doc,state,ids,undo){
  const wanted=new Set(ids)
  const chunks=flat(doc).filter(h=>wanted.has(h.id))
  if(!chunks.length||chunks.length!==wanted.size||chunks.some(h=>h.omitted))throw Error('Niet alle blokken zijn beschikbaar om te beoordelen.')
  for(const h of chunks){
    if(undo)delete state.approved[h.id]
    else state.approved[h.id]={id:h.id,path:h.path,time:Date.now()}
  }
  // Keep a small fingerprint history for the “gewijzigd” indicator, never a copy of the source.
  const current=new Set(flat(doc).map(h=>h.id))
  const old=Object.values(state.approved).filter(a=>!current.has(a.id)).sort((a,b)=>b.time-a.time)
  for(const a of old.slice(1000))delete state.approved[a.id]
}
