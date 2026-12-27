let cachedGate = null;

export function getCachedFfmpegGate() {
  return cachedGate ? { ...cachedGate } : null;
}

export function setCachedFfmpegGate(gate) {
  if (gate && gate.loading === false && gate.blocked === false) {
    cachedGate = { ...gate };
  } else {
    cachedGate = null;
  }
}

export function resetFfmpegGateCache() {
  cachedGate = null;
}
