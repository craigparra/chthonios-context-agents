# Vendored libraries

Inlined into every page `render` (`src/tools/render.js`) writes, so a page needs nothing from the network. All MIT-licensed; each file keeps its own header.

| File | Package | Version | Source |
|---|---|---|---|
| `cytoscape.min.js` | cytoscape | 3.35.0 | https://unpkg.com/cytoscape@3.35.0/dist/cytoscape.min.js |
| `layout-base.js` | layout-base | 2.0.1 | https://unpkg.com/layout-base@2.0.1/layout-base.js |
| `cose-base.js` | cose-base | 2.2.0 | https://unpkg.com/cose-base@2.2.0/cose-base.js |
| `cytoscape-fcose.js` | cytoscape-fcose | 2.2.0 | https://unpkg.com/cytoscape-fcose@2.2.0/cytoscape-fcose.js |

To upgrade, replace the files, keep the load order in `src/tools/render.js` (`VENDOR`), and update this table. Cytoscape 3.35 dropped `width: "label"`; literal nodes size from `data(w)`.
