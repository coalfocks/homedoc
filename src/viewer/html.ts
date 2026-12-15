import { viewerBundle } from './viewerBundle.generated';

export const scanViewerHtml = `<!doctype html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no">
<style>html,body,#viewer{width:100%;height:100%;margin:0;overflow:hidden;background:#f4efe7}canvas{display:block}</style></head>
<body><div id="viewer" role="application" aria-label="Interactive 3D scan"></div><script>${viewerBundle}</script></body></html>`;
