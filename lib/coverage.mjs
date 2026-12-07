// Un tramo histórico no recalcula necesariamente las modificatorias BCN.
export function carryCoverage(previous = {}, exportStats = null) {
  const fields = {};
  const fresh = exportStats?.bcn_coverage;
  if (fresh?.modifiers_checked === true) {
    fields.bcn_coverage = fresh;
    fields.bcn_coverage_checked_at = exportStats.generated_at ?? null;
    fields.bcn_coverage_scope = 'base_and_modifiers';
  } else if (previous.bcn_coverage) {
    fields.bcn_coverage = previous.bcn_coverage;
    fields.bcn_coverage_checked_at = previous.bcn_coverage_checked_at ?? previous.last_scrape_at ?? null;
    fields.bcn_coverage_scope = previous.bcn_coverage_scope ?? 'previous_scan';
  }
  const history = exportStats?.bcn_coverage?.history_checked === true ? exportStats.bcn_coverage : previous.bcn_history_coverage;
  if (history) {
    fields.bcn_history_coverage = history;
    fields.bcn_history_checked_at = exportStats?.bcn_coverage?.history_checked === true ? exportStats.generated_at : previous.bcn_history_checked_at ?? null;
  }
  return fields;
}
