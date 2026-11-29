/** What Brokerage's chat reads from the web's home prompt: a first ask kept for the agent's chat to send. */
export const ASK_KEY = "brokerage:ask";

/**
 * Home's prompt for the team, on the web. Here the agents have their own screens, and Home leaves it out (the account
 * says agents: false to Home), so it's never shown.
 */
export function HomePrompt() {
  return null;
}
