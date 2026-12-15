import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { compareText } from '../kit/version.js';
import { bound, publish } from '../scorecard/history.js';
import { historyOf } from '../trial/history.js';
import { jsonBytes, readUnder, seal, unseal } from '../trial/storage.js';
import { scopeKey } from './policy.js';
import { commonFields, digest, policySchema, text } from './protocol.js';

const format = 'chthonios-selection-event/1';
const actions = z.enum(['define', 'register', 'trial', 'adopt', 'retain', 'revise', 'retire', 'rollback', 'withdraw']);
const bindingsSchema = z.array(z.strictObject({
  kind: z.enum(['event', 'study', 'audit', 'control', 'run', 'assessment']), id: text, digest,
})).refine(items => new Set(items.map(item => item.id)).size === items.length, 'duplicate evidence ID');

export function sortedBindings(items) {
  return bindingsSchema.parse(items).sort((a, b) => compareText(a.kind, b.kind) || compareText(a.id, b.id));
}

// Only the common request envelope is trusted here. Replay must parse the
// action-specific fields and recompute the entire private result.
function checkRequest(snapshot, scope, action, target, request) {
  const { prefix, id } = z.object(commonFields).parse(request);
  if (!isDeepStrictEqual(snapshot.prefix, prefix)) throw new Error('Expected exact selection prefix');
  const { header, participants, byId } = snapshot.history;
  if (header.corpus === id || participants.has(id) || header.sources.some(item => item.id === id) || byId.has(id)) {
    throw new Error('Selection event ID already in use');
  }
  if (action === 'define') {
    const policy = policySchema.parse(request);
    if (scopeKey(policy.scope) !== scope || target !== policy.scope.goal) throw new Error('Selection scope mismatch');
  } else if (action === 'register') {
    if (request.format !== 'chthonios-selection-comparison/1') throw new Error('Expected a selection comparison');
  } else if (request.format !== 'chthonios-selection-decision/1' || request.action !== action) {
    throw new Error('Selection request action mismatch');
  }
}

export async function makeEvent(snapshot, { scope, action, target, request, bindings, result }) {
  const key = typeof scope === 'string' ? digest.parse(scope) : scopeKey(scope);
  actions.parse(action);
  checkRequest(snapshot, key, action, target, request);
  const { prefix, bytes } = snapshot;
  const record = seal({
    format, scope: key, action, target: text.parse(target), prefix, request, bindings: sortedBindings(bindings), result,
  });
  // A Map or Buffer can otherwise silently change shape in the sealed JSON.
  if (!isDeepStrictEqual(record, JSON.parse(jsonBytes(record)))) throw new Error('Expected plain selection JSON');
  const { id, actor, at, reason, supports = [], refutes = [] } = request;
  const finding = {
    kind: 'finding', pos: prefix.pos + 1, id, actor, at, reason, target,
    method: ['selection', '1', action, key, record.digest].join('/'),
    interpretation: 'Recorded selection action ' + action + ' for this scope.',
    uncertainty: request.uncertainty ?? 'The mandate and evidence apply only to the declared circumstances.',
    proposal: request.proposal ?? 'Verify the private selection record and current authority before relying on it.',
    supports, refutes,
  };
  const separator = bytes.at(-1) === 10 ? [] : [Buffer.from('\n')];
  const next = await historyOf(Buffer.concat([bytes, ...separator, jsonBytes(finding)]));
  return { record, finding, next };
}

export async function openEvent(snapshot, dir) {
  const bytes = readUnder(dir, 'selection.json');
  let document;
  try {
    document = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch {
    throw new Error('Expected UTF-8 JSON in selection record');
  }
  const body = unseal(document, format);
  const event = await makeEvent(await bound(snapshot, body.prefix), body);
  if (!jsonBytes(event.record).equals(bytes)) throw new Error('Selection record differs from canonical reconstruction');
  const expected = event.next.bytes;
  if (!expected.equals(snapshot.bytes.subarray(0, expected.length)) ||
      !expected.equals(readUnder(dir, 'review.jsonl'))) throw new Error('Selection successor mismatch');
  return event;
}

export function publishEvent({ record, next }, { review, index, input, out, paths }) {
  publish(out, review, [index, input, ...paths], new Map([
    ['selection.json', jsonBytes(record)], ['review.jsonl', next.bytes],
  ]));
}
