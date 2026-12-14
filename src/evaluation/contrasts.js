function group(rows, key) {
  const groups = new Map();
  for (const row of rows) {
    const id = JSON.stringify(key(row));
    if (!groups.has(id)) groups.set(id, []);
    groups.get(id).push(row);
  }
  return [...groups.values()];
}

const unique = items => [...new Set(items)];
const families = rows => unique(rows.map(row => row.family)).length;
const accuracy = {
  correctAcceptance: 0, falseAcceptance: 0, correctRejection: 0, falseRejection: 0, unresolved: 0,
};

function decisionFor(row, freshness) {
  const {
    set, partition, scenario, defect, family, trial, variant, runDigest, evaluator, reference,
    decision, valid, eligible, correct, reasons,
  } = row;
  let result = 'unresolved';
  if (eligible && decision) result = correct ? 'correctAcceptance' : 'falseAcceptance';
  if (eligible && !decision) result = correct ? 'correctRejection' : 'falseRejection';
  const evidence = row.response ? [row.response] : unique(row.criteria.flatMap(item => item.responses.map(slot => slot.id)));
  const fresh = partition === 'held-out' && freshness?.status === 'fresh';
  const independentReasons = [...row.independentReasons];
  if (partition !== 'held-out') independentReasons.push('Development set');
  else if (freshness?.status !== 'fresh') {
    independentReasons.push('Freshness is ' + (freshness?.status ?? 'unknown'), ...(freshness?.reasons ?? []));
  }
  return {
    set, partition, scenario, defect, family, trial, variant, runDigest, evaluator, reference, evidence,
    decision, valid, eligible, correct, reasons, result, independentEvidence: row.independentEvidence && fresh,
    independent: row.independent && fresh, independentReasons,
  };
}

// Each view retains the full schedule, even if none of the families can be
// used to confirm a result independently.
function summarize(rows, categories, successes) {
  function count(independent) {
    const counts = { ...categories };
    const resolved = [];
    const gaps = new Map();
    for (const row of rows) {
      const result = independent && !row.independent ? 'unresolved' : row.result;
      counts[result]++;
      if (!['unresolved', 'leftOnly', 'rightOnly'].includes(result)) resolved.push(row);
      for (const reason of unique(independent ? row.independentReasons : row.reasons)) {
        gaps.set(reason, (gaps.get(reason) ?? 0) + 1);
      }
    }
    const reasons = [...gaps].map(([reason, count]) => ({ reason, count }));
    const numerator = successes.reduce((total, key) => total + counts[key], 0);
    const denominator = resolved.length;
    return {
      counts, scheduled: rows.length, families: families(rows), resolvedFamilies: families(resolved), reasons,
      numerator, denominator, rate: denominator ? numerator / denominator : null,
    };
  }
  return { ...count(false), scope: 'exploratory', independent: count(true) };
}

function shared(left, right) {
  return {
    family: left.family, reasons: unique([...left.reasons, ...right.reasons]),
    independent: left.independent && right.independent,
    independentReasons: unique([...left.independentReasons, ...right.independentReasons]),
  };
}

function contrast(original, other) {
  const { trial, variant, evaluator } = other;
  const eligible = original.eligible && other.eligible;
  const bothCorrect = eligible ? original.correct && other.correct : null;
  const row = { ...shared(original, other), original: original.trial, trial, variant, bothCorrect };
  if (original.reference.value !== other.reference.value) return { ...row, kind: 'discrimination' };
  if (evaluator.card) return { ...row, kind: 'equivalence' };
  return { ...row, kind: 'consistency', consistent: eligible ? original.decision === other.decision : null };
}

function setFor([original, damaged, equivalent]) {
  const { set, partition, scenario, defect, family, evaluator } = original;
  const contrasts = [contrast(original, damaged), contrast(original, equivalent)];
  const row = { set, partition, scenario, defect, family, evaluator, contrasts };
  if (evaluator.card) {
    row.originalPassed = original.eligible ? original.decision : null;
    row.damageDetected = damaged.eligible ? !damaged.decision : null;
    row.equivalentAccepted = equivalent.eligible ? equivalent.decision : null;
    row.discrimination = contrasts[0].bothCorrect;
    row.equivalence = contrasts[1].bothCorrect;
  }
  return row;
}

