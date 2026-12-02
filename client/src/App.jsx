import { BrowserRouter, Routes, Route } from 'react-router-dom';
import { I18nProvider } from './i18n/useTranslation.jsx';
import Studio from './pages/Studio.jsx';

export default function App() {
  return (
    <I18nProvider>
      <BrowserRouter>
        <Routes>
          {/* One route, so the studio stays mounted while the address changes. */}
          <Route path="*" element={<Studio />} />
        </Routes>
      </BrowserRouter>
    </I18nProvider>
  );
}
