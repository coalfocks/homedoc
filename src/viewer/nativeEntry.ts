import { createScanViewer } from './core';
import { ViewerCommand, ViewerEvent } from './messages';

declare global {
  interface Window {
    ReactNativeWebView?: { postMessage: (message: string) => void };
  }
}

const root = document.getElementById('viewer');
if (!root) throw new Error('Viewer root is missing.');

const emit = (event: ViewerEvent) =>
  window.ReactNativeWebView?.postMessage(JSON.stringify(event));
const viewer = createScanViewer(root, emit);
const receive = (event: Event) => {
  const data = (event as MessageEvent).data;
  if (typeof data !== 'string') return;
  try {
    viewer.handle(JSON.parse(data) as ViewerCommand);
  } catch {
    emit({
      type: 'error',
      message: 'HomeDoc received an invalid viewer command.',
    });
  }
};
window.addEventListener('message', receive);
document.addEventListener('message', receive);
