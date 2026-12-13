"use client";

/**
 * Settings, a tab at a time: General (how Brokerage looks and tells you things), Agents (what they think on and what
 * it costs) and Account (who's signed in, the wallets your money is in, the computers with access). The same tabs in
 * the same order on the web and in the desktop app, General first. Every tab is made with the page and kept, so moving
 * between them is instant and nothing loads twice; the one you move to settles into place. One tab alone shows no
 * tab strip.
 */
import { useLayoutEffect, useRef, type ReactNode } from "react";
import { Tabs } from "@/components/kit/Tabs";
import { rise } from "@/components/kit/motion";

export type SettingsTab = "general" | "agents" | "account";

const NAMES: Record<SettingsTab, string> = { general: "General", agents: "Agents", account: "Account" };
const ORDER: SettingsTab[] = ["general", "agents", "account"];

/** A tab named in an address (?tab=agents), when it's one of them. */
export const settingsTabOf = (v: string | null | undefined): SettingsTab | null => (ORDER.includes(v as SettingsTab) ? (v as SettingsTab) : null);

/** Where a tab is: General needs no ?tab. */
export const settingsHref = (tab: SettingsTab): string => (tab === "general" ? "/settings" : `/settings?tab=${tab}`);

export function SettingsTabs({ tab, onTab, panels, lead }: {
  tab: SettingsTab;
  onTab: (t: SettingsTab) => void;
  /** Each tab's groups; a tab left out isn't offered. */
  panels: Partial<Record<SettingsTab, ReactNode>>;
  /** Over the tabs, whichever is open: what shouldn't wait (a new version of the app). */
  lead?: ReactNode;
}) {
  const shown = ORDER.filter((t) => panels[t] != null);
  const on = shown.includes(tab) ? tab : shown[0];
  const panel = useRef<Partial<Record<SettingsTab, HTMLDivElement | null>>>({});
  const was = useRef(on);
  useLayoutEffect(() => {
    if (was.current === on) return;
    was.current = on;
    rise(panel.current[on], { y: 8, ms: 240, origin: "50% 0%" });
  }, [on]);

  return (
    <div className="page settings">
      <h1 className="t-title">Settings</h1>
      {lead}
      {shown.length > 1 ? (
        <Tabs<SettingsTab>
          label="Settings"
          role="tab"
          value={on}
          onChange={onTab}
          className="settings-tabs"
          options={shown.map((t) => ({ value: t, label: NAMES[t], id: `settings-tab-${t}`, controls: `settings-${t}` }))}
        />
      ) : null}
      {shown.map((t) => (
        <div
          key={t}
          ref={(el) => { panel.current[t] = el; }}
          id={`settings-${t}`}
          role={shown.length > 1 ? "tabpanel" : undefined}
          aria-labelledby={shown.length > 1 ? `settings-tab-${t}` : undefined}
          className="settings-panel"
          hidden={t !== on}
        >
          {panels[t]}
        </div>
      ))}
    </div>
  );
}
