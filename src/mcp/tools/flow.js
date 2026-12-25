import { deliver } from '../../flow/deliver.js';
import { Client } from '../client.js';
import { segment, tool } from './util.js';

// Delivery of a flow as software. The remote, the key and the author come from this process's environment, never
// from a caller: a tool's arguments can't say where a package goes.

// One sentence a person can read: the flow, the branch and the start of the commit.
export function sentence({ flow, binding, branch, commit, committed }) {
  const at = `at commit ${commit.slice(0, 12)}`;
  return committed
    ? `Delivered the flow ${flow} with the binding ${binding} to the branch ${branch}, ${at}.`
    : `The flow ${flow} with the binding ${binding} is already delivered on the branch ${branch}, ${at}.`;
}

export function register(server, ctxFor) {
  tool(server, 'deliver_flow',
    'Deliver a stored Binding as software: Chthonios emits the flow the binding names, and this commits the package on the binding\'s own branch, flow/<namespace>/<binding>, of the git repository this process\'s environment names in FLOW_DELIVER_REMOTE, and pushes it. Only a sound flow is delivered, no push is forced, and the same package delivered again makes no commit. Writes a FlowDelivery named as the binding. Without FLOW_DELIVER_REMOTE it delivers nothing and fails at "environment". May take minutes: the flow\'s proofs are checked first. Returns {flow, binding, namespace, branch, commit, committed, written, unchanged, removed, kept, record, graph, output, generator, text}; a failure names its step: environment, emit, fetch, write, commit, push or record.',
    { namespace: segment.describe('The namespace that holds the binding and its flow'), binding: segment.describe('The Binding\'s name, such as "echo-python"') },
    async ({ profile, namespace, binding }) => {
      const { client } = ctxFor(profile);
      // A client of its own: the emit checks proofs, and may take longer than any other call is given.
      const patient = new Client(client.profile, { timeoutMs: Math.max(client.timeoutMs ?? 0, 330000), applyBatch: client.applyBatch });
      try {
        const done = await deliver(patient, { namespace, binding });
        return { ...done, text: sentence(done) };
      } catch (e) {
        if (e?.step) e.report = { step: e.step };
        throw e;
      }
    });
}
