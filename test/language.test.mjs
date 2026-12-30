import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile,readdir} from 'node:fs/promises'
import {messages} from '../web/messages.js'
import {language,languagePicker,locale,readLanguage,setLanguage,tr,translatedError,groupTitle,timelineLabel,diffHeading} from '../web/i18n.js'
import {buildTree,renderTree} from '../web/tree.js'
import {projectList} from '../web/sessions.js'
import {promptFor,planPrompt} from '../lib/agents.mjs'
import {explanationPrompt} from '../lib/explain.mjs'
import {auditRequest} from '../lib/audit.mjs'
import {explanationKey} from '../web/explain.js'
import {tabName} from '../web/tabs.js'

const profile=()=>{const map=new Map();return {getItem:k=>map.get(k),setItem:(k,v)=>map.set(k,v)}}
const slots=s=>s.match(/\{\w+\}/g)?.sort()||[]
const h={path:'Wijzigingen.ts',header:'@@ -0,0 +1 @@',lines:['+const text = "Opdracht"'],id:'x'}
const doc={files:[{path:h.path,hunks:[h],status:'D'}],root:'demo',revision:'r',sessions:{},approved:[],groups:[{title:'Wijzigingen · Validatie',paths:[h.path],ids:['x']}]}

test('language uses a local preference, defaults to Dutch and rejects unknown values',()=>{
  const storage=profile()
  assert.equal(readLanguage(storage),'nl')
  assert.equal(readLanguage({getItem(){throw Error()}}),'nl')
  assert.equal(readLanguage({getItem:()=>({})}),'nl')
  assert.equal(setLanguage('fr',storage),true)
  assert.equal(readLanguage(storage),'fr')
  assert.equal(locale(),'fr-BE')
  assert.equal(setLanguage('__proto__',storage),false)
  assert.equal(language,'fr')
  assert.equal(tr('Goedgekeurd'),'Approuvé')
  assert.equal(tabName({}),'Nouvelle revue')
  assert.equal(tabName({alias:'Nieuwe review'}),'Nieuwe review')
  assert.equal(tr('  van '),'  sur ')
  assert.equal(tr('{n} blokken goedkeuren',{n:3}),'Approuver 3 blocs')
  assert.equal(tr('unknown'),'unknown')
  const picker=languagePicker(()=> '')
  assert.match(picker,/aria-label="Langue"/)
  assert.match(picker,/value="fr" selected/)
  assert.match(picker,/Nederlands/)
  assert.match(picker,/English/)
  setLanguage('en',storage)
  assert.equal(tabName({}),'New review')
  assert.equal(tr('{n} blokken goedkeuren',{n:3}),'Approve 3 blocks')
  assert.equal(translatedError('De code is intussen gewijzigd. Vernieuw eerst je review.'),'The code has changed. Refresh the review first.')
  assert.equal(translatedError('Git: external message'),'Git: external message')
  setLanguage('nl',storage)
  assert.equal(tr('Goedgekeurd'),'Goedgekeurd')
})

test('translated messages are plain text with matching placeholders and cover static interface calls',async()=>{
  for(const [key,pair] of Object.entries(messages)){
    assert.equal(pair.length,2,key)
    for(const text of pair){
      assert.ok(text.trim().length,key)
      assert.doesNotMatch(text,/[<>"\r\n]/,key)
      assert.deepEqual(slots(text),slots(key),key)
    }
  }
  const web=new URL('../web/',import.meta.url)
  for(const file of await readdir(web)){
    if(!file.endsWith('.js')||['icons.js','messages.js'].includes(file))continue
    const code=await readFile(new URL(file,web),'utf8')
    for(const [,key] of code.matchAll(/\btr\('([^']*)'[,)]/g))assert.ok(Object.hasOwn(messages,key.trim()),file+': '+key)
  }
})

test('review metadata and session controls switch languages without translating filenames, notes or session names',()=>{
  const storage=profile(),esc=String,icon=()=>'',current=structuredClone(doc)
  const id=explanationKey(doc,'codex',{group:doc.groups[0]})
  for(const [lang,status,title,folder] of [['fr','Supprimé','Validation','Actuel'],['en','Deleted','Validation','Current'],['nl','Verwijderd','Validatie','Huidig']]){
    setLanguage(lang,storage)
    const html=renderTree(buildTree(doc,[0]),{doc,selected:0,path:h.path,collapsed:new Set(),esc,icon})
    assert.match(html,/<del>Wijzigingen.ts<\/del>/)
    assert.ok(html.includes(status))
    assert.equal(groupTitle(doc.groups[0]),'Wijzigingen · '+title)
    assert.equal(groupTitle({...doc.groups[0],ai:true}),doc.groups[0].title)
    assert.equal(timelineLabel({kind:'task',label:'Open'}),'Open')
    assert.equal(diffHeading(h),h.header)
    const projects=projectList([{name:'Wijzigingen',current:true,path:'Open',sessions:[{id:'one',label:'Goedgekeurd'}]}],'','',new Map(),{esc,icon})
    assert.ok(projects.html.includes(folder))
    assert.ok(projects.html.includes('Goedgekeurd'))
    assert.equal(explanationKey(doc,'codex',{group:doc.groups[0]})===id,lang==='nl')
  }
  assert.deepEqual(doc,current)
})

test('answer language is allow-listed for both agents, plans, reviews and explanations',()=>{
  for(const [code,expected] of [['nl','Nederlands'],['fr','Frans'],['en','Engels'],['injected text','Nederlands']]){
    const prompts=[promptFor([h],'Wijzigingen',false,code),promptFor([],'Wijzigingen',true,code),planPrompt([h],'',code),
      explanationPrompt([h],null,true,new Set(),code),auditRequest(doc,'assessment','goal',[],code).prompt,auditRequest(doc,'second','',[],code).prompt]
    for(const prompt of prompts){
      assert.ok(prompt.includes('Antwoord in het '+expected+'.'))
      assert.doesNotMatch(prompt,/injected text/)
    }
    assert.ok(prompts[0].includes(h.lines[0]))
    assert.match(prompts[3],/Alleen lezen/)
  }
})
