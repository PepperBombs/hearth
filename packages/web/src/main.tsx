import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router";
import { App } from "./app";
import { ROUTER_OPTIONS } from "./lib/router";
import { registerServiceWorker } from "./sw/register";
import "./styles/index.css";

const root = document.getElementById("root");
if (!root) throw new Error("index.html has no #root element");

createRoot(root).render(
  <StrictMode>
    <BrowserRouter {...ROUTER_OPTIONS}>
      <App />
    </BrowserRouter>
  </StrictMode>,
);

registerServiceWorker();
