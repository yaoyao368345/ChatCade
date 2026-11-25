import "@openai/mcp-extensions/app/styles.css";
import "./styles.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";

const root = document.getElementById("root");
if (!root) throw new Error("ChatCade: missing #root");

createRoot(root).render(<StrictMode><App /></StrictMode>);
