import fs from 'node:fs/promises';
import path from 'node:path';

async function readJson(file, fallback = null) {
  try { return JSON.parse(await fs.readFile(file, 'utf8')); } catch { return fallback; }
}

async function jsonFiles(dir) {
  try {
    const entries = await fs.readdir(dir, { withFileTypes: true });
    const files = [];
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) files.push(...await jsonFiles(full));
      else if (entry.isFile() && entry.name.endsWith('.json')) files.push(full);
    }
    return files.sort();
  } catch {
    return [];
  }
}

function stableSort(documents) {
  return [...documents].sort((a, b) => {
    const dateA = a.date ?? `${a.year ?? 0}-01-01`;
    const dateB = b.date ?? `${b.year ?? 0}-01-01`;
    return dateB.localeCompare(dateA) || String(a.title ?? '').localeCompare(String(b.title ?? ''), 'es');
  });
}

// Fusiona documentos nuevos contra los existentes por id, con un respaldo por source_url para
// reconocer un documento que cambió de id (p.ej. una renumeración). Ese respaldo por URL sólo es
// seguro cuando la URL identifica a un único documento: varios artículos BCN citan legítimamente
// la misma norma (misma source_url), y si se les aplicara el respaldo por URL, cada documento
// nuevo "robaría" la URL del anterior y lo borraría en cascada — por eso se excluyen las URLs
// que más de un documento comparte a propósito.
export function mergeDocuments(existing, incoming, { now = new Date().toISOString() } = {}) {
  const byId = new Map(existing.map((doc) => [doc.id, doc]));

  // Ambigua = más de un documento comparte esa URL dentro del mismo lado (existente o entrante).
  // Un documento existente y uno entrante con la misma URL (1:1) sí es el caso normal de
  // "cambió de id" y debe seguir resolviéndose por URL.
  function countUrls(docs) {
    const counts = new Map();
    for (const doc of docs) if (doc.source_url) counts.set(doc.source_url, (counts.get(doc.source_url) || 0) + 1);
    return counts;
  }
  const ambiguousUrls = new Set();
  for (const [url, count] of countUrls(existing)) if (count > 1) ambiguousUrls.add(url);
  for (const [url, count] of countUrls(incoming)) if (count > 1) ambiguousUrls.add(url);

  const byUrl = new Map();
  for (const doc of existing) {
    if (doc.source_url && !ambiguousUrls.has(doc.source_url)) byUrl.set(doc.source_url, doc);
  }

  const touched = new Set();
  const changed = new Set();
  for (const doc of incoming) {
    const byUrlMatch = doc.source_url && !ambiguousUrls.has(doc.source_url) ? byUrl.get(doc.source_url) : null;
    const old = byId.get(doc.id) ?? byUrlMatch;
    if (old && old.id !== doc.id) byId.delete(old.id);

    let merged = {
      ...old,
      ...doc,
      categories: [...new Set([...(old?.categories ?? []), ...(doc.categories ?? [])])],
      original_file: mergeOriginalFile(old?.original_file, doc.original_file),
      first_seen_at: old?.first_seen_at ?? doc.first_seen_at ?? now,
      last_seen_at: now,
      changed_at: old && old.sha256 !== doc.sha256 ? now : old?.changed_at ?? doc.changed_at ?? null,
    };
    if (merged.original_file === undefined) delete merged.original_file;

    // Un documento que volvió idéntico se deja tal cual (incluido last_seen_at): si no, cada corrida
    // reescribe ~30 MB de índices sólo por la fecha y genera un commit y un despliegue sin novedades.
    if (old && old.id === merged.id && sameDocument(old, merged)) merged = old;
    else changed.add(merged.id);

    byId.set(merged.id, merged);
    touched.add(merged.id);
    if (merged.source_url && !ambiguousUrls.has(merged.source_url)) byUrl.set(merged.source_url, merged);
  }

  return { documents: [...byId.values()], touched, changed };
}

// La actualización periódica no sube originales al release: trae original_file sin release/asset.
// Si el archivo es el mismo (mismo SHA-256) se conserva la referencia al zip archivado; antes se
// perdía en cada corrida y la ficha dejaba de enlazar el original (visto el 26-10-2026, 960 docs).
export function mergeOriginalFile(old, incoming) {
  if (!incoming) return old;
  if (incoming.release || !old?.release || old.sha256 !== incoming.sha256) return incoming;
  return { ...incoming, release: old.release, asset: old.asset, path: old.path };
}

