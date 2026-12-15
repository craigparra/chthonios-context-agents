// A family supplies at most one improvement. Keep the pair counts as well:
// an adverse or incomplete repetition must never disappear into a majority.
export function familyGate(rows, { minimum, wins, closed, reasons = [] }) {
  const groups = new Map();
  const issues = new Set(reasons);
  const dependencies = new Set();
  const counts = {
    scheduled: rows.length, resolved: 0, families: 0, wins: 0, ties: 0, losses: 0,
    bothMissed: 0, mixed: 0, unresolved: 0, minimum, requiredWins: wins,
  };
  for (const row of rows) {
    const { family, result } = row;
    if (!groups.has(family)) {
      groups.set(family, { family, win: 0, tie: 0, loss: 0, 'both-missed': 0, unresolved: 0 });
    }
    const group = groups.get(family);
    group[result]++;
    if (result !== 'unresolved') counts.resolved++;
    if (result === 'loss' || result === 'both-missed' || result === 'unresolved') issues.add(result);
    for (const code of row.reasons) issues.add(code);
    for (const id of row.dependencies) dependencies.add(id);
  }
  const families = [...groups.values()];
  counts.families = families.length;
  for (const group of families) {
    if (group.win && (group.loss || group['both-missed'])) counts.mixed++;
    else if (group.loss) counts.losses++;
    else if (group['both-missed']) counts.bothMissed++;
    else if (group.unresolved) counts.unresolved++;
    else if (group.win) counts.wins++;
    else counts.ties++;
  }
  if (!closed) issues.add('collection-open');
  if (counts.families < minimum) issues.add('insufficient-families');
  if (counts.wins < wins) issues.add('insufficient-wins');
  const status = !closed ? 'pending' : issues.size ? 'blocked' : 'passed';
  return { status, reasons: [...issues], rows, counts, families, dependencies: [...dependencies] };
}
