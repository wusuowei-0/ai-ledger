import { Routes, Route, Navigate } from 'react-router-dom';

import { TabBar } from './ledger/components/TabBar';
import { InstallPrompt } from './ledger/components/InstallPrompt';
import { HomePage } from './ledger/pages/HomePage';
import { AddPage } from './ledger/pages/AddPage';
import { StatsPage } from './ledger/pages/StatsPage';
import { ChatPage } from './ledger/pages/ChatPage';
import { MePage } from './ledger/pages/MePage';

function App() {
  return (
    <div className="min-h-screen bg-gray-50 text-gray-900">
      <InstallPrompt />
      <Routes>
        <Route path="/" element={<HomePage />} />
        <Route path="/add" element={<AddPage />} />
        <Route path="/edit/:id" element={<AddPage />} />
        <Route path="/stats" element={<StatsPage />} />
        <Route path="/chat" element={<ChatPage />} />
        <Route path="/me" element={<MePage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
      <TabBar />
    </div>
  );
}

export default App;
