import React from "react";
import { createRoot } from "react-dom/client";
import { App as Classic } from "./prototype/Console.jsx";
import "./prototype/monitor.css";
import { Studio } from "./prototype/studio/App.jsx";

const App = new URLSearchParams(location.search).has("classic") ? Classic : Studio;

createRoot(document.getElementById("root")).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);


