import { Routes, Route, Navigate } from "react-router-dom";
import { Layout } from "./Layout";
import { SearchPage } from "./pages/SearchPage";
import { DrPage } from "./pages/DrPage";
import { SettingsPage } from "./pages/SettingsPage";

export default function App() {
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route index element={<Navigate to="/search" replace />} />
        <Route path="/search" element={<SearchPage />} />
        <Route path="/search/:id" element={<SearchPage />} />
        <Route path="/dr" element={<DrPage />} />
        <Route path="/settings" element={<SettingsPage />} />
      </Route>
    </Routes>
  );
}
