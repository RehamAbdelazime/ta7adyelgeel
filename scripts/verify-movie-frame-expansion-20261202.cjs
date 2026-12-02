const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const ts=require('typescript');
require.extensions['.ts']=(mod,file)=>mod._compile(ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true,resolveJsonModule:true},fileName:file}).outputText,file);
const {VisualGuessMiniGameService,getVisualGuessBank}=require('../src/game-core/minigames/visual-guess/visual-guess-service.ts');
const manifest=require('../src/game-core/minigames/visual-guess/movie-clues.generated.json');
const bank=getVisualGuessBank('guess-movie');
const newClues=manifest.clues.filter(c=>c.kind==='frame'&&c.id.endsWith('__user_20261202'));
assert.equal(newClues.length,16);
const freshIds=new Set(newClues.map(c=>c.movieId));
assert.equal(freshIds.size,16);
const normalize=s=>s.normalize('NFKC').replace(/[\u064B-\u065F\u0670]/g,'').replace(/[إأآ]/g,'ا').replace(/ى/g,'ي').replace(/ة/g,'ه').replace(/[^\p{L}\p{N}]/gu,'').toLowerCase();
const data=new Map();const storage={getItem:k=>data.get(k)??null,setItem:(k,v)=>data.set(k,v)};
const game=new VisualGuessMiniGameService('guess-movie',storage);
const seen={easy:new Set(),medium:new Set(),hard:new Set()};
const tiers=Object.fromEntries(Object.keys(seen).map(d=>[d,bank.filter(m=>m.difficulty===d).length]));
const observed=new Set(),frameSeen=new Set();
let rounds=0;
// Same service across tours: session-level exhaustion, not just new service per tour.
for(let tour=0;tour<Math.max(tiers.easy,tiers.medium,tiers.hard)*3;tour++){
 game.beginTour();const used=new Set();
 for(let round=1;round<=4;round++){
  game.startRound(round,1988+tour*1031+round*37);
  const ar=game.getSnapshot('ar'),en=game.getSnapshot('en');
  const d=['easy','medium','hard','hard'][round-1];assert.equal(ar.questionDifficulty,d);assert(!used.has(ar.questionId));used.add(ar.questionId);
  if(seen[d].size<tiers[d])assert(!seen[d].has(ar.questionId),`Session duplicate before tier exhaustion: ${ar.questionId}`);
  seen[d].add(ar.questionId);observed.add(ar.questionId);
  for(const snap of [ar,en]){assert.equal(snap.visualGuess.choices.length,4);assert.equal(new Set(snap.visualGuess.choices.map(c=>c.value)).size,4);assert.equal(new Set(snap.visualGuess.choices.map(c=>c.label)).size,4);assert.equal(snap.visualGuess.correctOptionNumber,null);assert.equal(snap.visualGuess.correctLabel,null);}
  if(freshIds.has(ar.questionId)&&ar.visualGuess.movieClueKind==='frame'&&ar.visualGuess.imageUrl.endsWith('__user_20261202.webp')){
   frameSeen.add(ar.questionId);assert.equal(ar.visualGuess.posterReveal,null);
   for(const snap of [ar,en])assert.equal(new Set(snap.visualGuess.choices.map(c=>normalize(c.label))).size,4);
   const item=bank.find(m=>m.id===ar.questionId);const correct=ar.visualGuess.choices.find(c=>c.value===item.id);assert.equal(correct.label,item.name.ar);
   for(const c of ar.visualGuess.choices.filter(c=>c.value!==item.id))assert(item.distractorIds.includes(c.value));
   game.setStatus('answering');game.resolveRound();assert.equal(game.getSnapshot('ar').visualGuess.correctOptionNumber,correct.optionNumber);
  }
  rounds++;
 }
}
assert.equal(observed.size,bank.length);assert.equal(frameSeen.size,16,`New frames exercised: ${frameSeen.size}/16`);
console.log(`Expansion PASS: ${rounds} rounds, ${observed.size} titles, all 16 new frames, session freshness and bilingual distinct choices.`);
