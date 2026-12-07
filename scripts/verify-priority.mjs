import fs from 'node:fs/promises';
import assert from 'node:assert/strict';
const base = (process.env.PAGE_URL ?? '').trim().replace(/\/$/, '');
const bust = Date.now();
async function read(path) {
  if (!base) return fs.readFile('dist/' + path, 'utf8');
  let last;
  for (let i=0; i<6; i++) {
    try {
      const r = await fetch(base + '/' + path + '?v=' + bust, {cache:'no-store',signal:AbortSignal.timeout(60000)});
      if (!r.ok) throw Error('HTTP '+r.status);
      return await r.text();
    } catch(e) { last=e; if(i<5) await new Promise(r=>setTimeout(r,3000)); }
  }
  throw Error(path + ': '+last.message);
}
const catalog = JSON.parse(await read('data/catalog.json'));
const report = JSON.parse(await read('data/integrity.json'));
const home = await read('integridad.html');
const llms = await read('llms.txt');
assert.equal(report.corpus_documents,catalog.length,'integrity.json / catálogo');
assert.match(home,/Integridad normativa/);
assert.match(llms,/data\/integrity\.json/);
assert.ok(Array.isArray(report.change_candidates));
const required = [
 ['bcn-ley-21850-1229250',1229250],['bcn-ley-19885-213294',213294],
 ['bcn-ley-21440-1174623',1174623],['bcn-ds18-2013',1060093],
 ['bcn-ds1093-2022',1218629],['bcn-lrm',18967],
 ...'abcdefghijk'.split('').map(l=>['bcn-lrm-art-46-'+l,18967])
];
const byId = new Map(catalog.map(d=>[d.id,d]));
for(const [id,officialId] of required) {
  const doc = byId.get(id);
  assert.ok(doc,'No figura en catálogo: '+id);
  assert.equal(Number(doc.idNorma),officialId,'Identidad: '+id);
  assert.equal(new URL(doc.source_url).searchParams.get('idNorma'),String(officialId));
  assert.ok(!report.missing_or_empty_files.includes(id),'Texto faltante: '+id);
  const html = await read(doc.html_path);
  assert.match(html,/class="legal-paragraph/, 'Texto legible: '+id);
  assert.ok(html.includes('idNorma='+officialId),'Fuente oficial en ficha: '+id);
  console.log('Ficha verificada: '+id);
}
assert.equal(report.lrm_title_viii_bis.title_found,true,'Título VIII bis');
assert.deepEqual(report.lrm_title_viii_bis.missing_headings,[]);
assert.deepEqual(report.lrm_title_viii_bis.missing_article_records,[]);
assert.ok(report.required.every(n=>n.status==='present'),'Normas prioritarias no verificadas');
console.log('Validación '+(base?'pública':'local')+': '+required.length+' fichas, informe y protocolo IA.');
