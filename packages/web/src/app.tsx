import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useState } from "react";
import { Route, Routes } from "react-router";
import { Shell } from "./components/shell/shell";
import { GithubPage } from "./github/page";
import { NotFound } from "./pages/not-found";
import { Settings } from "./pages/settings";
import { Chat } from "./pages/chat";
import { MetricPage } from "./numbers/metric-page";
import { TodayPage } from "./numbers/today";
import { TrendsPage } from "./numbers/trends";
import { PreferencesProvider } from "./session/preferences";
import { SessionGate } from "./session/session-gate";
import { WealthPage } from "./wealth/page";

/** Every screen of the shell. Must be rendered inside a router. */
export function AppRoutes() {
  return (
    <Routes>
      <Route element={<Shell />}>
        <Route index element={<TodayPage />} />
        <Route path="trends" element={<TrendsPage />} />
        <Route path="trends/:spaceId/:metricId" element={<MetricPage />} />
        <Route path="chat" element={<Chat />} />
        <Route path="wealth" element={<WealthPage />} />
        <Route path="wealth/:spaceId" element={<WealthPage />} />
        <Route path="github" element={<GithubPage />} />
        <Route path="settings" element={<Settings />} />
        <Route path="*" element={<NotFound />} />
      </Route>
    </Routes>
  );
}

/** The whole app, less the router, so tests can supply an in-memory one (with `ROUTER_OPTIONS`, lib/router.ts). */
export function App({ queryClient }: { queryClient?: QueryClient }) {
  const [client] = useState(() => queryClient ?? new QueryClient());
  return (
    <QueryClientProvider client={client}>
      <PreferencesProvider>
        <SessionGate>
          <AppRoutes />
        </SessionGate>
      </PreferencesProvider>
    </QueryClientProvider>
  );
}
