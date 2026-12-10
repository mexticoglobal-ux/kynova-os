"use client";

import { useEffect, useRef, useState } from "react";
import type {
  ChannelPackage,
  ClientProfile,
  CreatorPlanState,
  NicheChoice,
} from "@/lib/contracts/creator-plan";
import { localToday } from "@/lib/creator";
import { buildPackage, emptyPlan, parsePlanState } from "@/lib/creator-plan";

// Browser-only storage, like the manual studio: no server, no tenant, no network. Invalid data is backed up, not used.
// v3: the flow changed shape; plans saved by earlier prototypes are left untouched under their own keys.
const STORAGE_KEY = "kynova.creator.plan.v3";
const BACKUP_KEY = `${STORAGE_KEY}.backup`;

function readPlan(): CreatorPlanState {
  let raw: string | null = null;
  try {
    raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return emptyPlan();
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
  return emptyPlan();
}

export function useCreatorPlan() {
  const [state, setState] = useState<CreatorPlanState>(emptyPlan);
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
    setProfile: (patch: Partial<ClientProfile>) =>
      setState((current) => ({ ...current, profile: { ...current.profile, ...patch } })),
    /** Choosing a niche prepares the whole package at once; it replaces any previous one. */
    choose: (choice: NicheChoice) => {
      const today = localToday();
      setState((current) => ({
        ...current,
        choice,
        package: buildPackage(choice, current.profile, today),
      }));
    },
    changePackage: (change: (pack: ChannelPackage) => ChannelPackage) =>
      setState((current) =>
        current.package ? { ...current, package: change(current.package) } : current,
      ),
    reset: () => setState(emptyPlan()),
  };

  return { state, ready, actions };
}
