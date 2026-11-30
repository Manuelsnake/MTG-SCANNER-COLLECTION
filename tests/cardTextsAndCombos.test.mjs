import assert from 'node:assert/strict';
import test from 'node:test';
import { cardFaces, cardRules, needsPrintedRules } from '../src/components/cardFactsData.ts';
import { comboLines, comboPieceState } from '../src/pages/comboDetails.ts';

test('il testo italiano della stampa ha precedenza senza cambiare Oracle inglese', () => {
  const card={name:'Colossus',printed_name:'Colosso',lang:'it',type_line:'Artifact Creature',printed_type_line:'Creatura Artefatto',oracle_text:'Defender',printed_text:'Difensore'};
  assert.deepEqual(cardRules(card),{name:'Colosso',typeLine:'Creatura Artefatto',text:'Difensore',printed:true,englishFallback:false});
  assert.equal(card.oracle_text,'Defender');
  assert.equal(needsPrintedRules(card),false);
});
test('il fallback inglese è dichiarato e la vecchia cache richiede i dettagli', () => {
  const card={name:'Card',lang:'it',oracle_text:'Draw a card.',printed_text:null};
  assert.equal(cardRules(card).englishFallback,true);
  assert.equal(needsPrintedRules(card),true);
  assert.equal(cardRules({...card,lang:'en'}).englishFallback,false);
  assert.equal(needsPrintedRules({...card,lang:'en'}),false);
  assert.equal(needsPrintedRules({...card,oracle_text:''}),false);
});
test('entrambe le facce conservano tipo e regole localizzati, anche da JSON della cache', () => {
  const card={name:'A // B',lang:'it',card_faces:JSON.stringify([
    {name:'A',printed_name:'Fronte',type_line:'Instant',printed_type_line:'Istantaneo',oracle_text:'Draw.',printed_text:'Pesca.'},
    {name:'B',printed_name:'Retro',oracle_text:'Add {G}.',printed_text:'Aggiungi {G}.'}
  ])};
  assert.equal(cardRules(card,cardFaces(card)[0]).typeLine,'Istantaneo');
  assert.equal(cardRules(card,cardFaces(card)[1]).text,'Aggiungi {G}.');
  assert.equal(needsPrintedRules(card),false);
  assert.deepEqual(cardFaces({...card,card_faces:'broken json'}),[]);
});
test('i passaggi della fonte mantengono ordine, mana e riferimenti, senza HTML', () => {
  assert.deepEqual(comboLines('1. Activate [[Card]]: add {C}{C}.\r\n\n2. [Repeat](https://commanderspellbook.com/).'),['Activate Card: add {C}{C}.','Repeat.']);
  assert.deepEqual(comboLines(''),[]);
  assert.equal(comboPieceState({zones:['B'],battlefield_state:'Untapped',must_be_commander:true}),'campo di battaglia · Campo di battaglia: Untapped · Deve essere il comandante');
});
