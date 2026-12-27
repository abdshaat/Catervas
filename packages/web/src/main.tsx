import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { loadWhenQuiet } from "./later";
import { pageEditor, sheetEditor } from "./laterParts";
import { MockupPage } from "./MockupPage";
import { mockupPageAt } from "./mockupAddress";
import { rememberPlayedEntrances } from "./motion";
import "./styles.css";

rememberPlayedEntrances();

// A mockup opened in a tab of its own shows alone, without the dashboard around it (mockupAddress.ts).
const mockup = mockupPageAt(window.location.pathname, window.location.search);

createRoot(document.getElementById("root")!).render(<StrictMode>{mockup ? <MockupPage place={mockup} /> : <App />}</StrictMode>);
if (!mockup) loadWhenQuiet([pageEditor, sheetEditor]);
