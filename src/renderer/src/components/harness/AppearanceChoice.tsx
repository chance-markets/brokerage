"use client";

/**
 * Appearance, in Settings: light, dark, or whatever this device uses. Kept on the device (a cookie on the web, the
 * window's own storage in the desktop app), so it's there before anyone signs in. The same row in the desktop app.
 */
import { Tabs, type TabOption } from "@/components/kit/Tabs";
import { useThemePref } from "@/components/providers/ThemeProvider";
import { setThemePref, type ThemePref } from "@/lib/theme";

const THEMES: TabOption<ThemePref>[] = [
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
  { value: "system", label: "System" },
];

export function AppearanceChoice() {
  const theme = useThemePref();
  return (
    <div className="row settings-row settings-theme">
      <span className="row-text">
        <span className="row-name">Appearance</span>
        <span className="row-sub">System follows this device.</span>
      </span>
      <span className="row-end">
        <Tabs label="Appearance" value={theme} options={THEMES} onChange={setThemePref} size="sm" />
      </span>
    </div>
  );
}
