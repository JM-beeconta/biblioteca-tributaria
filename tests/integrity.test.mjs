import test from 'node:test';
import assert from 'node:assert/strict';
import { restoreLeyChileHeadings, splitArticlesForTests } from '../lib/bcn.mjs';
import { citedLaws, createIntegrityAudit, integrityHtml } from '../lib/integrity.mjs';

test('restaura los encabezados rotos de LRM conservando la nota marginal', () => {
  const raw = 'T Ley 21440\nArt. 1\nD.O. 12.04.2022 ÍTULO VIII BIS\n\nA Ley 21440\nArt. 1\nD.O. 12.04.2022 rtículo 46 A.- Régimen de donaciones.\n\nA Ley 21440\nArt. 1\nD.O. 12.04.2022 rtículo 46 F.- Registro público de entidades donatarias.';
  const fixed = restoreLeyChileHeadings(raw);
  assert.match(fixed, /TÍTULO VIII BIS/);
  assert.match(fixed, /Nota marginal LeyChile: Ley 21440 Art\. 1 D\.O\. 12\.04\.2022/);
  assert.deepEqual(splitArticlesForTests(raw).map((a) => a.number), ['46 A','46 F']);
  assert.equal(restoreLeyChileHeadings(fixed), fixed);
});
test('leyes citadas se deduplican y no confunden decretos', () => {
  assert.deepEqual([...citedLaws('Ley N° 19.885 y ley 19885; Ley 21.440; decreto 1093.')], ['19885','21440']);
});
test('distingue norma ausente, archivo no legible, y artículos sin ficha', () => {
  const lrm = {id:'bcn-lrm',idNorma:18967,type:'norma',source:'BCN'};
  const law = {id:'law',idNorma:1174623,norm_code:'LEY-21440',type:'norma',source:'BCN'};
  const sii = {id:'sii-1',source:'SII',title:'Circular'};
  const audit = createIntegrityAudit([lrm,law,sii],'2026-12-07');
  audit.observe(lrm,'TÍTULO VIII BIS\nArtículo 46 A.- Régimen de donaciones.');
  audit.observe(law,'',false);
  audit.observe(sii,'Ley N° 19.885 y Ley 21.440');
  const report = audit.report();
  assert.equal(report.required.find(n=>n.idNorma===1174623).status,'review');
  assert.equal(report.required.find(n=>n.idNorma===213294).status,'missing');
  assert.equal(report.lrm_title_viii_bis.title_found,true);
  assert.ok(!report.lrm_title_viii_bis.missing_headings.includes('A'));
  assert.ok(report.lrm_title_viii_bis.missing_article_records.includes('A'));
  assert.deepEqual(report.missing_or_empty_files,['law']);
  assert.deepEqual(report.cited_law_candidates.map(x=>x.number),['19885']);
  assert.match(integrityHtml(report),/Integridad normativa/);
});
