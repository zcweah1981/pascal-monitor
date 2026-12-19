import React from "react";
import { createRoot } from "react-dom/client";
import { App } from "./prototype/Console.jsx";
import "./prototype/monitor.css";

createRoot(document.getElementById("root")).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);


