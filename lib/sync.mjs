import {randomUUID} from 'node:crypto'
import {git,sensitive,staleReview} from './git.mjs'
import {overview,noPrompt} from './branches.mjs'

const options={env:noPrompt,timeout:120000}
const check=(ok,message)=>{if(!ok)throw Error(message)}
const clean=message=>message.replace(/(?:https?|ssh):\/\/\S+/gi,'[remote]')
const remoteOK=s=>s.remote&&s.remote!=='.'&&!s.remote.startsWith('-')&&/^[\w.-]+$/.test(s.remote)&&s.dest.startsWith('refs/heads/')
export async function fetchRemote(doc){
  const before=await overview(doc)
  check(remoteOK(before)&&!before.operation,'Geen beschikbare remote.')
  try{await git(doc.root,['fetch','--no-recurse-submodules',before.remote],options)}
  catch(e){throw Error(clean(e.message))}
  return overview(doc)
}

// Sync always starts from a confirmed destination. Never retry a rejected push
// with force. A subsequent rebase or stash requires its own fresh decision.
export async function synchronize(doc,b,storage){
  const root=doc.root
  let s=await overview(doc)
  check(b.confirmed===true&&remoteOK(s)&&s.branch&&s.head&&!s.operation&&!s.conflicts.length,'Kies een lokale branch en remote.')
  if(b.token!==s.token)throw staleReview('Git is intussen gewijzigd. Vernieuw de review.')
  const before=s
  const run=(...args)=>git(root,args,options)
  let stash='',backup='',error='',result=''
  try{
    s=await fetchRemote(doc)
    if(s.head!==before.head||s.branch!==before.branch||s.remote!==before.remote||s.dest!==before.dest)
      throw staleReview('De branch of remote is intussen gewijzigd.')
    const remoteHead=(await run('ls-remote','--heads',s.remote,s.dest)).split('\t')[0]
    check(!remoteHead||remoteHead===s.tracking,'De remote is gewijzigd. Haal de wijzigingen opnieuw op.')
    if(!remoteHead)check(!s.upstream,'De upstream bestaat niet meer. Controleer de remote.')
    if(remoteHead&&s.behind){
      const need=s.ahead?'rebase':'ff'
      if((s.ahead||s.dirty)&&(b.strategy!==need||s.dirty&&b.stash!==true||s.token!==before.token))
        return {need,token:s.token,ahead:s.ahead,behind:s.behind,dirty:s.dirty,dest:s.dest,remote:s.remote}
      backup='refs/trace/backups/'+randomUUID()
      await run('update-ref',backup,s.head)
      if(s.dirty){
        check(!storage?.pendingStash(root),'Herstel eerst de vorige stash.')
        const paths=(await run('ls-files','--modified','--others','--exclude-standard','-z')).split('\0')
        check(![...paths,...s.staged].some(sensitive),'Controleer afgeschermde bestanden buiten Trace.')
        const label='Trace '+randomUUID()
        // Git's internal cleanup uses magic pathspecs when including untracked files.
        await run('--no-literal-pathspecs','stash','push','--include-untracked','-m',label)
        const latest=(await run('stash','list','-1','--format=%H%x09%s')).trim().split('\t')
        check(latest[1]?.endsWith(label),'Controleer de stash voordat je verdergaat.')
        stash=latest[0]
        storage?.saveStash(root,s.branch,stash)
        check(!(await overview(doc)).dirty,'De werkmap is intussen gewijzigd.')
      }
      if(need==='rebase')await run('rebase','--no-autostash',remoteHead)
      else await run('merge','--ff-only','--no-autostash',remoteHead)
      result=need
    }
    if(!remoteHead||s.ahead){
      const now=await overview(doc)
      check(now.branch===s.branch&&!now.operation&&now.remote===s.remote&&now.dest===s.dest,'Controleer de lokale branch.')
      await run('push','--no-force','--no-follow-tags','--set-upstream',s.remote,'refs/heads/'+s.branch+':'+s.dest)
      result='push'
    }
  }catch(e){error=clean(e.message)}
  if(stash){
    const current=await overview(doc)
    if(!current.operation&&!current.dirty){
      try{
        await restoreStash(doc,{oid:stash,branch:s.branch},storage)
        stash=''
      }catch(e){error+='\n'+clean(e.message)}
    }
  }
  const conflicts=error?(await overview(doc)).conflicts:[]
  return {result:result||'current',backup,stash,error,conflicts}
}

export async function restoreStash(doc,{oid,branch},storage){
  const state=await overview(doc)
  check(!state.operation&&!state.dirty&&state.branch===branch&&/^[a-f0-9]{40,64}$/.test(oid),'Controleer de werkmap voor herstel.')
  const run=(...args)=>git(doc.root,args,options)
  await run('--no-literal-pathspecs','stash','apply','--index',oid)
  storage?.clearStash(doc.root,oid)
  if((await run('rev-parse','refs/stash').catch(()=>'')).trim()===oid)await run('stash','drop','stash@{0}')
}
