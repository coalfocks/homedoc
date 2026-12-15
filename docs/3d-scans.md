# 3D scans

## Frontend

The scan UI is guarded by `EXPO_PUBLIC_ENABLE_SCANS`. It defaults to enabled
when the variable is absent so local development and tests can exercise it.
Production EAS profiles and Vercel explicitly set it to `false`; changing the
flag is the release switch. Contractor-only area access never renders a scan
entry point.

### Import flow

HomeDoc accepts GLB 2 files up to 150 MiB through `expo-document-picker` on
iOS, Android, and web. The client checks the `.glb` extension, `glTF` magic
bytes, embedded version/length, and size before inserting `property_scans` and
uploading to the private `scans` bucket. Upload progress and cancellation use
`XMLHttpRequest`; a failed/cancelled upload removes its placeholder row. The
new document picker and WebView native dependencies require a new iOS/Android
binary and cannot ship through an OTA-only update.

### Viewer bridge

One Three.js implementation powers both platforms. Web renders it directly in
the DOM. Native loads the generated `src/viewer/viewerBundle.generated.ts` in
`react-native-webview`; `npm run build:scan-viewer` rebuilds that local bundle.
There are no CDN scripts or runtime third-party asset requests. The viewer only
fetches the short-lived signed scan URL issued by HomeDoc.

App to viewer messages:

- `{ type: "loadModel", url }`
- `{ type: "setPins", pins: [{ id, position: { x, y, z }, category }] }`
- `{ type: "focusPin", id }`
- `{ type: "setMode", mode: "view" | "place" }`

Viewer to app messages:

- `{ type: "ready", modelLoaded? }`
- `{ type: "tapSurface", position, normal }`
- `{ type: "tapPin", id }`
- `{ type: "error", message }`

Three.js + a small WebView bridge was chosen over
`@react-three/fiber` + `expo-gl`: this repo has no React Three Fiber/render-loop
stack today, Three's official `GLTFLoader`, `OrbitControls`, and `Raycaster`
work identically on web and inside the WebView, and the generated native viewer
is isolated from React Native renderer churn. It adds one Three.js runtime
instead of Fiber, Expo GL, and their peer/native maintenance surface. The local
bundle is larger than handwritten WebGL, but gives web parity and offline,
privacy-safe execution with substantially less custom rendering code.

The viewer auto-frames models, supports touch/mouse orbit, pan, and zoom,
keeps pin spheres visually constant in screen space, and disposes model
geometry, materials, textures, and its WebGL context on replacement/unmount.

### Local test

1. Leave `EXPO_PUBLIC_ENABLE_SCANS` unset (or set it to `true`).
2. Run `npm run build:scan-viewer`, then `npm run web`.
3. Sign in, open a property, choose **3D Scans**, and import a GLB 2 export from
   Polycam, Scaniverse, Luma, or another scanner.
4. Open the scan, verify orbit/pan/zoom, choose **Place pin**, tap a surface,
   save the form, then select the pin to focus it.

For a deterministic tiny test asset, the Jest suite builds a valid GLB header
and JSON chunk programmatically in `src/lib/__tests__/scans.test.ts`.
