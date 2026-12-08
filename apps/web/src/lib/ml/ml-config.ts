/*
 * The model's runtime switch (/api/ml-config), so the network layer can be turned off at once without a new build;
 * until the answer arrives — or if it never does — it stays on.
 */

/** The network model's kill switch (ML_REDE=off → the base only). On, unless the server says off. */
export function fetchMlConfig(): Promise<{ rede: boolean }> {
  return fetch("/api/ml-config", { cache: "no-store" })
    .then((response) => (response.ok ? response.json() : null))
    .then((body: { rede?: boolean } | null) => ({ rede: body?.rede !== false }))
    .catch(() => ({ rede: true }));
}
