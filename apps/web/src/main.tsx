import { createRoot } from "react-dom/client";
import App from "./App";
import "./index.css";
import { setBaseUrl } from "@workspace/api-client-react";

// In production, point the API client at the deployed API server.
// Set VITE_API_URL in your deployment environment (e.g. https://api.yourdomain.com).
// Leave unset to use same-origin API calls (e.g. when running the API and frontend
// on the same host, or when Vercel rewrites /api/* to the API server).
const apiUrl = import.meta.env.VITE_API_URL as string | undefined;
if (apiUrl) {
  setBaseUrl(apiUrl.replace(/\/+$/, ""));
}

createRoot(document.getElementById("root")!).render(<App />);
