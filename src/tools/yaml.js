import fs from 'node:fs';
import YAML from 'yaml';

// The non-empty documents of a YAML file. Malformed YAML throws, naming the file and line, as PyYAML does.
export function readYamlDocs(file) {
  const docs = YAML.parseAllDocuments(fs.readFileSync(file, 'utf8'));
  for (const d of docs) {
    if (d.errors.length) {
      const e = d.errors[0];
      const line = e.linePos?.[0]?.line;
      throw new Error(`${file}${line ? `:${line}` : ''}: ${e.message.split('\n')[0]}`);
    }
  }
  return docs.map((d) => d.toJS()).filter((d) => d);
}
