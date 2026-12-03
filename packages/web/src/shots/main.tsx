/**
 * The screenshots' page (shots.html): the app's own providers and shell
 * around `ShotsPage`, at any address. Built only for the screenshots
 * (`HEARTH_SHOTS_DIR`, vite.config.ts), never into a release.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Route, Routes } from "react-router";
import { Shell } from "../components/shell/shell";
import { ROUTER_OPTIONS } from "../lib/router";
import { createDevice, DeviceProvider } from "../session/device";
import { PreferencesProvider } from "../session/preferences";
import { SessionGate } from "../session/session-gate";
import "../styles/index.css";
import { ShotsPage } from "./page";

const root = document.getElementById("root");
if (!root) throw new Error("shots.html has no #root element");

const device = createDevice();

createRoot(root).render(
  <StrictMode>
    <BrowserRouter {...ROUTER_OPTIONS}>
      <QueryClientProvider client={new QueryClient()}>
        <DeviceProvider device={device}>
          <PreferencesProvider>
            <SessionGate>
              <Routes>
                <Route element={<Shell />}>
                  <Route path="*" element={<ShotsPage />} />
                </Route>
              </Routes>
            </SessionGate>
          </PreferencesProvider>
        </DeviceProvider>
      </QueryClientProvider>
    </BrowserRouter>
  </StrictMode>,
);
