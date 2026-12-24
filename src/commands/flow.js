import { emit } from '../flow/emit.js';
import { openTarget, parseToolArgs } from '../tools/runtime.js';

const USAGE = `usage: chth-ctx flow [--base URL] [--profile NAME] emit FLOW --namespace NS --binding NAME --out DIR
                     [--allow-open]
emit asks Chthonios to write a stored flow, and every flow it runs, as a package of software, and writes the files
into DIR. A file whose bytes are the same is left alone, a file the last emit wrote and this one doesn't is removed,
and a body file that is there is kept. Nothing else in DIR is touched. Chthonios keeps a FlowEmit: the digests of the
graph, of the binding and of the package, and no files. --binding NAME is a Binding stored in the flow's namespace,
which names the package and says what the flow is emitted as. An open flow is refused without --allow-open, and an
unsound one always.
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
      'allow-open': { type: 'boolean', default: false },
    } });
  } catch (e) {
    process.stderr.write(`flow: ${e.message}\n`);
    return usage();
  }
  const { values, positionals: [sub, flow, ...rest] } = parsed;
  if (sub !== 'emit' || !flow || rest.length || !values.namespace || !values.out || !values.binding) return usage();
  try {
    const { client } = openTarget({ base: values.base, profile: values.profile });
    // A check of the flow's proofs comes first, and may take minutes.
    client.timeoutMs = Math.max(client.timeoutMs ?? 0, 330000);
    const done = await emit(client, { namespace: values.namespace, flow, binding: values.binding, allowOpen: values['allow-open'], out: values.out });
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
