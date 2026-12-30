import { lazy, StrictMode, Suspense } from "react";
import { createRoot } from "react-dom/client";
import { createHashRouter, RouterProvider } from "react-router-dom";
import "maplibre-gl/dist/maplibre-gl.css";
import "./index.css";
import App from "./App.tsx";
import DayView from "./routes/DayView.tsx";
import DaySummaryView from "./routes/DaySummaryView.tsx";
import HistoryView from "./routes/HistoryView.tsx";
import RunView from "./routes/RunView.tsx";

const SettingsView = lazy(() => import("./routes/SettingsView.tsx"));

// HashRouter: działa z GitHub Pages i z pliku bez serwera SPA-fallback.
const router = createHashRouter([
  {
    path: "/",
    element: <App />,
    children: [
      { index: true, element: <DayView /> },
      { path: "dzien/:dayKey/calosc", element: <DaySummaryView /> },
      { path: "dzien/:dayKey", element: <DayView /> },
      { path: "historia", element: <HistoryView /> },
      // Mapę renderuje App: żyje dalej po przejściu na inną zakładkę.
      { path: "mapa", element: null },
      { path: "zjazd/:runId", element: <RunView /> },
      { path: "urzadzenie", element: <Suspense fallback={<div className="loading-card"><span className="spinner" /> Wczytuję ustawienia…</div>}><SettingsView /></Suspense> },
      { path: "ustawienia", element: <Suspense fallback={<div className="loading-card"><span className="spinner" /> Wczytuję ustawienia…</div>}><SettingsView /></Suspense> },
    ],
  },
]);

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <RouterProvider router={router} />
  </StrictMode>,
);
