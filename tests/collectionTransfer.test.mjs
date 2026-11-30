import test from 'node:test';
import assert from 'node:assert/strict';
import { deckCardTable, inventoryCardTable, mapCsvColumns, mapCsvRow, parseCollectionCsv, parseCollectionText, readDeckCsv } from '../src/pages/collectionCsv.ts';

const id = 'dbbbbeac-a7bc-4e39-a294-d6c3de8321e3';

test('inventory exports recover the exact printing and quantities in CSV and tabular text', () => {
  const item = {
    card_name: 'Card, with "quotes"', printed_name: 'Carta con accènto', set_code: 'THS',
    collector_number: '214a', scryfall_id: id, quantity: 17, finish: 'etched', condition: 'LP', language: 'it',
  };
  for (const [separator, parse] of [[',', parseCollectionCsv], ['\t', parseCollectionText]]) {
    const { headers, rows } = parse('\uFEFF' + inventoryCardTable([item], separator));
    const { mapping } = mapCsvColumns(headers);
    const row = mapCsvRow(rows[0], mapping, headers.length);
    assert.deepEqual(row.errors, []);
    assert.deepEqual([row.name, row.set, row.number, row.id, row.quantity, row.finish, row.condition, row.language],
      [item.card_name, item.set_code, item.collector_number, id, 17, 'etched', 'LP', 'it']);
  }
});

test('plain lists accept name, quantity and exact printing notation', () => {
  const { headers, rows } = parseCollectionText('Commander\n1 Colosso di Akros (THS) 214 *F*\nDeck\n2x Sol Ring');
  const { mapping } = mapCsvColumns(headers);
  const [first, second] = rows.map((row) => mapCsvRow(row, mapping, headers.length));
  assert.deepEqual([first.name, first.set, first.number, first.finish, second.quantity], ['Colosso di Akros', 'THS', '214', 'foil', 2]);
});

test('deck CSV round trip preserves roles, printing and finish and rejects invalid commander quantities', () => {
  const cards = [
    {name:'Commander, with comma',quantity:1,commander:true,scryfall_id:id,finish:'foil'},
    {name:'Companion',quantity:1,commander:false,companion:true},
    {name:'Forest',quantity:32,commander:false},
  ];
  const result = readDeckCsv(deckCardTable(cards));
  assert.deepEqual(result.errors, []);
  assert.deepEqual(JSON.parse(JSON.stringify(result.cards)), cards);
  assert.equal(readDeckCsv('Name,Quantity,Role\nWrong,2,Commander').errors.length, 1);
});
