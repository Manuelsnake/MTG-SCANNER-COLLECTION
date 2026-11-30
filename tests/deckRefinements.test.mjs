import assert from 'node:assert/strict';
import test from 'node:test';
import { chooseDeckCommander, deckCoverEntry, deckStacks } from '../src/pages/deckList.ts';
import { createRefreshTask } from '../src/services/refreshTask.ts';

test('la copertina automatica usa il comandante e non una carta casuale', () => {
  const cards=[{name:'Land',quantity:99,commander:false},{name:'Leader',quantity:1,commander:false}];
  assert.equal(deckCoverEntry({cards}),undefined);
  const promoted=chooseDeckCommander(cards,1);
  assert.equal(deckCoverEntry({cards:promoted}).name,'Leader');
  assert.equal(deckCoverEntry({cards:promoted,cover:'Land'}).name,'Land');
  assert.equal(promoted.reduce((n,c)=>n+c.quantity,0),100);
});
test('scegliere un comandante conserva stampe, finiture e tutte le copie importate', () => {
  const cards=[{name:'Old',quantity:1,commander:true},{name:'New',quantity:3,commander:false,scryfall_id:'new-print',finish:'foil'}];
  const promoted=chooseDeckCommander(cards,1);
  assert.equal(promoted.filter(c=>c.commander).length,1);
  assert.equal(promoted.find(c=>c.commander).name,'New');
  assert.equal(promoted.find(c=>c.name==='New'&&!c.commander).quantity,2);
  assert.ok(promoted.filter(c=>c.name==='New').every(c=>c.scryfall_id==='new-print'&&c.finish==='foil'));
  assert.equal(promoted.reduce((n,c)=>n+c.quantity,0),4);
  assert.equal(chooseDeckCommander(promoted,0,true).filter(c=>c.commander).length,2);
});
test('le pile dividono i gruppi lunghi senza perdere o ripetere carte', () => {
  const groups=[['Creature',Array.from({length:35},(_,i)=>i)],['Terre',Array.from({length:26},(_,i)=>i+35)]];
  const stacks=deckStacks(groups,12);
  assert.equal(stacks.length,6);
  assert.ok(stacks.every(s=>s.indexes.length<=12));
  assert.deepEqual(stacks.flatMap(s=>s.indexes),Array.from({length:61},(_,i)=>i));
});
test('71 notifiche concorrenti accorpano gli aggiornamenti mantenendo quello finale', async () => {
  let calls=0,release;
  const first=new Promise(resolve=>{release=resolve});
  const refresh=createRefreshTask(async()=>{if(++calls===1)await first;});
  const promises=Array.from({length:71},()=>refresh());
  assert.equal(calls,1);release();await Promise.all(promises);
  assert.equal(calls,2);await refresh();assert.equal(calls,3);
});
test('un aggiornamento fallito non impedisce i tentativi successivi',async()=>{
  let calls=0;
  const refresh=createRefreshTask(async()=>{if(++calls===1)throw Error('offline');});
  await assert.rejects(refresh(),/offline/);await refresh();assert.equal(calls,2);
});
