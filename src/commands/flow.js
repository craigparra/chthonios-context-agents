import { emit } from '../flow/emit.js';
import { deliver } from '../flow/deliver.js';
import { judge } from '../flow/judge.js';
import { openTarget, parseToolArgs } from '../tools/runtime.js';

const USAGE = `usage: chth-ctx flow [--base URL] [--profile NAME] emit FLOW --namespace NS --binding NAME --out DIR
                     [--allow-open]
       chth-ctx flow [--base URL] [--profile NAME] deliver --namespace NS --binding NAME
       chth-ctx flow judge DIR [--node FLOW/NODE] [--local]
emit asks Chthonios to write a stored flow, and every flow it runs, as a package of software, and writes the files
into DIR. A file whose bytes are the same is left alone, a file the last emit wrote and this one doesn't is removed,
and a body file that is there is kept. Nothing else in DIR is touched. Chthonios keeps a FlowEmit: the digests of the
graph, of the binding and of the package, and no files. --binding NAME is a Binding stored in the flow's namespace,
which names the package and says what the flow is emitted as. An open flow is refused without --allow-open, and an
unsound one always.
deliver emits the flow the Binding names, commits the package on the branch flow/NS/NAME of the git repository that
the variable FLOW_DELIVER_REMOTE names, and pushes it. It never forces a push, and delivers only a sound flow. The
same package delivered again makes no commit. Chthonios keeps a FlowDelivery: the branch and the commit. Without
FLOW_DELIVER_REMOTE nothing is delivered. FLOW_DELIVER_SSH_KEY and FLOW_DELIVER_KNOWN_HOSTS name the files of an SSH
key and of the hosts it may meet, and FLOW_DELIVER_AUTHOR_NAME and FLOW_DELIVER_AUTHOR_EMAIL the commits' author.
judge runs an emitted package's own tests, its bodies' examples and its small breaks of them, in the image the package
names, or with --local on this machine, and prints what they found. --node judges one body alone. It asks no service and changes nothing in DIR. It
exits 0 when the bodies are accepted, 1 when they are refused and 2 when it can't tell.
`;

export async function run(argv) {
  if (argv[0] === '--help' || argv[0] === '-h') {
    process.stdout.write(USAGE);
    return 0;
  }
  const usage = () => {
    process.stderr.write(USAGE);
    return 2;
  };
  let parsed;
  try {
    parsed = parseToolArgs(argv, { allowPositionals: true, options: {
      namespace: { type: 'string' }, out: { type: 'string' }, binding: { type: 'string' },
      'allow-open': { type: 'boolean', default: false }, local: { type: 'boolean', default: false }, node: { type: 'string' },
    } });
  } catch (e) {
    process.stderr.write(`flow: ${e.message}\n`);
    return usage();
  }
  const { values, positionals: [sub, flow, ...rest] } = parsed;
  if (sub === 'judge') {
    const others = ['namespace', 'binding', 'out', 'base', 'profile'].some((k) => values[k] !== undefined) || values['allow-open'];
    if (!flow || rest.length || others) return usage();
    const found = await judge(flow, { local: values.local, only: values.node, say: (text) => process.stderr.write(`${text}\n`) });
    process.stdout.write(JSON.stringify(found, null, 1) + '\n');
    return { accepted: 0, refused: 1 }[found.verdict] ?? 2;
  }
  if (!values.namespace || !values.binding || rest.length || values.local || values.node !== undefined) return usage();
  if (sub === 'emit' ? !flow || !values.out : sub !== 'deliver' || flow !== undefined || values.out !== undefined || values['allow-open']) return usage();
  try {
    const { client } = openTarget({ base: values.base, profile: values.profile });
    // A check of the flow's proofs comes first, and may take minutes.
    client.timeoutMs = Math.max(client.timeoutMs ?? 0, 330000);
    const done = sub === 'deliver'
      ? await deliver(client, { namespace: values.namespace, binding: values.binding })
      : await emit(client, { namespace: values.namespace, flow, binding: values.binding, allowOpen: values['allow-open'], out: values.out });
    process.stdout.write(JSON.stringify(done, null, 1) + '\n');
    return 0;
  } catch (e) {
    // The service's own reason, when the reply carries one.
    let reason = e.message;
    try {
      reason = JSON.parse(e.body).error ?? reason;
    } catch { /* not JSON: the message stands */ }
    process.stderr.write(`flow: ${reason}\n`);
    return 1;
  }
}
