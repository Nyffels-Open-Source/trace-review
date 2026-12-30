// The IPC payload may select a language, never supply prompt instructions.
export function responseLanguage(language){
  if(language==='fr')return 'Antwoord in het Frans.'
  if(language==='en')return 'Antwoord in het Engels.'
  return 'Antwoord in het Nederlands.'
}
