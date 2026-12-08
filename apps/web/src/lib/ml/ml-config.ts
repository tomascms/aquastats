"use client";

import { useEffect, useState } from "react";
import { CHAMPION, type ModelId } from "./models";

/*
 * Which model the coach sees, decided at run time (/api/ml-config) so it can be reverted at once
 * without a new build; until the answer arrives — or if it never does — the build's default holds.
 */

export type MlRoles = {
  champion: ModelId;
  /** Recorded in shadow, never shown: v3.0 always (never the champion), plus atual when estado is shown (spec v3 §11). */
  challengers: ModelId[];
  shadow: boolean;
  /** Year-ahead seasonal anchors (v1.ts), shadow only. */
  yearAnchors: boolean;
};

export const challengersOf = (champion: ModelId): ModelId[] => (champion === "atual" ? ["v3"] : ["atual", "v3"]);
const BUILD: MlRoles = { champion: CHAMPION, challengers: challengersOf(CHAMPION), shadow: true, yearAnchors: false };
const REFRESH_MS = 5 * 60_000;

let cached: { at: number; roles: Promise<MlRoles> } | null = null;

export function fetchMlRoles(): Promise<MlRoles> {
  if (cached && Date.now() - cached.at < REFRESH_MS) return cached.roles;
  const roles = fetch("/api/ml-config", { cache: "no-store" })
    .then((response) => (response.ok ? response.json() : null))
    .then((body: { champion?: ModelId | null; shadow?: boolean; yearAnchors?: boolean } | null) => {
      const champion = body?.champion === "estado" || body?.champion === "atual" ? body.champion : CHAMPION;
      return { champion, challengers: challengersOf(champion), shadow: body?.shadow !== false, yearAnchors: body?.yearAnchors === true };
    })
    .catch(() => BUILD);
  cached = { at: Date.now(), roles };
  return roles;
}

/** The network model's kill switch (ML_REDE=off → the base only). On, unless the server says off. */
export function fetchMlConfig(): Promise<{ rede: boolean }> {
  return fetch("/api/ml-config", { cache: "no-store" })
    .then((response) => (response.ok ? response.json() : null))
    .then((body: { rede?: boolean } | null) => ({ rede: body?.rede !== false }))
    .catch(() => ({ rede: true }));
}

export function useMlRoles(): MlRoles {
  const [roles, setRoles] = useState<MlRoles>(BUILD);
  useEffect(() => {
    let alive = true;
    void fetchMlRoles().then((value) => alive && setRoles(value));
    return () => {
      alive = false;
    };
  }, []);
  return roles;
}