function stableStringify(value) {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().filter((key) => value[key] !== undefined).map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

function sameDocument(a, b) {
  const { last_seen_at: _a, ...restA } = a;
  const { last_seen_at: _b, ...restB } = b;
  return stableStringify(restA) === stableStringify(restB);
}

function countByYearType(docs) {
  const counts = new Map();
  for (const doc of docs) {
    const key = `${doc.year}|${doc.type}`;
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  return counts;
}

// Para una recarga con reemplazo (merge-range --replace): qué documentos SII guardados de los años
// del tramo se retiran porque el tramo nuevo los reemplaza. Se conserva un año/tipo sin documentos
// nuevos o con menos del 45% de los que había (índice caído o lector roto; los duplicados viejos
// .htm/.doc dejan lo normal cerca del 50%), y lo que otro tramo de la misma campaña ya recargó.
export function selectRangeReplacement(existing, incoming, { from, to, campaign, minRatio = 0.45 }) {
  const lo = Math.min(from, to);
  const hi = Math.max(from, to);
  const inRange = (doc) => doc.source === 'SII' && Number.isInteger(Number(doc.year)) && doc.year >= lo && doc.year <= hi;
  const incomingCounts = countByYearType(incoming);
  const existingCounts = countByYearType(existing.filter(inRange));
  const removed = [];
  const kept = new Set();
  const base = existing.filter((doc) => {
    if (!inRange(doc) || (campaign && doc.backfill_campaign === campaign)) return true;
    const key = `${doc.year}|${doc.type}`;
    const fresh = incomingCounts.get(key) || 0;
    if (!fresh || fresh < (existingCounts.get(key) || 0) * minRatio) {
      kept.add(key);
      return true;
    }
    removed.push(doc);
    return false;
  });
  return { base, removed, kept: [...kept] };
}

export function shardName(doc) {
  if (doc.source === 'BCN') return 'bcn.json';
  // Number(null) y Number('') son 0, y Number.isInteger(0) es true: sin este guard, un documento
  // sin año conocido caía silenciosamente en el shard "0.json" en vez de "sin-fecha.json".
  if (doc.year !== null && doc.year !== undefined && doc.year !== '' && Number.isInteger(Number(doc.year))) {
    return `${Number(doc.year)}.json`;
  }
  return 'sin-fecha.json';
}

export function libraryStats(documents) {
  const bySource = {};
  const byType = {};
  const byYear = {};
  for (const doc of documents) {
    const source = doc.source || 'Otro';
    const type = doc.type || 'otro';
    const year = doc.year ? String(doc.year) : 'sin-fecha';
    bySource[source] = (bySource[source] || 0) + 1;
    byType[type] = (byType[type] || 0) + 1;
    byYear[year] = (byYear[year] || 0) + 1;
  }
  const numericYears = Object.keys(byYear).map(Number).filter(Number.isFinite);
  return {
    total_documents: documents.length,
    by_source: bySource,
    by_type: byType,
    by_year: byYear,
    min_year: numericYears.length ? Math.min(...numericYears) : null,
    max_year: numericYears.length ? Math.max(...numericYears) : null,
  };
}

export async function loadDocuments(root = process.cwd()) {
  const dataDir = path.join(root, 'data');
  const indexDir = path.join(dataDir, 'index');
  const files = await jsonFiles(indexDir);
  const documents = [];

  for (const file of files) {
    const value = await readJson(file, []);
    if (Array.isArray(value)) documents.push(...value);
  }

  if (documents.length) return stableSort(documents);

  // Compatibilidad de migración: mientras no existan shards, leer el índice monolítico anterior.
  const legacy = await readJson(path.join(dataDir, 'index.json'), []);
  return Array.isArray(legacy) ? stableSort(legacy) : [];
}

export async function writeLibraryData(root, documents, meta = {}) {
  const dataDir = path.join(root, 'data');
  const indexDir = path.join(dataDir, 'index');
  const relationsDir = path.join(dataDir, 'relations');
  const sorted = stableSort(documents);
  const groups = new Map();

  for (const doc of sorted) {
    const key = shardName(doc);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(doc);
  }

  await fs.rm(indexDir, { recursive: true, force: true });
  await fs.rm(relationsDir, { recursive: true, force: true });
  await fs.mkdir(indexDir, { recursive: true });
  await fs.mkdir(relationsDir, { recursive: true });

  const shards = [];
  for (const [name, docs] of [...groups.entries()].sort(([a], [b]) => b.localeCompare(a))) {
    const indexPath = path.join(indexDir, name);
    const relationPath = path.join(relationsDir, name);
    const relations = Object.fromEntries(docs.map((doc) => [doc.id, doc.references ?? []]));
    await fs.writeFile(indexPath, `${JSON.stringify(docs)}\n`, 'utf8');
    await fs.writeFile(relationPath, `${JSON.stringify(relations)}\n`, 'utf8');
    shards.push({
      name,
      path: `data/index/${name}`,
      relations_path: `data/relations/${name}`,
      count: docs.length,
      source: name === 'bcn.json' ? 'BCN' : 'SII',
      year: /^\d{4}\.json$/.test(name) ? Number(name.slice(0, 4)) : null,
    });
  }

  const stats = libraryStats(sorted);
  const generatedAt = new Date().toISOString();
  const manifest = {
    generated_at: generatedAt,
    ...stats,
    shards,
  };
  await fs.writeFile(path.join(dataDir, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
  await fs.writeFile(path.join(dataDir, 'meta.json'), `${JSON.stringify({
    generated_at: generatedAt,
    ...stats,
    sources: Object.keys(stats.by_source),
    canonical_legal_sources: ['LIR', 'LIVS', 'CT', 'LTE', 'LIHD', 'RIVA', 'LRM', 'LEY-19885', 'DS18-2013', 'DS1093-2022'],
    ...meta,
  }, null, 2)}\n`, 'utf8');

  // El índice monolítico deja de ser la fuente canónica: evita llegar al límite de 100 MB de GitHub.
  await fs.rm(path.join(dataDir, 'index.json'), { force: true });
  await fs.rm(path.join(dataDir, 'relations.json'), { force: true });

  return { documents: sorted, manifest };
}
