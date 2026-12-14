import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { sha256 } from '../kit/version.js';
import { mergeIndex, refKey } from './bindings.js';
import { historyOf, propose, verifyPrefix } from './history.js';
import { indexSchema, requestSchema, settingsSchema } from './protocol.js';
import { checkDirectory, checkNames, jsonBytes, readJson, readUnder, readFile, seal, unseal, writeFresh } from './storage.js';

const format = 'chthonios-trial-preparation/1';
const baselineSchema = z.strictObject({
  trial: z.string().refine(value => value.trim().length > 0),
  digest: z.string().regex(/^[a-f0-9]{64}$/),
  gaps: z.array(z.object({ field: z.string(), reason: z.string() }).loose()),
  reselected: z.array(z.union([
    z.strictObject({ field: z.literal('instructions') }),
    z.strictObject({ field: z.literal('inputs'), ref: indexSchema.element.shape.ref }),
  ])),
});

function resolveRequest(request, baseline, snapshot) {
  if (!baseline) {
    if (request.intent !== 'initial') throw new Error('Repeat or variant requires a baseline');
    return { request, prior: [], baseline: null };
  }
  if (request.intent === 'initial') throw new Error('An initial request cannot have a baseline');
  const { execution, digest } = baseline;
  verifyPrefix(snapshot, execution.prefix);
  const { result, use, index, gaps } = execution;
  const previous = execution.receipt.request;
  const reselected = [];
  const offers = new Map(previous.inputs.map(input => [refKey(input.ref), input]));
  let { inputs, instructions } = request;
  if (!inputs) {
    if (use.inputs === null || use.claims.some(claim => !claim.offered || claim.check !== 'match')) {
      throw new Error('Explicit inputs required for unverified or unavailable baseline material');
    }
    // Several reports of the same verified file need just one workspace binding.
    const keys = new Set(use.inputs.map(refKey));
    inputs = [...keys].map(key => offers.get(key));
  } else {
    for (const { ref } of inputs) {
      if (offers.has(refKey(ref))) reselected.push({ field: 'inputs', ref });
    }
  }
  if (!instructions) {
    if (use.task.check !== 'match') throw new Error('Explicit instructions required for unverified baseline task');
    instructions = previous.instructions;
  } else if (isDeepStrictEqual(instructions, previous.instructions)) {
    reselected.push({ field: 'instructions' });
  }
  const settings = { ...result.settings, ...request.settings };
  return {
    request: requestSchema.parse({ ...request, inputs, instructions, settings }),
    prior: index,
    baseline: baselineSchema.parse({ trial: result.trial, digest, gaps, reselected }),
  };
}

function bindInputs(prior, request) {
  const origin = { kind: 'coordinator', trial: request.trial };
  return mergeIndex(prior, request.inputs.map(({ ref, sha256 }) => ({ ref, sha256, origin })));
}

async function proposal(snapshot, request, baseline, prior) {
  checkNames(request.inputs.map(input => input.path));
  const check = await propose(snapshot, request);
  const { task, requested } = check.commission;
  const bytes = jsonBytes({ task, requested, instructions: request.instructions });
  const gaps = Object.keys(settingsSchema.shape)
    .filter(field => request.settings[field] == null)
    .map(field => ({ field: 'settings.' + field, reason: 'unknown' }));
  const receipt = {
    format, request, baseline, prefix: snapshot.prefix, check, taskSha256: sha256(bytes),
    index: bindInputs(prior, request), gaps,
  };
  return { receipt, bytes };
}

function material(root, inputs, prefix) {
  const files = new Map();
  for (const { ref, path, sha256 } of inputs) {
    try {
      files.set('inputs/' + path, readUnder(root, prefix + path, sha256));
    } catch (error) {
      throw new Error('Input ' + JSON.stringify(ref) + ': ' + error.message, { cause: error });
    }
  }
  return files;
}

export async function prepare({ review, request: file, files, out, baseline }) {
  const snapshot = await historyOf(readFile(review));
  const declared = requestSchema.parse(readJson(file));
  return prepareRequest({ snapshot, declared, files, out, baseline, protectedPaths: [review, file] });
}

export async function prepareRequest({ snapshot, declared, files, out, baseline, protectedPaths }) {
  checkDirectory(files);
  const resolved = resolveRequest(declared, baseline, snapshot);
  const { receipt, bytes } = await proposal(snapshot, resolved.request, resolved.baseline, resolved.prior);
  const inputs = receipt.request.inputs;
  const retained = declared.inputs ? material(files, inputs, '') : material(baseline.dir, inputs, 'inputs/');
  retained.set('task.json', bytes);
  const staged = new Map(retained);
  for (const [name, content] of retained) staged.set('work/' + name, content);
  staged.set('receipt.json', jsonBytes(seal(receipt)));
  writeFresh(out, [...protectedPaths, files, baseline?.dir], staged);
  return receipt;
}

export async function verifyReceipt(receipt, dir, snapshot) {
  verifyPrefix(snapshot, receipt.prefix);
  const original = await historyOf(snapshot.bytes.subarray(0, receipt.prefix.length));
  const request = requestSchema.parse(receipt.request);
  if (!request.inputs || !request.instructions || !request.settings) throw new Error('Unresolved receipt request');
  const index = indexSchema.parse(receipt.index);
  let prior = [];
  if (request.intent !== 'initial') {
    const baseline = baselineSchema.parse(receipt.baseline);
    if (!original.trials.get(baseline.trial)?.result) throw new Error('Missing completed baseline trial');
    // A new trial can only append coordinator bindings to the inherited index.
    prior = index.filter(item => item.origin.trial !== request.trial);
    for (const { origin } of prior) {
      if (!original.trials.get(origin.trial)?.result) throw new Error('Missing binding origin ' + origin.trial);
    }
  } else if (receipt.baseline !== null) {
    throw new Error('Unexpected baseline for initial request');
  }
  const expected = await proposal(original, request, receipt.baseline, prior);
  if (!isDeepStrictEqual(receipt, expected.receipt)) throw new Error('Preparation receipt differs from verified proposal');
  const retained = material(dir, request.inputs, 'inputs/');
  retained.set('task.json', readUnder(dir, 'task.json', receipt.taskSha256));
  return retained;
}

export async function verifyPreparation(dir, snapshot) {
  const receipt = unseal(readJson(dir + '/receipt.json'), format);
  return { receipt, retained: await verifyReceipt(receipt, dir, snapshot) };
}
