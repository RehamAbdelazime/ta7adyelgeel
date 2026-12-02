/** Offline childhood pairs, both clue modes, identity rotation and answer integrity. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const ts = require('typescript');
require.extensions['.ts'] = (mod, filename) => mod._compile(ts.transpileModule(fs.readFileSync(filename,'utf8'),{
  compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true,resolveJsonModule:true},fileName:filename
}).outputText,filename);
const root=path.resolve(__dirname,'..');
const prefix='public/assets/game/runtime/minigames/visual-guess/';
const manifest=require('../src/game-core/minigames/visual-guess/star-childhood-v205.json');
const old=require('../src/game-core/minigames/visual-guess/visual-guess-questions.json').stars;
const {VisualGuessMiniGameService,getVisualGuessBank}=require('../src/game-core/minigames/visual-guess/visual-guess-service.ts');
const {pickStarPhotoVariant}=require('../src/game-core/minigames/visual-guess/star-photo-rotation.ts');
const stars=getVisualGuessBank('guess-star');
assert.equal(manifest.length,6);
assert.equal(stars.length,new Set([...old,...manifest].map(s=>s.personKey)).size);
assert.equal(new Set(stars.map(s=>s.id)).size,stars.length);
assert.equal(new Set(stars.map(s=>s.name.ar)).size,stars.length);
assert.equal(new Set(stars.map(s=>s.name.en)).size,stars.length);
function jpegDimensions(bytes){
  assert(bytes[0]===255&&bytes[1]===216&&bytes.at(-1)===217);
  for(let p=2;p<bytes.length-9;){
    if(bytes[p]!==255){p++;continue;}
    const marker=bytes[p+1];
    if(marker===255){p++;continue;}
    if(marker===217||marker===218)break;
    const len=bytes.readUInt16BE(p+2);
    assert(len>=2);
    if([0xc0,0xc1,0xc2,0xc3,0xc5,0xc6,0xc7,0xc9,0xca,0xcb,0xcd,0xce,0xcf].includes(marker))
      return [bytes.readUInt16BE(p+7),bytes.readUInt16BE(p+5)];
    p+=len+2;
  }
  throw Error('Missing JPEG dimensions');
}
const hashes=new Set();
for(const star of manifest){
  assert(star.name.en&&star.name.ar&&star.personKey);
  assert(['easy','medium','hard'].includes(star.difficulty));
  for(const v of star.childhoodVariants){
    assert(/^Stars\/Adult\/childhood-\d{2,}\.jpg$/.test(v.asset));
    assert(/^Stars\/Childhood\/childhood-\d{2,}\.jpg$/.test(v.childhoodAsset));
    for(const rel of [v.asset,v.childhoodAsset]){
      const bytes=fs.readFileSync(path.join(root,prefix,rel));
      assert(bytes.length>1500);
      assert.deepEqual(jpegDimensions(bytes),[600,900]);
      const hash=crypto.createHash('sha256').update(bytes).digest('hex');
      assert(!hashes.has(hash),'Duplicate photo bytes'); hashes.add(hash);
      if(process.argv.includes('--check-dist')){
        const built=fs.readFileSync(path.join(root,'dist',prefix.replace(/^public\//,''),rel));
        assert(bytes.equals(built),'Bundled photo differs: '+rel);
      }
    }
  }
}
const mem=new Map();const storage={getItem:k=>mem.get(k)??null,setItem:(k,v)=>mem.set(k,v)};
const game=new VisualGuessMiniGameService('guess-star',storage);
const seen={easy:new Set(),medium:new Set(),hard:new Set()};
const seenChildren=new Set(),modes=new Set();
const schedule=['easy','medium','hard','hard'];
for(let tour=0;tour<80;tour++){
  game.beginTour();const inTour=new Set();
  for(let round=1;round<=4;round++){
    game.startRound(round,1705+tour*911+round*37);
    const ar=game.getSnapshot('ar'),en=game.getSnapshot('en'),d=schedule[round-1];
    const item=stars.find(s=>s.id===ar.questionId);assert(item);
    assert.equal(ar.questionDifficulty,d);assert(!inTour.has(item.id));inTour.add(item.id);
    if(seen[d].size<stars.filter(x=>x.difficulty===d).length)assert(!seen[d].has(item.id),'Identity repeated before difficulty exhausted');
    seen[d].add(item.id);
    const data=ar.visualGuess;modes.add(data.mode);
    for(const snap of [ar,en]){
      assert.equal(snap.visualGuess.correctLabel,null);assert.equal(snap.visualGuess.correctOptionNumber,null);
      assert.equal(snap.visualGuess.choices.length,4);assert.equal(new Set(snap.visualGuess.choices.map(c=>c.value)).size,4);
      assert.equal(new Set(snap.visualGuess.choices.map(c=>c.label)).size,4);
      assert(snap.visualGuess.choices.every(c=>stars.find(s=>s.id===c.value)?.gender===item.gender));
    }
    if(data.mode==='childhood'){
      seenChildren.add(item.personKey);
      const v=item.childhoodVariants.find(v=>data.childhoodImageUrl.endsWith(v.childhoodAsset));
      assert(v&&data.imageUrl.endsWith(v.asset));assert.equal(data.eyesImageUrl,null);
    }else{
      assert.equal(data.mode,'eyes');assert(data.eyesImageUrl.includes('/Stars/Eyes/'));assert.equal(data.childhoodImageUrl,null);
    }
    game.setStatus('answering');game.resolveRound();
    assert.equal(game.getSnapshot('ar').visualGuess.correctLabel,item.name.ar);
    assert.equal(game.getSnapshot('en').visualGuess.correctLabel,item.name.en);
  }
}
assert.equal(seenChildren.size,6);assert.equal(modes.size,2);
const oldVariant=old[0].photoVariants[0],childVariant=manifest[0].childhoodVariants[0];
const rotationMem=new Map(),rotationStorage={getItem:k=>rotationMem.get(k)??null,setItem:(k,v)=>rotationMem.set(k,v)};
const mixed=[oldVariant,childVariant];
const selected=Array.from({length:8},()=>pickStarPhotoVariant('test-person',mixed,()=>0.1,rotationStorage).id);
for(let i=1;i<selected.length;i++)assert.notEqual(selected[i],selected[i-1]);
console.log('Childhood PASS: '+stars.length+' unique people, all 6 childhood/adult pairs, 320 rounds, both modes and identity freshness.');
