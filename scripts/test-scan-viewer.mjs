import { chromium } from '@playwright/test';
import { build } from 'esbuild';

const makeTriangleGlb = () => {
  const json = Buffer.from(
    JSON.stringify({
      asset: { version: '2.0' },
      scene: 0,
      scenes: [{ nodes: [0] }],
      nodes: [{ mesh: 0 }],
      meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
      buffers: [{ byteLength: 36 }],
      bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: 36 }],
      accessors: [
        {
          bufferView: 0,
          componentType: 5126,
          count: 3,
          type: 'VEC3',
          min: [0, 0, 0],
          max: [1, 1, 0],
        },
      ],
    }),
  );
  const jsonLength = Math.ceil(json.length / 4) * 4;
  const binary = Buffer.alloc(36);
  new Float32Array(binary.buffer, binary.byteOffset, 9).set([
    0, 0, 0, 1, 0, 0, 0, 1, 0,
  ]);
  const total = 12 + 8 + jsonLength + 8 + binary.length;
  const glb = Buffer.alloc(total);
  glb.writeUInt32LE(0x46546c67, 0);
  glb.writeUInt32LE(2, 4);
  glb.writeUInt32LE(total, 8);
  glb.writeUInt32LE(jsonLength, 12);
  glb.writeUInt32LE(0x4e4f534a, 16);
  json.copy(glb, 20);
  glb.fill(0x20, 20 + json.length, 20 + jsonLength);
  const binaryHeader = 20 + jsonLength;
  glb.writeUInt32LE(binary.length, binaryHeader);
  glb.writeUInt32LE(0x004e4942, binaryHeader + 4);
  binary.copy(glb, binaryHeader + 8);
  return glb;
};

const bundle = await build({
  entryPoints: ['src/viewer/nativeEntry.ts'],
  bundle: true,
  minify: true,
  format: 'iife',
  target: ['chrome100'],
  write: false,
});
const source = bundle.outputFiles[0].text;
const browser = await chromium.launch({
  headless: true,
  executablePath: process.env.CHROMIUM_PATH || '/usr/bin/google-chrome-stable',
});
try {
  const page = await browser.newPage({ viewport: { width: 640, height: 480 } });
  await page.setContent(`<!doctype html><style>html,body,#viewer{width:100%;height:100%;margin:0}</style>
    <div id="viewer"></div><script>window.viewerEvents=[];window.ReactNativeWebView={postMessage:(value)=>window.viewerEvents.push(JSON.parse(value))}</script>
    <script>${source}</script>`);
  await page.waitForFunction(() =>
    window.viewerEvents.some((event) => event.type === 'ready'),
  );
  const url = `data:model/gltf-binary;base64,${makeTriangleGlb().toString('base64')}`;
  await page.evaluate((modelUrl) => {
    window.postMessage(
      JSON.stringify({ type: 'loadModel', url: modelUrl }),
      '*',
    );
  }, url);
  await page.waitForFunction(
    () => document.getElementById('viewer')?.dataset.modelLoaded === 'true',
  );
  await page.evaluate(() => {
    window.postMessage(
      JSON.stringify({
        type: 'setPins',
        pins: [
          {
            id: 'smoke-pin',
            category: 'note',
            position: { x: 0.25, y: 0.25, z: 0 },
          },
        ],
      }),
      '*',
    );
    window.postMessage(
      JSON.stringify({ type: 'focusPin', id: 'smoke-pin' }),
      '*',
    );
  });
  await page.waitForFunction(() => {
    const viewer = document.getElementById('viewer');
    return (
      viewer?.dataset.pinCount === '1' &&
      viewer.dataset.focusedPin === 'smoke-pin'
    );
  });
  const errors = await page.evaluate(() =>
    window.viewerEvents.filter((event) => event.type === 'error'),
  );
  if (errors.length)
    throw new Error(`Viewer errors: ${JSON.stringify(errors)}`);
  console.log(
    'Scan viewer smoke passed: GLB loaded, pin placed, and pin focused.',
  );
} finally {
  await browser.close();
}
