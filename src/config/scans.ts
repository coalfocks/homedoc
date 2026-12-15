const configuredFlag = process.env.EXPO_PUBLIC_ENABLE_SCANS;

/** Production builds set this explicitly to false; local/dev/test defaults on. */
export const scansEnabled = configuredFlag !== 'false';
