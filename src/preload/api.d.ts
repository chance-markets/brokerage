import type { DesktopApi } from "../shared/ipc";

declare global {
  interface Window {
    brokerage: DesktopApi;
  }
}

export {};
