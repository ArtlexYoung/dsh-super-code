export async function untilAborted(work, signal) {
  signal.throwIfAborted();
  let cancel;
  const cancelled = new Promise((_resolve, reject) => { cancel = () => reject(signal.reason); signal.addEventListener('abort', cancel, { once: true }); });
  try { return await Promise.race([work(), cancelled]); }
  finally { signal.removeEventListener('abort', cancel); }
}
