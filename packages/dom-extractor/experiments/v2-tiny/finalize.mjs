// Freeze the selected distilled first stage with the original two-pass author recipe.
import fs from 'node:fs'
const path='.work/choice.json'
const selected=JSON.parse(fs.readFileSync(path))
const supervised=JSON.parse(fs.readFileSync('.work/selection-direct.json'))
const options={...selected,stageScores:undefined,article:0,title:0,date:0,body:0,author:0,cut:.55,
 stageTraining:'V2 pseudo-labels on training and validation pages, followed by two human-label author passes',
 supervised,distilledSearchWinner:{author:selected.author,cut:selected.cut}}
fs.writeFileSync(path,JSON.stringify(options,null,2)+'\n')
