// Diagnóstico determinista sobre el corpus local. Una cita detectada no acredita
// vigencia, pertinencia ni identidad de un decreto; es una pista de revisión.
export const REQUIRED_NORMS = [
  { idNorma: 1229250, label: 'Ley 21.850' },
  { idNorma: 213294, label: 'Ley 19.885' },
  { idNorma: 1060093, label: 'DS 18 de 2013 (DO 2014)' },
  { idNorma: 1174623, label: 'Ley 21.440' },
  { idNorma: 1218629, label: 'DS 1.093 de 2022 (DO 2025)' },
  { idNorma: 18967, label: 'DL 3.063 (DS 2.385 de 1996)' },
];
const lawNumber = (value) => String(value ?? '').replace(/\./g, '');
export function citedLaws(text) {
  return new Set([...String(text ?? '').matchAll(/\bley(?:es)?\s+(?:(?:n(?:[.°ºo]|\s)*|n[uú]mero)\s*)?(\d{1,2}\.\d{3}|\d{4,5})(?![\d.])/gi)]
    .map((m) => lawNumber(m[1])));
}
function lawIdentity(doc) {
  if (doc.source !== 'BCN' || doc.type !== 'norma') return null;
  if (doc.norm_code === 'LIHD') return '16271';
  const match = String(doc.norm_code ?? '').match(/^LEY[- ]([\d.]+)$/i)
    ?? String(doc.title ?? '').match(/^Ley\s+([\d.]+)\b/i);
  return match ? lawNumber(match[1]) : null;
}
// Señal textual, no veredicto jurídico. Preserva el documento y contexto original.
export function changeSignals(text, limit = 5) {
  const compact = String(text ?? '').replace(/\s+/g, ' ');
  const pattern = /\b(?:d[eé]jas[ei]|deja(?:n|do|da)?|dej[oó]|dejar(?:se)?)\s+sin\s+efecto\b|\b(?:der[oó]gase|deroga(?:n|do|da|ci[oó]n|r)?|derog[oó])\b|\b(?:reempl[aá]zase|sustit[uú]yese|modif[ií]case)\b/gi;
  const found = [];
  for (const match of compact.matchAll(pattern)) {
    const start = Math.max(0, match.index - 100);
    const end = Math.min(compact.length, match.index + match[0].length + 150);
    const excerpt = compact.slice(start,end).trim();
    if (!found.some(x => x.excerpt === excerpt)) found.push({ phrase:match[0], excerpt });
    if (found.length >= limit) break;
  }
  return found;
}
function current(doc, today) {
  return !doc.historical_version && !doc.deferred_by_event &&
    (!doc.valid_from || doc.valid_from <= today) && (!doc.valid_to || doc.valid_to >= today) &&
    (!doc.future_version || Boolean(doc.valid_from));
}
export function createIntegrityAudit(documents, today = new Date().toISOString().slice(0, 10)) {
  const laws = new Set(documents.map(lawIdentity).filter(Boolean));
  const missing = new Map();
  const bodies = new Map();
  const missingFiles = [];
  const changeCandidates = [];
  const readableIds = new Set();
  return {
    observe(doc, body, readable = true) {
      if (!readable || !String(body ?? '').trim()) missingFiles.push(doc.id);
      else readableIds.add(doc.id);
      if (readable && (doc.source === 'SII' || (doc.source === 'BCN' && doc.type === 'norma' && !doc.historical_version))) {
        const signals = changeSignals(body);
        if (signals.length) changeCandidates.push({id:doc.id, title:doc.title, source:doc.source, source_url:doc.source_url, date:doc.date ?? null, signals});
      }
      if (doc.source === 'BCN' && doc.type === 'norma' && REQUIRED_NORMS.some((n) => String(n.idNorma) === String(doc.idNorma))) {
        bodies.set(doc.id, readable ? String(body ?? '') : '');
      }
      if (doc.source !== 'SII' || !readable) return;
      for (const number of citedLaws(body)) {
        if (laws.has(number)) continue;
        const entry = missing.get(number) ?? { number, count: 0, examples: [] };
        entry.count++;
        if (entry.examples.length < 3) entry.examples.push({ id: doc.id, title: doc.title, source_url: doc.source_url });
        missing.set(number, entry);
      }
    },
    report(meta = {}) {
      const required = REQUIRED_NORMS.map((norm) => {
        const all = documents.filter((d) => d.source === 'BCN' && d.type === 'norma' && String(d.idNorma) === String(norm.idNorma));
        const active = all.filter((d) => current(d, today)).sort((a,b) => String(b.valid_from ?? '').localeCompare(String(a.valid_from ?? '')));
        const selected = active[0];
        const hasBody = Boolean(selected && bodies.get(selected.id)?.trim());
        return { ...norm, status: !all.length ? 'missing' : !hasBody ? 'review' : 'present',
          source_url: 'https://www.bcn.cl/leychile/navegar?idNorma=' + norm.idNorma,
          document_id: selected?.id ?? null, valid_from: selected?.valid_from ?? null,
          versions: all.length, historical_versions: all.filter((d) => d.historical_version).length,
          future_versions: all.filter((d) => d.deferred_by_event || d.valid_from > today).length };
      });
      const lrm = required.find((n) => n.idNorma === 18967);
      const body = bodies.get(lrm.document_id) ?? '';
      const letters = 'ABCDEFGHIJK'.split('');
      const missingHeadings = letters.filter((l) => !new RegExp('^\\s*Art(?:[íi]culo|\\.)\\s+46\\s*' + l + '\\b', 'im').test(body));
      const missingArticles = letters.filter((l) => !documents.some((d) => d.source === 'BCN' && d.type === 'articulo' &&
        String(d.idNorma) === '18967' && d.id.startsWith(lrm.document_id + '-art-') &&
        String(d.article ?? '').replace(/\s/g, '').toUpperCase() === '46' + l && readableIds.has(d.id)));
      const coverage = meta.bcn_coverage ?? null;
      return { checked_on: today, corpus_documents: documents.length, required,
        lrm_title_viii_bis: { document_id: lrm.document_id, title_found: /t[íi]tulo\s+VIII\s+bis/i.test(body),
          missing_headings: missingHeadings, missing_article_records: missingArticles },
        missing_or_empty_files: missingFiles,
        bcn_coverage: coverage,
        bcn_coverage_checked_at: meta.bcn_coverage_checked_at ?? null,
        bcn_coverage_scope: meta.bcn_coverage_scope ?? null,
        bcn_history_checked_at: meta.bcn_history_checked_at ?? null,
        historical_versions_for_review: (meta.bcn_history_coverage?.base ?? []).flatMap(n => (n.history_failed ?? []).map(version => ({code:n.code,version}))),
        future_versions_for_review: (coverage?.base ?? []).flatMap((n) => (n.future_versions ?? []).filter((v) => !(n.future_stored ?? []).includes(v) && !(n.future_identical ?? []).includes(v)).map((v) => ({code:n.code, version:v}))),
        change_candidates: changeCandidates,
        cited_law_candidates: [...missing.values()].sort((a,b) => b.count - a.count || Number(a.number) - Number(b.number)),
        limitations: ['Citas explícitas a leyes numeradas en texto local SII; no prueba exhaustiva de dependencias jurídicas.',
          'Ausencia de una versión almacenada puede corresponder a texto idéntico; requiere verificación BCN.',
          'Las señales de cambio son menciones textuales; no prueban qué norma fue afectada, su alcance ni vigencia. Consultar la fuente oficial.'] };
    },
  };
}

