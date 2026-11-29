import "@fontsource/geist-sans/400.css";
import "@fontsource/geist-sans/500.css";
import "@fontsource/geist-sans/600.css";
import "@/app/globals.css";
import "@/desktop/desktop.css";
import { createRoot } from "react-dom/client";
import { App } from "@/App";
import { MovesUI } from "@/components/moves/MovesUI";
import { BunkerProvider, installFetchBridge } from "@/components/providers/BunkerProvider";
import { PerpsProvider } from "@/components/providers/PerpsProvider";
import { ThemeProvider } from "@/components/providers/ThemeProvider";
import { ToastProvider } from "@/components/providers/ToastProvider";

installFetchBridge();

// The web's providers, in the web's order: the theme (this computer's), toasts, the account, Perps' markets, and the
// dialogs that move money (Deposit, Send, Top up, Withdraw and each move's journey).
createRoot(document.getElementById("root")!).render(
  <ThemeProvider initial="system">
    <ToastProvider>
      <BunkerProvider>
        <PerpsProvider>
          <MovesUI>
            <App />
          </MovesUI>
        </PerpsProvider>
      </BunkerProvider>
    </ToastProvider>
  </ThemeProvider>,
);
