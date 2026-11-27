"use client";

import { useEffect, useRef, useState } from "react";
import type { ChannelPackage, ClientProfile, CreatorPlanState, NicheChoice } from "@/lib/contracts/creator-plan";
import { localToday } from "@/lib/creator";
import { buildPackage, emptyPlan, parsePlanState } from "@/lib/creator-plan";
import { DEMO_SNAPSHOTS } from "@/lib/creator-plan-demo";

// Browser-only storage, like the manual studio: no server, no tenant, no network. Invalid data is backed up, not used.
// v2: the profile and the videos changed shape; a plan saved by the first prototype is left untouched under its own key.
const STORAGE_KEY = "kynova.creator.plan.v2";
const BACKUP_KEY = `${STORAGE_KEY}.backup`;
const FIRST_SNAPSHOT = DEMO_SNAPSHOTS[0].id;

function readPlan(): CreatorPlanState {
  let raw: string | null = null;
  try {
    raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return emptyPlan(FIRST_SNAPSHOT);
    const parsed = parsePlanState(JSON.parse(raw));
    if (parsed) return parsed;
  } catch {
    // Unreadable: handled below like any value that is not a valid plan.
  }
  if (raw) {
    try {
      window.localStorage.setItem(BACKUP_KEY, raw);
    } catch {
      // No room for a backup.
    }
  }
  return emptyPlan(FIRST_SNAPSHOT);
}

export function useCreatorPlan() {
  const [state, setState] = useState<CreatorPlanState>(() => emptyPlan(FIRST_SNAPSHOT));
  const [ready, setReady] = useState(false);
  const saved = useRef(false);

  useEffect(() => {
    setState(readPlan());
    setReady(true);
  }, []);

  useEffect(() => {
    if (!ready) return;
    if (!saved.current) {
      saved.current = true;
      return;
    }
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      // Storage unavailable: the work lives only for this visit.
    }
  }, [state, ready]);

  const actions = {
    setProfile: (patch: Partial<ClientProfile>) => setState((current) => ({ ...current, profile: { ...current.profile, ...patch } })),
    finishProfile: () => setState((current) => ({ ...current, profileDone: true })),
    setSnapshot: (snapshotId: string) => setState((current) => ({ ...current, snapshotId })),
    /** Choosing a niche prepares the whole package at once; it replaces any previous one. */
    choose: (choice: NicheChoice) => {
      const today = localToday();
      setState((current) => ({ ...current, choice, package: buildPackage(choice, current.profile, today) }));
    },
    changePackage: (change: (pack: ChannelPackage) => ChannelPackage) => setState((current) => (current.package ? { ...current, package: change(current.package) } : current)),
    reset: () => setState(emptyPlan(FIRST_SNAPSHOT)),
  };

  return { state, ready, actions };
}

export type CreatorPlanActions = ReturnType<typeof useCreatorPlan>["actions"];