export function integrityHtml(report) {
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const link = (id) => 'documentos/' + encodeURIComponent(id) + '.html';
  const rows = report.required.map((n) => '<tr><td><a href="' + esc(n.source_url) + '">' + esc(n.label) + '</a></td><td>' +
    esc(({missing:'Faltante',review:'Revisar texto / vigencia',present:'Texto presente'})[n.status]) + '</td><td>' +
    (n.document_id ? '<a href="' + link(n.document_id) + '">Ficha</a>' : '—') + '</td><td>' + n.versions + '</td></tr>').join('');
  const lrm = report.lrm_title_viii_bis;
  return '<!doctype html><html lang="es"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Integridad normativa · Beeconta</title>' +
    '<style>body{font:16px system-ui;margin:0;color:#17233a;background:#fcf3e0}main{max-width:1000px;margin:auto;padding:32px 20px}h1,h2,a{color:#003dd0}table{width:100%;border-collapse:collapse;background:white}th,td{text-align:left;padding:10px;border-bottom:1px solid #ddd}li{margin:7px 0}section{margin:28px 0}</style><main><a href="./">← Biblioteca Tributaria</a><h1>Integridad normativa</h1><p>Revisión del corpus publicado: ' +
    esc(report.checked_on) + ' · ' + report.corpus_documents + ' documentos. <a href="data/integrity.json">Informe JSON completo</a>.</p>' +
    '<section><h2>Normas prioritarias</h2><table><thead><tr><th>Norma / fuente oficial</th><th>Estado</th><th>Biblioteca</th><th>Versiones</th></tr></thead><tbody>' + rows + '</tbody></table></section>' +
    '<section><h2>DL 3.063 · Título VIII bis</h2><p>Título encontrado: ' + (lrm.title_found?'Sí':'No') + '. Encabezados por revisar: ' + esc(lrm.missing_headings.join(', ') || 'ninguno') +
    '. Artículos sin ficha individual: ' + esc(lrm.missing_article_records.join(', ') || 'ninguno') + '.</p></section>' +
    '<section><h2>Control BCN y archivos</h2><p>Archivos faltantes o vacíos: ' + report.missing_or_empty_files.length + '. Modificatorias reportadas faltantes: ' +
    (report.bcn_coverage ? report.bcn_coverage.missing?.length ?? 'sin dato' : 'sin datos de cobertura') + '. Versiones futuras por revisar: ' + report.future_versions_for_review.length + '.</p></section>' +
    '<section><h2>Señales de modificación, derogación o doctrina dejada sin efecto</h2><p>' + report.change_candidates.length + ' documentos con señales textuales; requieren revisión humana. Consulte el JSON para ver los contextos y fuentes.</p><p>Último control BCN: ' + esc(report.bcn_coverage_checked_at || 'sin fecha') + ' · ' + esc(report.bcn_coverage_scope || 'sin alcance registrado') + '.</p></section>' +
    '<section><h2>Leyes citadas sin identidad de ley en el corpus</h2><p>' + report.cited_law_candidates.length + ' candidatas para revisión. No implica que sean normas tributarias aplicables ni que deban incorporarse automáticamente.</p><ol>' +
    report.cited_law_candidates.slice(0,50).map((n)=>'<li>Ley ' + esc(n.number) + ' · ' + n.count + ' documentos SII; ' + n.examples.map((e)=>'<a href="' + link(e.id) + '">' + esc(e.id) + '</a>').join(' · ') + '</li>').join('') + '</ol></section>' +
    '<section><h2>Limitaciones</h2><ul>' + report.limitations.map((s)=>'<li>'+esc(s)+'</li>').join('') + '</ul></section></main></html>';
}
