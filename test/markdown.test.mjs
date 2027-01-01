import test from 'node:test'
import assert from 'node:assert/strict'
import {chatMarkup} from '../web/markdown.js'

test('AI markdown renders headings, lists, paths, inline code and fenced JSON in the same response',()=>{
  const text=['**Advies**','', 'Zie [Command.cs:9](backend/Command.cs#L9).','','```json','{"force": true, "revision": 3}','```','',
    '- Met `Disallow`','- Zonder attribuut','','### Waarom?', '', '> Controleer de invoer.'].join('\n')
  const html=chatMarkup(text,null,[{path:'backend/Command.cs',hunks:[{id:'one',newStart:1,lines:['+first']},{id:'two',newStart:9,lines:['+attr']}]}])
  for(const token of ['<strong>Advies</strong>','<h3>Waarom?</h3>','<ul>','<li>','<blockquote>','<code>Disallow</code>','conversationDiff:two','json-key','json-value','copyCode'])assert.ok(html.includes(token),token)
  assert.doesNotMatch(html,/```|### |\]\(/)
})

test('AI markdown never inserts raw HTML, external image sources or provider actions',()=>{
  const html=chatMarkup('<script>x</script>\n\n![link](https://example.com/image.jpg)\n\n[x](javascript:alert(1))\n\n```js"><svg\n<img src=x>\n```')
  assert.doesNotMatch(html,/<script|<img|<svg|<a |href=|src="|previewImage/)
  assert.match(html,/&lt;img/)
  assert.match(chatMarkup('```json\n{"name":"<b>"}'),/&lt;b&gt;/)
  assert.match(chatMarkup('a | b\n---|---\n1 | 2'),/<table>/)
})
