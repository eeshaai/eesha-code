import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import { App } from "./App";
import "./styles.css";

createRoot(document.getElementById("root")!).render(<StrictMode><App /></StrictMode>);

// Lets the app be installed to the home screen, and open with no network.
if ("serviceWorker" in navigator && location.protocol === "https:")
    void navigator.serviceWorker.register("/sw.js");
