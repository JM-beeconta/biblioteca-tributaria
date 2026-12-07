import test from 'node:test';
import assert from 'node:assert/strict';
import { carryCoverage } from '../lib/coverage.mjs';
import { changeSignals } from '../lib/integrity.mjs';

test('un backfill SII conserva alcance y fecha de cobertura BCN',()=>{
  const previous={bcn_coverage:{base:[],missing:[{idNorma:123}]},bcn_coverage_checked_at:'2026-12-07',bcn_coverage_scope:'base_and_modifiers'};
  assert.deepEqual(carryCoverage(previous),previous);
});
test('exportación histórica sin modificatorias no borra el control anterior',()=>{
  const previous={bcn_coverage:{modifiers_expected:127},bcn_coverage_checked_at:'2026-12-07'};
  const stats={generated_at:'2026-12-08',bcn_coverage:{history_checked:true,modifiers_checked:false,base:[{code:'LRM',history_failed:['2014-04-01']}]}};
  const next=carryCoverage(previous,stats);
  assert.equal(next.bcn_coverage.modifiers_expected,127);
  assert.equal(next.bcn_history_checked_at,'2026-12-08');
  assert.deepEqual(next.bcn_history_coverage.base[0].history_failed,['2014-04-01']);
});
test('control completo reemplaza cobertura antigua sin borrar historia',()=>{
  const previous={bcn_history_coverage:{history_checked:true},bcn_history_checked_at:'2026-12-01'};
  const fresh={generated_at:'2026-12-08',bcn_coverage:{modifiers_checked:true,base:[]}};
  const next=carryCoverage(previous,fresh);
  assert.equal(next.bcn_coverage_scope,'base_and_modifiers');
  assert.equal(next.bcn_coverage_checked_at,'2026-12-08');
  assert.equal(next.bcn_history_checked_at,'2026-12-01');
});
test('señales conservan contexto y no asignan vigencia',()=>{
  const signals=changeSignals('Déjase sin efecto la Circular N° 12 de 2023. Derógase el artículo 4.');
  assert.equal(signals.length,1); // ambos marcadores quedan en el mismo contexto
  assert.match(signals[0].excerpt,/Circular N° 12 de 2023/);
  assert.equal(changeSignals('La Circular N° 12 regula las donaciones.').length,0);
});
