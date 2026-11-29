export const maxJSONBytes = 4096;

// Bound bytes while streaming; Content-Length may be absent or untrustworthy.
export async function smallJSON(request: Request, limit = maxJSONBytes): Promise<Record<string, any>> {
  if (Number(request.headers.get("content-length")) > limit) {
    await request.body?.cancel();
    throw Error("Request is too large.");
  }
  const reader = request.body?.getReader();
  if (!reader) throw Error("Invalid request.");
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) {
        await reader.cancel();
        throw Error("Request is too large.");
      }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  let input: unknown;
  try { input = JSON.parse(Buffer.concat(chunks).toString("utf8")); }
  catch { throw Error("Invalid request."); }
  if (!input || typeof input !== "object" || Array.isArray(input)) throw Error("Invalid request.");
  return input as Record<string, any>;
}
