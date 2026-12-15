import { supabase, supabaseAnonKey, supabaseUrl } from './supabase';

export const MAX_SCAN_BYTES = 150 * 1024 * 1024;
export const MAX_ANNOTATIONS_PER_SCAN = 500;

export const SCAN_CATEGORIES = [
  'note',
  'plumbing',
  'electrical',
  'structural',
  'hvac',
  'other',
] as const;

export type ScanCategory = (typeof SCAN_CATEGORIES)[number];

export type PropertyScan = {
  id: string;
  property_id: string;
  area_id: string | null;
  name: string;
  format: 'glb';
  storage_path: string;
  size_bytes: number;
  created_by: string;
  created_at: string;
  updated_at: string;
};

export type ScanAnnotation = {
  id: string;
  scan_id: string;
  position_x: number;
  position_y: number;
  position_z: number;
  normal_x: number | null;
  normal_y: number | null;
  normal_z: number | null;
  category: ScanCategory;
  title: string;
  body: string | null;
  note_id: string | null;
  created_by: string;
  created_at: string;
  updated_at: string;
};

export type Vector3 = { x: number; y: number; z: number };

export type AnnotationInput = {
  position: Vector3;
  normal?: Vector3 | null;
  category: ScanCategory;
  title: string;
  body?: string | null;
  noteId?: string | null;
};

export type CreateScanInput = {
  id: string;
  propertyId: string;
  areaId?: string | null;
  name: string;
  sizeBytes: number;
  createdBy: string;
  file: Blob;
};

export type UploadOptions = {
  signal?: AbortSignal;
  onProgress?: (fraction: number) => void;
};

export class ScanDataError extends Error {
  constructor(
    message: string,
    public readonly code:
      | 'validation'
      | 'limit'
      | 'cancelled'
      | 'network'
      | 'server' = 'server',
  ) {
    super(message);
    this.name = 'ScanDataError';
  }
}

const errorMessage = (error: unknown) => {
  if (error instanceof Error && error.message.trim()) return error.message;
  if (error && typeof error === 'object' && 'message' in error) {
    const message = (error as { message?: unknown }).message;
    if (typeof message === 'string' && message.trim()) return message;
  }
  return 'HomeDoc could not complete the scan request. Please try again.';
};

export const isScanLimitError = (error: unknown) => {
  const message = errorMessage(error).toLowerCase();
  return (
    (message.includes('free plan') && message.includes('scan')) ||
    message.includes('scan limit') ||
    message.includes('maximum number of scans')
  );
};

export const mapScanError = (error: unknown): ScanDataError => {
  if (error instanceof ScanDataError) return error;
  const message = errorMessage(error);
  if (isScanLimitError(error)) return new ScanDataError(message, 'limit');
  if (/abort|cancel/i.test(message)) {
    return new ScanDataError('Scan upload cancelled.', 'cancelled');
  }
  if (/network|fetch|offline/i.test(message)) {
    return new ScanDataError(
      'The scan could not be uploaded. Check your connection and try again.',
      'network',
    );
  }
  return new ScanDataError(message, 'server');
};

const requireText = (value: string, label: string, max: number) => {
  const clean = value.trim();
  if (!clean) throw new ScanDataError(`${label} is required.`, 'validation');
  if (clean.length > max) {
    throw new ScanDataError(
      `${label} must be ${max} characters or fewer.`,
      'validation',
    );
  }
  return clean;
};

const validateVector = (value: Vector3, label: string) => {
  if (![value.x, value.y, value.z].every(Number.isFinite)) {
    throw new ScanDataError(
      `${label} must contain finite coordinates.`,
      'validation',
    );
  }
};

export const validateAnnotationInput = (input: AnnotationInput) => {
  validateVector(input.position, 'Pin position');
  if (input.normal) validateVector(input.normal, 'Surface normal');
  if (!SCAN_CATEGORIES.includes(input.category)) {
    throw new ScanDataError(
      'Choose a valid annotation category.',
      'validation',
    );
  }
  const title = requireText(input.title, 'Title', 120);
  const body = input.body?.trim() || null;
  if (body && body.length > 2000) {
    throw new ScanDataError(
      'Body must be 2000 characters or fewer.',
      'validation',
    );
  }
  return { ...input, title, body };
};

export const validateAnnotationCount = (existingCount: number) => {
  if (existingCount >= MAX_ANNOTATIONS_PER_SCAN) {
    throw new ScanDataError(
      `A scan can have at most ${MAX_ANNOTATIONS_PER_SCAN} annotations.`,
      'validation',
    );
  }
};

export const validateGlb = (
  bytes: ArrayBuffer | Uint8Array,
  declaredSize?: number,
) => {
  const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const size = declaredSize ?? data.byteLength;
  if (size < 12)
    throw new ScanDataError('This GLB file is incomplete.', 'validation');
  if (size > MAX_SCAN_BYTES) {
    throw new ScanDataError(
      'GLB files must be 150 MiB or smaller.',
      'validation',
    );
  }
  if (
    data.length < 12 ||
    data[0] !== 0x67 ||
    data[1] !== 0x6c ||
    data[2] !== 0x54 ||
    data[3] !== 0x46
  ) {
    throw new ScanDataError('Choose a valid binary GLB file.', 'validation');
  }
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  if (view.getUint32(4, true) !== 2) {
    throw new ScanDataError(
      'HomeDoc supports GLB version 2 only.',
      'validation',
    );
  }
  const embeddedLength = view.getUint32(8, true);
  if (embeddedLength !== size) {
    throw new ScanDataError('The GLB file length is invalid.', 'validation');
  }
};

