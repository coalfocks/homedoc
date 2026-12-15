import { ScanCategory, Vector3 } from '../lib/scans';

export type ViewerPin = {
  id: string;
  position: Vector3;
  category: ScanCategory;
};

export type ViewerCommand =
  | { type: 'loadModel'; url: string }
  | { type: 'setPins'; pins: ViewerPin[] }
  | { type: 'focusPin'; id: string }
  | { type: 'setMode'; mode: 'view' | 'place' };

export type ViewerEvent =
  | { type: 'ready'; modelLoaded?: boolean }
  | { type: 'tapSurface'; position: Vector3; normal: Vector3 }
  | { type: 'tapPin'; id: string }
  | { type: 'error'; message: string };
