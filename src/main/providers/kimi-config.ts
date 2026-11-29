/**
 * Kimi's settings for a Brokerage agent, made from the person's own: their providers and models (so their sign-in and
 * their model list carry over), with only Brokerage's MCP tools switched on ([tools] enabled is Kimi's global
 * allowlist, checked again before any tool runs). Their hooks, permission rules, environments, services, skills and
 * telemetry stay out.
 */
const KEEP = /^\[\s*(providers|models|thinking|loop_control)(\s*[.\]])/;
const OVERRIDES: Record<string, string> = {
  default_permission_mode: '"manual"',
  default_plan_mode: "false",
  merge_all_available_skills: "false",
  extra_skill_dirs: "[]",
  telemetry: "false",
};

export function kimiConfig(own: string): string {
  const out: string[] = [];
  let keep = true;
  let top = true;
  for (const line of own.split(/\r?\n/)) {
    const header = /^\s*\[/.test(line);
    if (header) { top = false; keep = KEEP.test(line.trim()); }
    if (top) {
      const k = line.match(/^\s*([A-Za-z_]+)\s*=/)?.[1];
      if (k && k in OVERRIDES) continue;
      out.push(line);
    } else if (keep) out.push(line);
  }
  const head = Object.entries(OVERRIDES).map(([k, v]) => `${k} = ${v}`);
  return [...head, ...out, "", "[tools]", 'enabled = ["mcp__brokerage__*"]', ""].join("\n");
}