export const listScans = async (propertyId: string, areaId?: string | null) => {
  let query = supabase
    .from('property_scans')
    .select('*')
    .eq('property_id', propertyId);
  if (areaId) query = query.eq('area_id', areaId);
  const { data, error } = await query.order('created_at', { ascending: false });
  if (error) throw mapScanError(error);
  return (data ?? []) as PropertyScan[];
};

export const getScanSignedUrl = async (storagePath: string) => {
  const { data, error } = await supabase.storage
    .from('scans')
    .createSignedUrl(storagePath, 10 * 60);
  if (error || !data?.signedUrl) throw mapScanError(error);
  return data.signedUrl;
};

const uploadObject = async (
  storagePath: string,
  file: Blob,
  options: UploadOptions,
) => {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token)
    throw new ScanDataError('Sign in again to upload a scan.', 'server');

  await new Promise<void>((resolve, reject) => {
    const request = new XMLHttpRequest();
    const encodedPath = storagePath
      .split('/')
      .map(encodeURIComponent)
      .join('/');
    request.open(
      'POST',
      `${supabaseUrl}/storage/v1/object/scans/${encodedPath}`,
    );
    request.setRequestHeader('Authorization', `Bearer ${token}`);
    request.setRequestHeader('apikey', supabaseAnonKey);
    request.setRequestHeader('Content-Type', 'model/gltf-binary');
    request.setRequestHeader('x-upsert', 'false');
    request.upload.onprogress = (event) => {
      if (event.lengthComputable)
        options.onProgress?.(event.loaded / event.total);
    };
    request.onerror = () =>
      reject(new Error('Network error while uploading scan.'));
    request.onabort = () =>
      reject(new ScanDataError('Scan upload cancelled.', 'cancelled'));
    request.onload = () => {
      if (request.status >= 200 && request.status < 300) {
        options.onProgress?.(1);
        resolve();
        return;
      }
      let message = `Scan upload failed (${request.status}).`;
      try {
        const body = JSON.parse(request.responseText) as {
          message?: string;
          error?: string;
        };
        message = body.message || body.error || message;
      } catch {
        // Preserve the status-based fallback.
      }
      reject(new Error(message));
    };
    const abort = () => request.abort();
    options.signal?.addEventListener('abort', abort, { once: true });
    request.onloadend = () =>
      options.signal?.removeEventListener('abort', abort);
    request.send(file);
  });
};

export const createScan = async (
  input: CreateScanInput,
  options: UploadOptions = {},
) => {
  const name = requireText(input.name, 'Scan name', 120);
  if (input.sizeBytes < 1 || input.sizeBytes > MAX_SCAN_BYTES) {
    throw new ScanDataError(
      'GLB files must be 150 MiB or smaller.',
      'validation',
    );
  }
  const storagePath = `${input.propertyId}/${input.id}.glb`;
  const { data, error } = await supabase
    .from('property_scans')
    .insert({
      id: input.id,
      property_id: input.propertyId,
      area_id: input.areaId || null,
      name,
      format: 'glb',
      storage_path: storagePath,
      size_bytes: input.sizeBytes,
      created_by: input.createdBy,
    })
    .select('*')
    .single();
  if (error) throw mapScanError(error);

  try {
    await uploadObject(storagePath, input.file, options);
    return data as PropertyScan;
  } catch (uploadError) {
    await supabase.from('property_scans').delete().eq('id', input.id);
    throw mapScanError(uploadError);
  }
};

export const deleteScan = async (
  scan: Pick<PropertyScan, 'id' | 'storage_path'>,
) => {
  const { error: storageError } = await supabase.storage
    .from('scans')
    .remove([scan.storage_path]);
  if (storageError) throw mapScanError(storageError);
  const { error } = await supabase
    .from('property_scans')
    .delete()
    .eq('id', scan.id);
  if (error) throw mapScanError(error);
};

export const listAnnotations = async (scanId: string) => {
  const { data, error } = await supabase
    .from('scan_annotations')
    .select('*')
    .eq('scan_id', scanId)
    .order('created_at');
  if (error) throw mapScanError(error);
  return (data ?? []) as ScanAnnotation[];
};

const annotationRecord = (input: AnnotationInput) => {
  const clean = validateAnnotationInput(input);
  return {
    position_x: clean.position.x,
    position_y: clean.position.y,
    position_z: clean.position.z,
    normal_x: clean.normal?.x ?? null,
    normal_y: clean.normal?.y ?? null,
    normal_z: clean.normal?.z ?? null,
    category: clean.category,
    title: clean.title,
    body: clean.body,
    note_id: clean.noteId || null,
  };
};

export const createAnnotation = async (
  scanId: string,
  createdBy: string,
  input: AnnotationInput,
  existingCount?: number,
) => {
  if (existingCount !== undefined) validateAnnotationCount(existingCount);
  const { data, error } = await supabase
    .from('scan_annotations')
    .insert({
      scan_id: scanId,
      created_by: createdBy,
      ...annotationRecord(input),
    })
    .select('*')
    .single();
  if (error) throw mapScanError(error);
  return data as ScanAnnotation;
};

export const updateAnnotation = async (id: string, input: AnnotationInput) => {
  const { data, error } = await supabase
    .from('scan_annotations')
    .update(annotationRecord(input))
    .eq('id', id)
    .select('*')
    .single();
  if (error) throw mapScanError(error);
  return data as ScanAnnotation;
};

export const deleteAnnotation = async (id: string) => {
  const { error } = await supabase
    .from('scan_annotations')
    .delete()
    .eq('id', id);
  if (error) throw mapScanError(error);
};
