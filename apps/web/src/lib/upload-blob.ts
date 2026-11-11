// Vercel refuses request bodies over 4.5 MB, so an upload bigger than this is parked in a private Vercel Blob and
// the API reads it back (apps/api BlobBodyMiddleware). Plain fetch on the Blob REST API, as @vercel/blob 2.9 sends
// it: the SDK imports undici at the top, which does not run on Workers.
export const DIRECT_BODY_LIMIT = 4 * 1024 * 1024;

const BLOB_API = "https://vercel.com/api/blob";

function headersFor(token: string): Record<string, string> {
  // Read-write tokens are vercel_blob_rw_<storeId>_<secret>.
  const storeId = (token.split("_")[3] || "").replace(/^store_/, "");
  return { authorization: `Bearer ${token}`, "x-api-version": "13", "x-vercel-blob-store-id": storeId };
}

export async function parkUpload(body: ArrayBuffer, token: string, fetcher: typeof fetch = fetch): Promise<string> {
  const pathname = `uploads/${crypto.randomUUID()}.json`;
  const response = await fetcher(`${BLOB_API}/?${new URLSearchParams({ pathname })}`, {
    method: "PUT",
    body,
    headers: {
      ...headersFor(token),
      "x-vercel-blob-access": "private",
      "x-content-type": "application/json",
      "x-add-random-suffix": "1",
      "x-content-length": String(body.byteLength),
    },
  });
  const stored = response.ok ? ((await response.json()) as { url?: unknown }) : null;
  if (!stored || typeof stored.url !== "string") throw new Error(`blob put failed: ${response.status}`);
  return stored.url;
}

export async function dropUpload(url: string, token: string, fetcher: typeof fetch = fetch): Promise<void> {
  await fetcher(`${BLOB_API}/delete`, {
    method: "POST",
    body: JSON.stringify({ urls: [url] }),
    headers: { ...headersFor(token), "content-type": "application/json" },
  });
}
