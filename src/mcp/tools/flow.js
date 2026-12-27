import { z } from 'zod';
import { deliver } from '../../flow/deliver.js';
import { bodyBrief, bodyRequests, chooseBody } from '../../flow/candidates.js';
import { Client } from '../client.js';
import { segment, tool } from './util.js';

// Delivery of a flow as software. The remote, the key and the author come from this process's environment, never
// from a caller: a tool's arguments can't say where a package goes. The three tools for a body are the steps of one
// task: what to ask for, what each writer is told, and which answer is taken. None calls a model.

// One sentence a person can read: the flow, the branch and the start of the commit.
export function sentence({ flow, binding, branch, commit, committed }) {
  const at = `at commit ${commit.slice(0, 12)}`;
  return committed
    ? `Delivered the flow ${flow} with the binding ${binding} to the branch ${branch}, ${at}.`
    : `The flow ${flow} with the binding ${binding} is already delivered on the branch ${branch}, ${at}.`;
}

// A client of its own: an emit checks proofs, and may take longer than any other call is given.
const patient = ({ client }) => new Client(client.profile, { timeoutMs: Math.max(client.timeoutMs ?? 0, 330000), applyBatch: client.applyBatch });

// Runs a step, and says at which step a delivery failed.
async function stepped(work) {
  try {
    return await work();
  } catch (e) {
    if (e?.step) e.report = { step: e.step };
    throw e;
  }
}

export function register(server, ctxFor) {
  tool(server, 'deliver_flow',
    'Deliver a stored Binding as software: Chthonios emits the flow the binding names, and this commits the package on the binding\'s own branch, flow/<namespace>/<binding>, of the git repository this process\'s environment names in FLOW_DELIVER_REMOTE, and pushes it. Only a sound flow is delivered, no push is forced, and the same package delivered again makes no commit. Writes a FlowDelivery named as the binding. Without FLOW_DELIVER_REMOTE it delivers nothing and fails at "environment". May take minutes: the flow\'s proofs are checked first. Returns {flow, binding, namespace, branch, commit, committed, written, unchanged, removed, kept, record, graph, output, generator, text}; a failure names its step: environment, emit, fetch, write, commit, push or record.',
    { namespace: segment.describe('The namespace that holds the binding and its flow'), binding: segment.describe('The Binding\'s name, such as "echo-python"') },
    ({ profile, namespace, binding }) => stepped(async () => {
      const done = await deliver(patient(ctxFor(profile)), { namespace, binding });
      return { ...done, text: sentence(done) };
    }));

  const at = {
    namespace: segment.describe('The namespace that holds the binding and its flow'), binding: segment.describe('The Binding\'s name'),
    part: z.string().max(253).optional().describe('Needed. The node whose body to write, as <node> or <flow>/<node>. After it, options: ?count=1 to 5, how many candidates (3 when it isn\'t said), and ?replace, to write again a body that is there, with & between'),
  };
  const text = z.string().max(8000).optional().describe('What the body must do, or anything more a writer should know, besides what the node\'s Examples say in words');

  tool(server, 'body_requests',
    'List the requests that have a node\'s body written: one write-body request for each candidate. Refuses, before any model is called, a node with no body, one the binding names no Examples for, examples that are all shown, a body nothing describes in words, and a body the binding\'s branch already holds unless the part says replace. Read-only for the repository. Returns {requests, node, count}.',
    { ...at, text }, ({ profile, ...given }) => stepped(() => bodyRequests(patient(ctxFor(profile)), given)));

  tool(server, 'body_brief',
    'Write out what the writer of one candidate for a node\'s body is told: what it must do in words, the stub with its directions, what a body may not do, the types, what must hold of its answers, and the examples that are shown. No hidden example is in it. Returns {text, revision, output, node, path}.',
    { ...at, text }, ({ profile, ...given }) => stepped(() => bodyBrief(patient(ctxFor(profile)), given)));

  tool(server, 'choose_body',
    'Take the best of the candidates for a node\'s body: commit each on its own branch, flow-candidates/<namespace>/<binding>/<flow>.<node>/<n>, judge each with the package\'s own tests, examples and breaks, on this machine, and move the binding\'s branch to the accepted one with the fewest breaks unnoticed. It runs the bodies. With none accepted nothing moves. A body someone wrote after the request stays. May take most of an hour. Returns {candidates: [{n, branch, commit, verdict, passed, of, survived, reason}], chosen, node, branch, commit, text}, and never a body.',
    { ...at, request: segment.describe('The request that split into the candidates\' requests'), requests: segment.describe('The namespace that holds requests and results') },
    ({ profile, ...given }) => stepped(() => chooseBody(patient(ctxFor(profile)), given)));
}
