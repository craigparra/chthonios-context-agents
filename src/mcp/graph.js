import { isRef, refToKey } from './refs.js';

export const PARENT = 'iac.chthonios.org/parent-resource';
export const CORE = 'iac.chthonios.org/v1';

export function attachStatements(docs) {
  return docs.map(doc => {
    const graph = doc.spec?.context;
    if (doc.apiVersion !== 'context.chthonios.org/v1' || doc.kind !== 'Statement' || !isRef(graph)) return doc;
    return { ...doc, metadata: { ...doc.metadata, annotations: { ...doc.metadata.annotations, [PARENT]: refToKey(graph) } } };
  });
}
