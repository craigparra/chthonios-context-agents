export function sequence({ history }, slots) {
  const byTrial = new Map();
  const byNumber = new Map();
  const commissions = new Set();
  for (const { number, request } of slots) {
    byTrial.set(request.trial, { number, request });
    byNumber.set(number, { start: null, finish: null, premature: false, displaced: false, blocked: false, reasons: [] });
    commissions.add(request.commission);
  }

  const open = new Set();
  const extra = [];
  let firstUnfinished = 1;
  let checkedDisplacement = 0;
  for (const entry of history.entries) {
    if (entry.kind === 'finish') {
      open.delete(entry.trial);
      const assigned = byTrial.get(entry.trial);
      if (assigned) {
        byNumber.get(assigned.number).finish = entry;
        while (byNumber.get(firstUnfinished)?.finish) firstUnfinished += 1;
      }
    }

    const assigned = byTrial.get(entry.id);
    if (!assigned) {
      if (entry.kind === 'start' && commissions.has(entry.commission)) {
        extra.push(entry.id);
        open.add(entry.id);
      }
      continue;
    }

    const { number, request } = assigned;
    const state = byNumber.get(number);
    if (entry.kind !== 'start') {
      state.blocked = true;
      state.reasons.push('Reserved trial ID used by a ' + entry.kind + ' entry');
      continue;
    }

    state.start = entry;
    if (open.size) {
      state.blocked = true;
      state.reasons.push('Start overlaps outstanding study work');
    }
    if (entry.commission !== request.commission) {
      state.blocked = true;
      state.reasons.push('Start uses a different commission from the assigned slot');
    }
    if (entry.actor !== request.actor) {
      state.blocked = true;
      state.reasons.push('Start uses a different performer from the assigned slot');
    }
    open.add(entry.id);

    if (number > firstUnfinished) {
      state.premature = true;
      state.reasons.push('Start precedes the finish of slot ' + firstUnfinished);
      // A finish is permanent. Each lower slot needs checking at most once.
      for (let earlier = Math.max(firstUnfinished, checkedDisplacement + 1); earlier < number; earlier += 1) {
        const displaced = byNumber.get(earlier);
        if (!displaced.finish) {
          displaced.displaced = true;
          displaced.reasons.push('Slot ' + number + ' started before this slot finished');
        }
      }
      checkedDisplacement = Math.max(checkedDisplacement, number - 1);
    }
  }

  const next = slots.find(slot => !byNumber.get(slot.number).start)?.number ?? null;
  return { next, open: [...open], extra, byNumber };
}