function metrics(rows, sets) {
  const decisions = summarize(rows, accuracy, ['correctAcceptance', 'correctRejection']);
  const contrasts = {};
  for (const items of group(sets.flatMap(set => set.contrasts), row => row.kind)) {
    const { kind } = items[0];
    function measure(key) {
      const scored = items.map(item => ({
        ...item, result: item[key] === null ? 'unresolved' : item[key] ? 'yes' : 'no',
      }));
      return summarize(scored, { yes: 0, no: 0, unresolved: 0 }, ['yes']);
    }
    if (kind === 'consistency') {
      contrasts.consistency = measure('consistent');
      contrasts.jointCorrectness = measure('bothCorrect');
    } else contrasts[kind] = measure('bothCorrect');
  }
  return { decisions, contrasts };
}

function agreementFor(left, right) {
  if (!left.valid || !right.valid) return 'unresolved';
  if (left.decision !== right.decision) return 'disagree';
  if (!left.eligible || !right.eligible) return 'unavailable';
  return left.correct ? 'bothRight' : 'bothWrong';
}

function changeFor(left, right) {
  if (!left.eligible) return right.eligible ? 'rightOnly' : 'unresolved';
  if (!right.eligible) return 'leftOnly';
  if (left.correct === right.correct) return left.correct ? 'bothRight' : 'bothWrong';
  return right.correct ? 'improved' : 'regressed';
}

function breakdown(rows, measure) {
  return group(rows, row => [row.scenario, row.defect, row.family]).map(items => {
    const { scenario, defect, family } = items[0];
    return { scenario, defect, family, ...measure(items) };
  });
}

function paired(decisions) {
  const pairs = [];
  for (const answers of group(decisions, row => [row.trial, row.evaluator.rubric])) {
    for (const [i, left] of answers.entries()) {
      const { set, trial, partition, scenario, defect, variant, reference } = left;
      for (const right of answers.slice(i + 1)) {
        const result = left.evaluator.card ? changeFor(left, right) : agreementFor(left, right);
        const evidence = shared(left, right);
        // Agreement needs both votes. A usable label is only needed to say
        // whether they agreed on a mistake or on the right answer.
        if (!left.evaluator.card) evidence.independent = left.independentEvidence && right.independentEvidence;
        pairs.push({
          ...evidence, set, trial, partition, scenario, defect, variant, reference: reference.id,
          left: left.evaluator, right: right.evaluator, decisions: [left.decision, right.decision], result,
        });
      }
    }
  }
  const agreement = [], changes = [];
  for (const rows of group(pairs, row => [row.partition, row.left, row.right])) {
    const { left, right, partition } = rows[0];
    function pair(categories, successes) {
      const measure = items => summarize(items, categories, successes);
      return { left, right, partition, rows, ...measure(rows), breakdown: breakdown(rows, measure) };
    }
    if (left.card) {
      const categories = { bothRight: 0, bothWrong: 0, improved: 0, regressed: 0, leftOnly: 0, rightOnly: 0, unresolved: 0 };
      changes.push(pair(categories, ['improved']));
    } else {
      const categories = { bothRight: 0, bothWrong: 0, unavailable: 0, disagree: 0, unresolved: 0 };
      agreement.push(pair(categories, ['bothRight', 'bothWrong', 'unavailable']));
    }
  }
  return { agreement, changes };
}

export function contrasts({ cards, votes }, freshness) {
  const decisions = [...cards, ...votes].map(row => decisionFor(row, freshness.get(row.set)));
  const sets = [], groups = [];
  for (const rows of group(decisions, row => [row.evaluator, row.partition])) {
    const { evaluator, partition } = rows[0];
    const sample = group(rows, row => row.set).map(setFor);
    sets.push(...sample);
    const bySet = new Map(sample.map(set => [set.set, set]));
    const details = breakdown(rows, items => metrics(items, unique(items.map(row => bySet.get(row.set)))));
    groups.push({ evaluator, partition, ...metrics(rows, sample), breakdown: details });
  }
  return { decisions, sets, ...paired(decisions), groups };
}
