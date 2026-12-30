import React from 'react';
import { BrowserRouter as Router, Routes, Route, Navigate } from 'react-router-dom';
import Login from './pages/auth/login.jsx';
import ValetPage from './pages/ikm/index.jsx';
import ValetDashboard from './pages/ikm/components/Dashboard.jsx';
import SerahTerima from './pages/ikm/components/SerahTerima.jsx';
import KurangKirimLinen from './pages/ikm/components/KurangKirimLinen.jsx';
import SerahTerimaKomersil from './pages/ikm/components/SerahTerimaKomersil.jsx';
import KurangKirimKomersil from './pages/ikm/components/KurangKirimKomersil.jsx';
import BastLinenSewa from './pages/ikm/components/BastLinenSewa.jsx';
import RSPage from './pages/rs/index.jsx';
import RSDashboard from './pages/rs/components/RS-Dashboard.jsx';
import RSSerahTerima from './pages/rs/components/RS-SerahTerima.jsx';
import RSSerahTerimaKomersil from './pages/rs/components/RS-SerahTerimaKomersil.jsx';
import RSBastLinenSewa from './pages/rs/components/RS-BastLinenSewa.jsx';
// import RSKurangKirimKomersil from './pages/rs/components/RS-KurangKirimKomersil.jsx';
import ComplaintLinen from './pages/ikm/components/ComplaintLinen.jsx';
import RSComplaintLinen from './pages/rs/components/RS-ComplaintLinen.jsx';
import UnitComplaintLinen from './pages/unit/components/Unit-ComplaintLinen.jsx';
import UnitSerahTerima from './pages/unit/components/Unit-SerahTerima.jsx';
import UnitSerahTerimaKomersil from './pages/unit/components/Unit-SerahTerimaKomersil.jsx';
import RSProfile from './pages/rs/components/RS-Profile.jsx';
import RSMasterLinen from './pages/rs/components/RS-MasterLinenRS.jsx';
import UnitProfile from './pages/unit/components/Unit-Profile.jsx';
import { ProtectedRoute, GuestRoute } from './components/RouteGuards.jsx';
import UnitPage from './pages/unit/index.jsx';
import UnitDashboard from './pages/unit/components/Unit-Dashboard.jsx';

function App() {
  return (
    <Router>
      <Routes>
        <Route path="/" element={<Navigate to="/login" replace />} />

        {/* Guest routes (locked when logged in) */}
        <Route element={<GuestRoute />}>
          <Route path="/login" element={<Login />} />
        </Route>

        {/* Valet Portal protected routes */}
        <Route element={<ProtectedRoute allowedRoles={['valet']} />}>
          <Route path="/valet" element={<ValetPage />}>
            <Route index element={<ValetDashboard />} />
            <Route path="serah-terima-linen" element={<SerahTerima />} />
            <Route path="kurang-kirim-linen" element={<KurangKirimLinen />} />
            <Route path="serah-terima-komersil" element={<SerahTerimaKomersil />} />
            <Route path="kurang-kirim-komersil" element={<KurangKirimKomersil />} />
            <Route path="bast-linen-sewa" element={<BastLinenSewa />} />
            <Route path="complaint" element={<ComplaintLinen />} />
          </Route>
        </Route>

        {/* Hospital Portal protected routes */}
        <Route element={<ProtectedRoute allowedRoles={['rs']} />}>
          <Route path="/rs" element={<RSPage />}>
            <Route index element={<Navigate to="dashboard" replace />} />
            <Route path="dashboard" element={<RSDashboard />} />
            <Route path="serah-terima-linen" element={<RSSerahTerima />} />
            <Route path="serah-terima-linen/:txId" element={<RSSerahTerima />} />
            <Route path="serah-terima-komersil" element={<RSSerahTerimaKomersil />} />
            <Route path="serah-terima-komersil/:txId" element={<RSSerahTerimaKomersil />} />
            <Route path="bast-linen-sewa" element={<RSBastLinenSewa />} />
            <Route path="master-user-unit" element={<RSProfile />} />
            <Route path="master-linen" element={<RSMasterLinen />} />
            <Route path="complaint" element={<RSComplaintLinen />} />
            {/* <Route path="kurang-kirim-komersil" element={<RSKurangKirimKomersil />} /> */}
          </Route>
        </Route>

        {/* Hospital Unit Portal protected routes */}
        <Route element={<ProtectedRoute allowedRoles={['unit']} />}>
          <Route path="/unit" element={<UnitPage />}>
            <Route index element={<UnitDashboard />} />
            <Route path="profile" element={<UnitProfile />} />
            <Route path="complaint" element={<UnitComplaintLinen />} />
            <Route path="serah-terima-linen" element={<UnitSerahTerima />} />
            <Route path="serah-terima-linen/:txId" element={<UnitSerahTerima />} />
            <Route path="serah-terima-komersil" element={<UnitSerahTerimaKomersil />} />
            <Route path="serah-terima-komersil/:txId" element={<UnitSerahTerimaKomersil />} />
          </Route>
        </Route>

        <Route path="*" element={<Navigate to="/login" replace />} />
      </Routes>
    </Router>
  );
}

export default App;
