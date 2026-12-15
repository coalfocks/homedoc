jest.mock('../supabase', () => ({
  supabase: {},
  supabaseUrl: 'https://example.supabase.co',
  supabaseAnonKey: 'test-anon-key',
}));

import {
  MAX_SCAN_BYTES,
  ScanDataError,
  isScanLimitError,
  mapScanError,
  validateAnnotationInput,
  validateAnnotationCount,
  validateGlb,
} from '../scans';

const validGlb = () => {
  const json = new TextEncoder().encode('{"asset":{"version":"2.0"}}');
  const paddedJsonLength = Math.ceil(json.length / 4) * 4;
  const bytes = new Uint8Array(12 + 8 + paddedJsonLength);
  const view = new DataView(bytes.buffer);
  bytes.set([0x67, 0x6c, 0x54, 0x46], 0);
  view.setUint32(4, 2, true);
  view.setUint32(8, bytes.length, true);
  view.setUint32(12, paddedJsonLength, true);
  view.setUint32(16, 0x4e4f534a, true);
  bytes.set(json, 20);
  bytes.fill(0x20, 20 + json.length);
  return bytes;
};

describe('scan validation', () => {
  it('accepts a tiny programmatically generated GLB 2 fixture', () => {
    expect(() => validateGlb(validGlb())).not.toThrow();
  });

  it.each([
    ['wrong magic', (bytes: Uint8Array) => (bytes[0] = 0)],
    [
      'wrong version',
      (bytes: Uint8Array) => new DataView(bytes.buffer).setUint32(4, 1, true),
    ],
    [
      'wrong embedded length',
      (bytes: Uint8Array) => new DataView(bytes.buffer).setUint32(8, 12, true),
    ],
  ])('rejects %s', (_label, mutate) => {
    const bytes = validGlb();
    mutate(bytes);
    expect(() => validateGlb(bytes)).toThrow(ScanDataError);
  });

  it('rejects a file above 150 MiB using its declared size', () => {
    expect(() => validateGlb(validGlb(), MAX_SCAN_BYTES + 1)).toThrow(
      '150 MiB',
    );
  });

  it('normalizes annotation text and allows an all-null normal', () => {
    expect(
      validateAnnotationInput({
        position: { x: 1, y: 2, z: 3 },
        category: 'plumbing',
        title: '  Valve  ',
        body: '  Main shutoff  ',
      }),
    ).toMatchObject({ title: 'Valve', body: 'Main shutoff' });
  });

  it.each([
    [{ x: Number.NaN, y: 0, z: 0 }, 'finite coordinates'],
    [{ x: 0, y: Number.POSITIVE_INFINITY, z: 0 }, 'finite coordinates'],
  ])('rejects invalid coordinates', (position, message) => {
    expect(() =>
      validateAnnotationInput({
        position,
        category: 'note',
        title: 'Pin',
      }),
    ).toThrow(message);
  });

  it('enforces annotation title and body limits', () => {
    expect(() =>
      validateAnnotationInput({
        position: { x: 0, y: 0, z: 0 },
        category: 'note',
        title: 'x'.repeat(121),
      }),
    ).toThrow('120');
    expect(() =>
      validateAnnotationInput({
        position: { x: 0, y: 0, z: 0 },
        category: 'note',
        title: 'Pin',
        body: 'x'.repeat(2001),
      }),
    ).toThrow('2000');
  });

  it('rejects a 501st annotation before the server backstop', () => {
    expect(() => validateAnnotationCount(499)).not.toThrow();
    expect(() => validateAnnotationCount(500)).toThrow('at most 500');
  });
});

describe('scan errors', () => {
  it('preserves readable server limit messages for the upgrade route', () => {
    const error = { message: 'The free plan allows one scan per property' };
    expect(isScanLimitError(error)).toBe(true);
    expect(mapScanError(error)).toMatchObject({
      code: 'limit',
      message: error.message,
    });
  });

  it('maps cancellation and network errors to friendly messages', () => {
    expect(mapScanError(new Error('AbortError')).code).toBe('cancelled');
    expect(mapScanError(new Error('Failed to fetch')).message).toContain(
      'connection',
    );
  });
});
