import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import axios from 'axios';
import ModalPortal from '../../../components/ModalPortal';
import {
  Building, Search, ArrowLeft, Database, AlertTriangle, CheckCircle2,
  Layers, RefreshCw, Home, Compass, ChevronRight, X
} from 'lucide-react';
import ConfirmDialog from '../../../components/ConfirmDialog';
import { socket } from '../../../utils/socket';

// Label riwayat perubahan Terpakai / Dirty Utility (tr_unit_activity_log)
const LOG_ACTION_LABELS = {
  UPDATE_TERPAKAI: 'Pakai Linen',
  UPDATE_DIRTY: 'Dirty Utility',
  RS_UPDATE_TERPAKAI: 'Terpakai · Tim Linen RS',
  RS_UPDATE_DIRTY: 'Dirty · Tim Linen RS',
  IKM_UPDATE_TERPAKAI: 'Terpakai · IKM',
  IKM_UPDATE_DIRTY: 'Dirty · IKM',
  PICKUP_TERPAKAI: 'Diambil IKM · Terpakai',
  PICKUP_DIRTY: 'Diambil IKM · Dirty',
  KOREKSI_TERPAKAI: 'Koreksi Kotor · Terpakai',
  KOREKSI_DIRTY: 'Koreksi Kotor · Dirty',
  IKM_STOK_GUDANG: 'Ubah Stok Gudang · IKM',
  IKM_STOK_RUANGAN: 'Ubah Stok Ruangan · IKM',
  RS_STOK_GUDANG: 'Ubah Stok Gudang · Tim Linen RS',
  RS_STOK_RUANGAN: 'Ubah Stok Ruangan · Tim Linen RS',
  SUPERAPP_STOK_RUANGAN: 'Ubah Stok · Master Linen SuperApp',
};

export default function UnitDashboard() {
  const navigate = useNavigate();
  const [confirmLogout, setConfirmLogout] = useState(false);

  // Read saved room selection
  const [selectedRoom, setSelectedRoom] = useState(() => {
    try {
      return JSON.parse(sessionStorage.getItem('unit_selected_room') || 'null');
    } catch {
      return null;
    }
  });

  // User session details
  const hospitalId = localStorage.getItem('employeeId'); // for hospital / unit, employeeId stores the hospital's PK in mst_hospital
  const hospitalName = localStorage.getItem('fullName') || 'Rumah Sakit';
  // Login akun perawat: nama terkunci, hanya ruangan miliknya yang aktif
  const lockedNurse = localStorage.getItem('nurseName') || '';
  const myRoomIds = (() => {
    try { return JSON.parse(localStorage.getItem('unitRoomIds') || '[]').map(String); } catch { return []; }
  })();
  const isMyRoom = (room) => !lockedNurse || myRoomIds.includes(String(room.id));
  const [crossRoom, setCrossRoom] = useState(null);

  // Scroll berada di container PageLayout (bukan window): reset ke atas saat pindah layar pilih unit <-> dashboard
  const mainRef = useRef(null);
  useEffect(() => {
    let el = mainRef.current?.parentElement;
    while (el && el !== document.body) {
      const oy = getComputedStyle(el).overflowY;
      if (oy === 'auto' || oy === 'scroll') break;
      el = el.parentElement;
    }
    (el && el !== document.body ? el : window).scrollTo({ top: 0 });
  }, [selectedRoom]);

  // API Data States
  const [loadingData, setLoadingData] = useState(false);
  const [fetchError, setFetchError] = useState('');
  const [dashboardData, setDashboardData] = useState(null);
  const [searchTerm, setSearchTerm] = useState('');
  const [roomSearchTerm, setRoomSearchTerm] = useState('');
  const [ownershipFilter, setOwnershipFilter] = useState('all');
  const [showOnlyShortage, setShowOnlyShortage] = useState(false);
  const [selectedLinenDetail, setSelectedLinenDetail] = useState(null);
  const [detailModalTab, setDetailModalTab] = useState('shortage');

  // Active Nurse States
  const [activeNurse, setActiveNurse] = useState(() => {
    return lockedNurse || sessionStorage.getItem('unit_nurse_name') || '';
  });
  const [nurseInput, setNurseInput] = useState('');

  // Linen Activity Logs
  const [linenLogs, setLinenLogs] = useState([]);
  const [loadingLogs, setLoadingLogs] = useState(false);

  // Inline Editing States
  const [editingCell, setEditingCell] = useState(null);
  const [editValue, setEditValue] = useState('');
  const [updating, setUpdating] = useState(false);

  // Smart Terpakai Modal States
  const [showUpdateModal, setShowUpdateModal] = useState(false);
  const [selectedUpdateLinen, setSelectedUpdateLinen] = useState(null);
  const [updateMode, setUpdateMode] = useState('add'); // 'add' or 'correct'
  const [updateValue, setUpdateValue] = useState('');
  const [updateTarget, setUpdateTarget] = useState('terpakai'); // 'terpakai' or 'dirty'

  // Transfer Modal States
  const [showTransferModal, setShowTransferModal] = useState(false);
  const [transferSourceId, setTransferSourceId] = useState('');
  const [transferQuantities, setTransferQuantities] = useState({});
  const [transferNotes, setTransferNotes] = useState('');
  const [transferring, setTransferring] = useState(false);

  const [transferTab, setTransferTab] = useState('form'); // 'form' or 'history'
  const [transferHistory, setTransferHistory] = useState([]);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [confirmCancelId, setConfirmCancelId] = useState(null);

  // Toast Notification States
  const [toast, setToast] = useState({ show: false, message: '', type: 'success' });
  const showToast = (message, type = 'success') => {
    setToast({ show: true, message, type });
  };
  useEffect(() => {
    if (toast.show) {
      const timer = setTimeout(() => {
        setToast(prev => ({ ...prev, show: false }));
      }, 3000);
      return () => clearTimeout(timer);
    }
  }, [toast.show]);

  useEffect(() => {
    const token = localStorage.getItem('token');
    const role = localStorage.getItem('userRole');
    if (!token || role !== 'unit') {
      navigate('/login', { replace: true });
      return;
    }

    if (hospitalId) {
      fetchDashboardData(hospitalId, selectedRoom?.id);
    }
  }, [navigate, hospitalId, selectedRoom]);

  useEffect(() => {
    if (!hospitalId) return;

    // Connect to websocket and join hospital room
    socket.connect();
    socket.emit('join_hospital', hospitalId);

    const handleDataChanged = (event) => {
      console.log('Realtime socket update:', event);
      fetchDashboardData(hospitalId, selectedRoom?.id, true);
    };

    socket.on('data_changed', handleDataChanged);

    return () => {
      socket.off('data_changed', handleDataChanged);
      socket.disconnect();
    };
  }, [hospitalId, selectedRoom]);

  const fetchDashboardData = async (hId, roomId, silent = false) => {
    if (!silent) setLoadingData(true);
    setFetchError('');
    try {
      const token = localStorage.getItem('token');
      const targetRoomId = roomId || selectedRoom?.id;
      const url = targetRoomId
        ? `/api/unit/dashboard-data?hospitalId=${hId}&roomId=${targetRoomId}`
        : `/api/unit/dashboard-data?hospitalId=${hId}`;
      const response = await axios.get(url, {
        headers: { Authorization: `Bearer ${token}` }
      });
      if (response.data && response.data.success) {
        setDashboardData(response.data.data);
      } else {
        setFetchError('Gagal memuat data linen rumah sakit');
      }
    } catch (err) {
      console.error('Error fetching unit dashboard data:', err);
      setFetchError(err.response?.data?.message || 'Terjadi kesalahan saat memuat data');
    } finally {
      if (!silent) setLoadingData(false);
    }
  };

  const fetchLinenLogs = async (linenId, rId) => {
    setLoadingLogs(true);
    try {
      const token = localStorage.getItem('token');
      const response = await axios.get(`/api/unit/linen-logs?hospitalLinenId=${linenId}&roomId=${rId}`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      if (response.data && response.data.success) {
        setLinenLogs(response.data.data);
      }
    } catch (err) {
      console.error("Error fetching linen logs:", err);
    } finally {
      setLoadingLogs(false);
    }
  };

  useEffect(() => {
    if (selectedLinenDetail && selectedRoom) {
      fetchLinenLogs(selectedLinenDetail.id, selectedRoom.id);
    } else {
      setLinenLogs([]);
    }
  }, [selectedLinenDetail, selectedRoom]);

  const getLinenDisplayName = (item) => {
    if (!item) return '';
    if (item.hospital_linen_name && item.hospital_linen_name.trim() !== '') {
      return item.hospital_linen_name;
    }
    const parts = [item.linen_name || ''];
    if (item.size_name) parts.push(item.size_name);
    if (item.color_name) parts.push(item.color_name);
    if (item.material_name) parts.push(item.material_name);
    return parts.filter(Boolean).join(' ');
  };

  const formatDate = (dateStr) => {
    if (!dateStr) return '-';
    return new Date(dateStr).toLocaleDateString('id-ID', {
      day: 'numeric',
      month: 'short',
      year: 'numeric'
    });
  };

  const formatNumber = (num) => {
    return new Intl.NumberFormat('id-ID').format(num || 0);
  };

  // Select room handler
  const handleSelectRoom = (room) => {
    sessionStorage.setItem('unit_selected_room', JSON.stringify(room));
    setSelectedRoom(room);
    if (hospitalId) {
      fetchDashboardData(hospitalId, room.id);
    }
  };

  // Change room handler
  const handleResetRoom = () => {
    sessionStorage.removeItem('unit_selected_room');
    sessionStorage.removeItem('unit_nurse_name');
    setSelectedRoom(null);
    setActiveNurse(lockedNurse);
    setNurseInput('');
    setSearchTerm('');
  };

  // Update Terpakai stock
  const handleUpdateTerpakai = async (itemId, roomId, newValue) => {
    if (updating) return;
    setUpdating(true);
    try {
      const token = localStorage.getItem('token');
      await axios.post('/api/unit/update-terpakai', {
        hospitalLinenId: itemId,
        roomId: roomId,
        qtyTerpakai: parseInt(newValue || 0),
        nurseName: activeNurse
      }, {
        headers: { Authorization: `Bearer ${token}` }
      });
      await fetchDashboardData(hospitalId, roomId);
      setEditingCell(null);

      // Refresh modal logs if open
      if (selectedLinenDetail && selectedLinenDetail.id === itemId) {
        fetchLinenLogs(itemId, roomId);
      }
    } catch (err) {
      console.error('Error updating terpakai:', err);
      alert(err.response?.data?.message || 'Gagal memperbarui data terpakai');
    } finally {
      setUpdating(false);
    }
  };

  const handleSaveModalTerpakai = async () => {
    if (!selectedUpdateLinen || updating) return;

    // Resolve current terpakai and dirty
    const roomRecord = dashboardData?.roomLinens?.find(
      rl => rl.hospital_linen_id === selectedUpdateLinen.id && rl.room_id.toString() === selectedRoom?.id?.toString()
    );
    const currentTerpakai = roomRecord ? parseInt(roomRecord.qty_terpakai || 0) : 0;
    const currentDirty = roomRecord ? parseInt(roomRecord.qty_dirty || 0) : 0;
    const currentStokAwal = roomRecord ? parseInt(roomRecord.stock_in_rs || 0) : 0;
    const currentLemari = Math.max(0, currentStokAwal - currentTerpakai - currentDirty);

    const inputVal = parseInt(updateValue || 0);
    let finalValue = 0;

    if (updateTarget === 'terpakai') {
      let finalTerpakai = currentTerpakai;
      if (updateMode === 'out') {
        if (inputVal > currentLemari) {
          alert("Jumlah yang diambil melebihi stok Lemari Bersih!");
          return;
        }
        finalTerpakai = currentTerpakai + inputVal;
      } else if (updateMode === 'in') {
        if (inputVal > currentTerpakai) {
          alert("Jumlah yang dimasukkan melebihi stok Terpakai!");
          return;
        }
        finalTerpakai = currentTerpakai - inputVal;
      } else {
        if (inputVal + currentDirty > currentStokAwal) {
          alert("Jumlah terpakai + dirty utility tidak boleh melebihi Stok Awal Ruangan!");
          return;
        }
        finalTerpakai = inputVal;
      }
      finalValue = finalTerpakai;
    } else {
      let finalDirty = currentDirty;
      if (updateMode === 'out') {
        if (inputVal > currentLemari) {
          alert("Jumlah kotor melebihi stok Lemari Bersih!");
          return;
        }
        finalDirty = currentDirty + inputVal;
      } else if (updateMode === 'in') {
        if (inputVal > currentDirty) {
          alert("Jumlah yang dikurangi melebihi stok Dirty Utility!");
          return;
        }
        finalDirty = currentDirty - inputVal;
      } else {
        if (inputVal + currentTerpakai > currentStokAwal) {
          alert("Jumlah terpakai + dirty utility tidak boleh melebihi Stok Awal Ruangan!");
          return;
        }
        finalDirty = inputVal;
      }
      finalValue = finalDirty;
    }

    setUpdating(true);
    try {
      const token = localStorage.getItem('token');
      await axios.post('/api/unit/update-terpakai', {
        hospitalLinenId: selectedUpdateLinen.id,
        roomId: selectedRoom.id,
        qtyTerpakai: finalValue,
        nurseName: activeNurse,
        type: updateTarget
      }, {
        headers: { Authorization: `Bearer ${token}` }
      });
      await fetchDashboardData(hospitalId, selectedRoom.id);
      setShowUpdateModal(false);
      setSelectedUpdateLinen(null);
      setUpdateValue('');

      // Refresh modal logs if open
      if (selectedLinenDetail && selectedLinenDetail.id === selectedUpdateLinen.id) {
        fetchLinenLogs(selectedUpdateLinen.id, selectedRoom.id);
      }
    } catch (err) {
      console.error('Error updating stock:', err);
      alert(err.response?.data?.message || 'Gagal memperbarui data stok');
    } finally {
      setUpdating(false);
    }
  };

  // Update Gudang stock
  const handleUpdateGudang = async (itemId, newValue, stokAwal) => {
    const val = parseInt(newValue || 0);
    if (val > stokAwal) {
      alert(`Jumlah gudang (${val} Pcs) tidak boleh melebihi Stok Awal (${stokAwal} Pcs)`);
      return;
    }
    if (updating) return;
    setUpdating(true);
    try {
      const token = localStorage.getItem('token');
      await axios.post('/api/unit/update-gudang', {
        hospitalLinenId: itemId,
        qtyGudang: val
      }, {
        headers: { Authorization: `Bearer ${token}` }
      });
      await fetchDashboardData(hospitalId);
      setEditingCell(null);
    } catch (err) {
      console.error('Error updating gudang:', err);
      showToast(err.response?.data?.message || 'Gagal memperbarui data gudang', 'error');
    } finally {
      setUpdating(false);
    }
  };

  const fetchTransferHistory = async () => {
    setLoadingHistory(true);
    try {
      const token = localStorage.getItem('token');
      const response = await axios.get(`/api/unit/transfer-history?roomId=${selectedRoom.id}`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      if (response.data && response.data.success) {
        setTransferHistory(response.data.data);
      }
    } catch (err) {
      console.error("Error fetching transfer history:", err);
      showToast("Gagal memuat riwayat transfer.", "error");
    } finally {
      setLoadingHistory(false);
    }
  };

  const handleCancelTransfer = async (transferId) => {
    setTransferring(true);
    try {
      const token = localStorage.getItem('token');
      const response = await axios.post('/api/unit/cancel-transfer', {
        transferId,
        picName: activeNurse
      }, {
        headers: { Authorization: `Bearer ${token}` }
      });

      if (response.data && response.data.success) {
        showToast("Transfer berhasil dibatalkan, stok dikembalikan!", "success");
        fetchTransferHistory();
        fetchDashboardData(hospitalId, selectedRoom.id);
      }
    } catch (err) {
      console.error("Error cancelling transfer:", err);
      showToast(err.response?.data?.message || "Gagal membatalkan transfer.", "error");
    } finally {
      setTransferring(false);
    }
  };

  const handleTransferLinen = async (e) => {
    e.preventDefault();
    if (!transferSourceId || transferring) return;

    // Filter items with qty > 0
    const items = Object.entries(transferQuantities)
      .map(([id, qty]) => ({ hospitalLinenId: parseInt(id), qty: parseInt(qty || 0) }))
      .filter(item => item.qty > 0);

    if (items.length === 0) {
      showToast("Masukkan jumlah pengambilan minimal 1 Pcs pada salah satu item.", 'error');
      return;
    }

    setTransferring(true);
    try {
      const token = localStorage.getItem('token');
      const response = await axios.post('/api/unit/transfer-linen', {
        sourceRoomId: parseInt(transferSourceId),
        destRoomId: selectedRoom.id,
        items,
        picName: activeNurse,
        notes: transferNotes
      }, {
        headers: { Authorization: `Bearer ${token}` }
      });

      if (response.data && response.data.success) {
        showToast("Linen berhasil diambil dari transit!", 'success');
        setShowTransferModal(false);
        setTransferSourceId('');
        setTransferQuantities({});
        setTransferNotes('');
        fetchDashboardData(hospitalId, selectedRoom.id);
      }
    } catch (err) {
      console.error("Error transferring linen:", err);
      showToast(err.response?.data?.message || "Gagal melakukan pengambilan linen.", 'error');
    } finally {
      setTransferring(false);
    }
  };

  const handleCloseTransferModal = () => {
    const hasInputs = Object.values(transferQuantities).some(q => q > 0);
    if (transferTab === 'form' && hasInputs) {
      setConfirmDiscard(true);
    } else {
      setShowTransferModal(false);
      setTransferSourceId('');
      setTransferQuantities({});
      setTransferNotes('');
    }
  };

  // Filter logic for Room Dashboard
  const filteredLinens = dashboardData?.linens?.filter(item => {
    const displayName = getLinenDisplayName(item);
    const matchesSearch =
      displayName.toLowerCase().includes(searchTerm.toLowerCase()) ||
      (item.linen_code && item.linen_code.toLowerCase().includes(searchTerm.toLowerCase()));

    const matchesOwnership =
      ownershipFilter === 'all' ||
      (ownershipFilter === 'MILIK_RS' && item.ownership_type === 'MILIK_RS') ||
      (ownershipFilter === 'SEWA' && item.ownership_type === 'SEWA');

    const matchesShortage = !showOnlyShortage || parseInt(item.total_kurang || 0) > 0;

    // Filter to only display linens registered to this specific selected room
    if (selectedRoom) {
      const existsInRoom = dashboardData?.roomLinens?.some(
        rl => rl.hospital_linen_id === item.id && rl.room_id.toString() === selectedRoom.id.toString()
      );
      if (!existsInRoom) return false;
    }

    return matchesSearch && matchesOwnership && matchesShortage;
  }) || [];

  // Sum total items in this room
  let totalLinenTypes = filteredLinens.length;
  let totalLemariStock = 0;
  let totalTerpakaiStock = 0;
  let totalDirtyStock = 0;

  filteredLinens.forEach(item => {
    const roomRecord = dashboardData?.roomLinens?.find(
      rl => rl.hospital_linen_id === item.id && rl.room_id.toString() === selectedRoom?.id?.toString()
    );
    const stockInRs = parseInt(roomRecord?.stock_in_rs || 0);
    const terpakai = parseInt(roomRecord?.qty_terpakai || 0);
    const dirty = parseInt(roomRecord?.qty_dirty || 0);
    const cuciRoom = parseInt(roomRecord?.qty_cuci || 0);
    const kurangRoom = parseInt(roomRecord?.qty_kurang || 0);
    totalLemariStock += Math.max(0, stockInRs - terpakai - dirty - cuciRoom - kurangRoom);
    totalTerpakaiStock += terpakai;
    totalDirtyStock += dirty;
  });

  // Filter rooms based on search term
  const filteredRooms = dashboardData?.rooms?.filter(room =>
    room.room_name.toLowerCase().includes(roomSearchTerm.toLowerCase())
  ) || [];

  return (
    <>
      <main ref={mainRef} className="min-h-screen bg-slate-50 py-6 sm:py-10">
        <div className="mx-auto max-w-screen-2xl px-4 sm:px-6 lg:px-8">

          {/* Error Message */}
          {fetchError && (
            <div className="mb-6 p-4 rounded-2xl bg-rose-50 border border-rose-100 text-rose-700 text-sm font-semibold flex items-center gap-3">
              <AlertTriangle className="h-5 w-5 text-rose-500" />
              <div>{fetchError}</div>
            </div>
          )}

          {/* ──────────────── FLOW 1: SELECT ROOM SCREEN ──────────────── */}
          {!selectedRoom ? (
            <div className="space-y-6 sm:space-y-8 animate-[fadeIn_0.3s_ease-out]">
              <div className="text-center max-w-md mx-auto space-y-2">
                <div className="mx-auto w-12 h-12 sm:w-16 sm:h-16 bg-gradient-to-br from-teal-500 to-[#126776] rounded-xl sm:rounded-2xl flex items-center justify-center shadow-lg text-white">
                  <Compass className="h-6 w-6 sm:h-8 sm:w-8" />
                </div>
                <h1 className="text-xl sm:text-2xl font-extrabold text-slate-900 tracking-tight">Pilih Ruangan Unit</h1>
                <p className="text-xs sm:text-sm text-slate-500 font-medium">
                  Selamat datang di portal unit {hospitalName}. Silakan pilih ruangan Anda untuk mengakses dashboard.
                </p>
              </div>

              {/* Room Search Bar */}
              {dashboardData?.rooms && dashboardData.rooms.length > 0 && (
                <div className="max-w-md mx-auto px-4">
                  <div className="relative">
                    <input
                      type="text"
                      value={roomSearchTerm}
                      onChange={(e) => setRoomSearchTerm(e.target.value)}
                      placeholder="Cari ruangan..."
                      className="block w-full pl-10 pr-4 py-2.5 bg-white border border-slate-200 rounded-xl text-slate-800 font-semibold focus:outline-none focus:ring-4 focus:ring-teal-500/5 focus:border-teal-500 transition-all text-xs shadow-sm"
                    />
                    <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-slate-400">
                      <Search className="h-4 w-4" />
                    </div>
                  </div>
                </div>
              )}

              {loadingData ? (
                <div className="flex flex-col items-center justify-center py-20 text-slate-400 font-semibold">
                  <RefreshCw className="h-8 w-8 animate-spin text-teal-600 mb-3" />
                  Memuat daftar ruangan...
                </div>
              ) : !dashboardData?.rooms || dashboardData.rooms.length === 0 ? (
                <div className="py-16 text-center text-slate-400 border border-dashed border-slate-200 rounded-3xl max-w-lg mx-auto bg-white font-semibold">
                  <Building className="h-10 w-10 mx-auto text-slate-300 mb-3" />
                  Belum ada ruangan terdaftar di rumah sakit ini.
                </div>
              ) : filteredRooms.length === 0 ? (
                <div className="py-16 text-center text-slate-400 border border-dashed border-slate-200 rounded-3xl max-w-lg mx-auto bg-white font-semibold px-4">
                  <Building className="h-10 w-10 mx-auto text-slate-300 mb-3" />
                  Tidak ada ruangan yang cocok dengan pencarian "{roomSearchTerm}".
                </div>
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4 sm:gap-6 max-w-5xl mx-auto px-4">
                  {filteredRooms.map((room) => (
                    <div
                      key={room.id}
                      onClick={() => (isMyRoom(room) ? handleSelectRoom(room) : setCrossRoom(room))}
                      className={`cursor-pointer group relative border p-4 sm:p-6 rounded-xl sm:rounded-2xl shadow-sm active:scale-[0.99] transition-all overflow-hidden flex flex-col justify-between min-h-[120px] sm:min-h-[140px] ${isMyRoom(room) ? 'bg-white border-slate-200 hover:shadow-md hover:border-teal-500/30' : 'bg-slate-100 border-slate-200 opacity-60 grayscale'}`}
                    >
                      {/* Decorative elements */}
                      <div className="absolute top-0 right-0 w-20 h-20 sm:w-24 sm:h-24 bg-teal-500/[0.02] rounded-full translate-x-8 -translate-y-8 pointer-events-none transition-transform group-hover:scale-110" />

                      <div className="space-y-2 sm:space-y-3">
                        <div className="w-8 h-8 sm:w-10 sm:h-10 rounded-lg sm:rounded-xl bg-teal-50 text-teal-600 border border-teal-100 flex items-center justify-center transition-colors group-hover:bg-teal-500 group-hover:text-white">
                          <Home className="h-4 w-4 sm:h-5 sm:w-5" />
                        </div>
                        <div>
                          <h3 className="font-bold text-slate-800 text-xs sm:text-sm md:text-base tracking-tight group-hover:text-teal-700 transition-colors line-clamp-2">
                            {room.room_name}
                          </h3>
                          {room.is_gudang_linen === 1 && (
                            <span className="inline-block mt-1 mr-1 px-1.5 py-0.5 rounded-full text-[8px] sm:text-[10px] font-bold bg-amber-50 text-amber-700 border border-amber-100">
                              Gudang Linen
                            </span>
                          )}
                          {room.is_special_unit === 1 && (
                            <span className="inline-block mt-1 px-1.5 py-0.5 rounded-full text-[8px] sm:text-[10px] font-bold bg-indigo-50 text-indigo-700 border border-indigo-100">
                              Transit/Spesial
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-1 text-[9px] sm:text-[11px] font-bold text-teal-600 mt-2 sm:mt-4 opacity-100 sm:opacity-0 group-hover:opacity-100 transition-opacity">
                        {isMyRoom(room) ? 'Masuk Ruangan' : 'Ruangan Lain (Cross Unit)'}
                        <ChevronRight className="h-3 w-3" />
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ) : !activeNurse ? (
            /* ──────────────── FLOW 1.5: NURSE NAME PROMPT ──────────────── */
            <div className="max-w-md mx-auto my-12 p-8 bg-white border border-slate-200 rounded-3xl shadow-xl space-y-6 animate-[fadeIn_0.2s_ease-out]">
              <div className="text-center space-y-2">
                <div className="w-12 h-12 rounded-2xl bg-teal-50 text-teal-600 border border-teal-100 flex items-center justify-center mx-auto">
                  <CheckCircle2 className="h-6 w-6" />
                </div>
                <h2 className="text-xl font-extrabold text-slate-800 tracking-tight">Siapa yang bertugas saat ini?</h2>
                <p className="text-sm text-slate-500 font-medium">
                  Silakan masukkan nama Anda untuk mencatat log aktivitas di ruangan <span className="font-bold text-slate-700">{selectedRoom.room_name}</span>.
                </p>
              </div>

              <form onSubmit={(e) => {
                e.preventDefault();
                if (!nurseInput.trim()) return;
                setActiveNurse(nurseInput.trim());
                sessionStorage.setItem('unit_nurse_name', nurseInput.trim());
              }} className="space-y-4">
                <div className="space-y-1">
                  <label className="text-xs font-bold text-slate-400 uppercase tracking-wider">Nama Perawat / Staff</label>
                  <input
                    type="text"
                    required
                    placeholder="Contoh: Ns. Ananda"
                    value={nurseInput}
                    onChange={(e) => setNurseInput(e.target.value)}
                    className="w-full px-4 py-3 rounded-xl border border-slate-200 text-slate-800 font-medium placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-teal-500/25 focus:border-teal-500 transition-all"
                  />
                </div>

                <button
                  type="submit"
                  className="w-full py-3 bg-teal-600 hover:bg-teal-700 active:scale-[0.98] text-white rounded-xl text-sm font-bold transition-all shadow-md flex items-center justify-center gap-2 cursor-pointer"
                >
                  Mulai Bertugas
                  <ChevronRight className="h-4 w-4" />
                </button>
              </form>

              {dashboardData?.recentNurses && dashboardData.recentNurses.length > 0 && (
                <div className="space-y-2 pt-2 border-t border-slate-100">
                  <span className="text-xs font-bold text-slate-400 uppercase tracking-wider block">Pilih Cepat Petugas Sebelumnya:</span>
                  <div className="flex flex-wrap gap-2">
                    {dashboardData.recentNurses.map((nurse, i) => (
                      <button
                        key={i}
                        type="button"
                        onClick={() => {
                          setNurseInput(nurse);
                          setActiveNurse(nurse);
                          sessionStorage.setItem('unit_nurse_name', nurse);
                        }}
                        className="px-3 py-1.5 bg-slate-50 hover:bg-teal-50 hover:text-teal-700 hover:border-teal-200 border border-slate-200 text-slate-600 rounded-lg text-xs font-bold transition-all cursor-pointer active:scale-95"
                      >
                        {nurse}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div className="text-center pt-2">
                <button
                  onClick={handleResetRoom}
                  className="text-xs font-bold text-slate-400 hover:text-slate-600 inline-flex items-center gap-1 transition-colors"
                >
                  <ArrowLeft className="h-3 w-3" />
                  Kembali ke Daftar Ruangan
                </button>
              </div>
            </div>
          ) : (

            /* ──────────────── FLOW 2: DASHBOARD VIEW ──────────────── */
            <div className="space-y-6 animate-[fadeIn_0.3s_ease-out]">

              {/* Header Title */}
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
                <div>
                  <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-1.5 sm:gap-2 flex-wrap min-w-0">
                    <span className="inline-flex items-center gap-1 sm:gap-1.5 px-2 sm:px-3 py-1 rounded-full text-[11px] sm:text-xs font-bold bg-teal-50 text-teal-700 border border-teal-100">
                      <Home className="h-3 w-3" />
                      Ruangan: {selectedRoom.room_name}
                    </span>
                    <span className="inline-flex items-center gap-1 sm:gap-1.5 px-2 sm:px-3 py-1 rounded-full text-[11px] sm:text-xs font-bold bg-amber-50 text-amber-700 border border-amber-100">
                      <CheckCircle2 className="h-3 w-3" />
                      Petugas: {activeNurse}
                      {!lockedNurse && (
                      <button
                        onClick={() => {
                          setActiveNurse('');
                          sessionStorage.removeItem('unit_nurse_name');
                        }}
                        className="ml-1 text-[10px] text-amber-500 hover:text-amber-700 font-extrabold underline cursor-pointer"
                      >
                        (Ganti)
                      </button>
                      )}
                    </span>
                  </div>
                    <button
                      onClick={() => fetchDashboardData(hospitalId)}
                      disabled={loadingData}
                      className="inline-flex md:hidden h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-white hover:bg-slate-50 border border-slate-200 text-slate-500 transition shadow-sm cursor-pointer disabled:opacity-50"
                      title="Refresh Data"
                    >
                      <RefreshCw className={`h-4 w-4 ${loadingData ? 'animate-spin' : ''}`} />
                    </button>
                  </div>
                  <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-tight mt-2">
                    {hospitalName}
                  </h1>
                  <p className="text-sm text-slate-500 mt-1 font-medium">
                    Monitoring stok linen khusus ruangan {selectedRoom.room_name}.
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    onClick={handleResetRoom}
                    className="inline-flex items-center justify-center gap-1.5 px-4 py-2 bg-white hover:bg-slate-50 border border-slate-200 text-slate-700 rounded-xl text-xs font-bold shadow-sm transition active:scale-95 cursor-pointer"
                  >
                    <ArrowLeft className="h-3.5 w-3.5" />
                    Ganti Ruangan
                  </button>

                  <button
                    onClick={() => {
                      setShowTransferModal(true);
                      setTransferTab('form');
                      setTransferSourceId('');
                      setTransferQuantities({});
                      setTransferNotes('');
                    }}
                    className="inline-flex items-center justify-center gap-1.5 px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-bold shadow-sm transition active:scale-95 cursor-pointer"
                  >
                    <Layers className="h-3.5 w-3.5" />
                    Ambil Linen dari Transit
                  </button>
                  <button
                      onClick={() => fetchDashboardData(hospitalId)}
                      disabled={loadingData}
                      className="hidden md:inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-white hover:bg-slate-50 border border-slate-200 text-slate-500 transition shadow-sm cursor-pointer disabled:opacity-50"
                      title="Refresh Data"
                    >
                      <RefreshCw className={`h-4 w-4 ${loadingData ? 'animate-spin' : ''}`} />
                    </button>
                </div>
              </div>

              {/* Metrics cards for selected room */}
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-6">

                {/* Metric 1: Total Linen Types */}
                <div className="relative overflow-hidden p-4 sm:p-5 rounded-2xl bg-gradient-to-br from-slate-800 to-slate-950 text-white shadow-sm border border-slate-700/25">
                  <div className="absolute top-0 right-0 w-16 h-16 sm:w-24 sm:h-24 bg-white/10 rounded-full translate-x-8 -translate-y-8 sm:translate-x-10 sm:-translate-y-10 pointer-events-none" />
                  <div className="flex items-center gap-1 sm:gap-1.5">
                    <div className="p-1 bg-white/10 text-white border border-white/20 rounded-md sm:rounded-lg">
                      <Database className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
                    </div>
                    <span className="text-[10px] sm:text-xs font-bold tracking-wider sm:tracking-widest uppercase text-white/90">JENIS LINEN</span>
                  </div>
                  <h3 className="text-2xl font-black mt-1 sm:mt-2">
                    {loadingData ? '...' : formatNumber(totalLinenTypes)}
                  </h3>
                  <p className="text-[10px] sm:text-xs text-white/60 font-semibold mt-0.5">aktif di ruangan ini</p>
                </div>

                {/* Metric 2: Total Lemari */}
                <div className="relative overflow-hidden p-4 sm:p-5 rounded-2xl bg-gradient-to-br from-blue-600 to-indigo-700 text-white shadow-sm border border-blue-500/25">
                  <div className="absolute top-0 right-0 w-16 h-16 sm:w-24 sm:h-24 bg-white/10 rounded-full translate-x-8 -translate-y-8 sm:translate-x-10 sm:-translate-y-10 pointer-events-none" />
                  <div className="flex items-center gap-1 sm:gap-1.5">
                    <div className="p-1 bg-white/10 text-white border border-white/20 rounded-md sm:rounded-lg">
                      <Building className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
                    </div>
                    <span className="text-[10px] sm:text-xs font-bold tracking-wider sm:tracking-widest uppercase text-white/90">STOK LEMARI</span>
                  </div>
                  <h3 className="text-2xl font-black mt-1 sm:mt-2">
                    {loadingData ? '...' : formatNumber(totalLemariStock)}
                  </h3>
                  <p className="text-[10px] sm:text-xs text-white/60 font-semibold mt-0.5">tersedia di lemari</p>
                </div>

                {/* Metric 3: Total Terpakai */}
                <div className="relative overflow-hidden p-4 sm:p-5 rounded-2xl bg-gradient-to-br from-amber-500 to-orange-600 text-white shadow-sm border border-amber-500/25">
                  <div className="absolute top-0 right-0 w-16 h-16 sm:w-24 sm:h-24 bg-white/10 rounded-full translate-x-8 -translate-y-8 sm:translate-x-10 sm:-translate-y-10 pointer-events-none" />
                  <div className="flex items-center gap-1 sm:gap-1.5">
                    <div className="p-1 bg-white/10 text-white border border-white/20 rounded-md sm:rounded-lg">
                      <CheckCircle2 className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
                    </div>
                    <span className="text-[10px] sm:text-xs font-bold tracking-wider sm:tracking-widest uppercase text-white/90">TERPAKAI</span>
                  </div>
                  <h3 className="text-2xl font-black mt-1 sm:mt-2">
                    {loadingData ? '...' : formatNumber(totalTerpakaiStock)}
                  </h3>
                  <p className="text-[10px] sm:text-xs text-white/60 font-semibold mt-0.5">sedang digunakan unit</p>
                </div>

                {/* Metric 4: Dirty Utility */}
                <div className="relative overflow-hidden p-4 sm:p-5 rounded-2xl bg-gradient-to-br from-rose-600 to-red-700 text-white shadow-sm border border-rose-500/25">
                  <div className="absolute top-0 right-0 w-16 h-16 sm:w-24 sm:h-24 bg-white/10 rounded-full translate-x-8 -translate-y-8 sm:translate-x-10 sm:-translate-y-10 pointer-events-none" />
                  <div className="flex items-center gap-1 sm:gap-1.5">
                    <div className="p-1 bg-white/10 text-white border border-white/20 rounded-md sm:rounded-lg">
                      <AlertTriangle className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
                    </div>
                    <span className="text-[10px] sm:text-xs font-bold tracking-wider sm:tracking-widest uppercase text-white/90">DIRTY UTILITY</span>
                  </div>
                  <h3 className="text-2xl font-black mt-1 sm:mt-2">
                    {loadingData ? '...' : formatNumber(totalDirtyStock)}
                  </h3>
                  <p className="text-[10px] sm:text-xs text-white/60 font-semibold mt-0.5">kotor siap dicuci</p>
                </div>
              </div>

              {/* Info Notice Banner */}
              <div className="p-4 rounded-2xl bg-amber-50 border border-amber-100 text-amber-800 text-xs sm:text-sm font-medium flex items-start gap-3 shadow-sm">
                <AlertTriangle className="h-5 w-5 text-amber-500 flex-shrink-0 mt-0.5" />
                <div>
                  <span className="font-bold">Pemberitahuan:</span> Jika ada perubahan berupa penambahan atau pengurangan stok di lemari unit, silakan hubungi admin / Tim Linen RS.
                </div>
              </div>

              {/* Table section */}
              <section className="rounded-3xl border border-slate-200 bg-white shadow-sm overflow-hidden">

                {/* Filters */}
                <div className="px-6 py-5 border-b border-slate-100 space-y-4">
                  <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">

                    <div className="flex items-center gap-2">
                      <Database className="h-5 w-5 text-teal-600" />
                      <h2 className="text-sm md:text-base font-bold text-slate-800">
                        Status Inventaris Linen Ruangan
                      </h2>
                    </div>

                    <div className="flex items-center gap-3">
                      {/* Search box */}
                      <div className="relative w-full sm:w-80 md:w-96">
                        <input
                          type="text"
                          value={searchTerm}
                          onChange={(e) => setSearchTerm(e.target.value)}
                          placeholder="Cari linen..."
                          className="block w-full pl-9 pr-4 py-2 bg-slate-50 hover:bg-slate-100/50 border border-slate-200 rounded-xl text-slate-800 font-semibold focus:outline-none focus:ring-4 focus:ring-teal-500/5 focus:border-teal-500 transition-all text-xs"
                        />
                        <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-slate-400">
                          <Search className="h-3.5 w-3.5" />
                        </div>
                      </div>
                    </div>

                  </div>
                </div>

                {/* Table Content */}
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-sm md:text-base border-collapse text-slate-600">
                    <thead>
                      <tr className="bg-slate-50/50 text-slate-400 font-semibold uppercase tracking-wider text-xs md:text-sm border-b border-slate-100">
                        <th className="py-4 px-6 text-center">No</th>
                        <th className="py-4 px-6">Nama Linen</th>
                        <th className="py-4 px-6 text-center">Kepemilikan</th>
                        <th className="py-4 px-6 text-center">Stok Awal Ruangan</th>
                        <th className="py-4 px-6 text-center">Terpakai</th>
                        <th className="py-4 px-6 text-center">Dirty Utility</th>
                        <th className="py-4 px-6 text-center">Lemari Bersih ({selectedRoom.room_name})</th>
                        <th className="py-4 px-6 text-center">Cuci IKM</th>
                        <th className="py-4 px-6 text-center">Kurang Kirim IKM</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {loadingData ? (
                        <tr>
                          <td colSpan="9" className="py-12 text-center text-slate-400 text-sm font-semibold">
                            <RefreshCw className="h-6 w-6 animate-spin mx-auto text-teal-500 mb-2" />
                            Memuat data inventaris...
                          </td>
                        </tr>
                      ) : filteredLinens.length === 0 ? (
                        <tr>
                          <td colSpan="9" className="py-12 text-center text-slate-400 text-sm font-semibold">
                            Tidak ada data linen di ruangan ini.
                          </td>
                        </tr>
                      ) : (
                        filteredLinens.map((item, index) => {
                          // Resolve Terpakai, Dirty, and Lemari for selected room
                          const roomRecord = dashboardData?.roomLinens?.find(
                            rl => rl.hospital_linen_id === item.id && rl.room_id.toString() === selectedRoom.id.toString()
                          );
                          const totalKurang = parseInt(roomRecord?.qty_kurang || 0);
                          const hasShortage = totalKurang > 0;

                          const stokAwalRuangan = parseInt(roomRecord?.stock_in_rs || 0);
                          const terpakai = parseInt(roomRecord?.qty_terpakai || 0);
                          const dirty = parseInt(roomRecord?.qty_dirty || 0);
                          const cuci = parseInt(roomRecord?.qty_cuci || 0);
                          const lemari = Math.max(0, stokAwalRuangan - terpakai - dirty - cuci - totalKurang);

                          return (
                            <tr
                              key={item.id}
                              onClick={() => setSelectedLinenDetail(item)}
                              className="hover:bg-slate-50/60 transition-colors cursor-pointer"
                              title="Klik untuk melihat rincian kurang kirim"
                            >
                              <td className="py-4 px-6 font-medium text-slate-400 text-sm md:text-base text-center">
                                {index + 1}
                              </td>
                              <td className="py-4 px-6 font-semibold text-slate-800 text-sm md:text-base">
                                {getLinenDisplayName(item)}
                              </td>
                              <td className="py-4 px-6 text-center">
                                <span className={`inline-flex items-center px-3 py-1 rounded-full text-xs font-semibold ${item.ownership_type === 'SEWA'
                                  ? 'bg-sky-50 text-sky-700 border border-sky-100'
                                  : 'bg-indigo-50 text-indigo-700 border border-indigo-100'
                                  }`}>
                                  {item.ownership_type === 'SEWA' ? 'Sewa' : 'Milik RS'}
                                </span>
                              </td>
                              <td className="py-4 px-6 text-center text-slate-650 font-semibold text-sm md:text-base">
                                {formatNumber(stokAwalRuangan)}
                              </td>

                              {/* Terpakai Column (Editable) */}
                              <td
                                className="py-4 px-6 text-center"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  if (!activeNurse.trim()) {
                                    alert("Silakan masukkan Nama Petugas / Perawat RS terlebih dahulu pada kolom di atas sebelum melakukan pembaruan.");
                                    const inputElem = document.getElementById("nurse-name-input");
                                    if (inputElem) {
                                      inputElem.focus();
                                      inputElem.scrollIntoView({ behavior: 'smooth', block: 'center' });
                                    }
                                    return;
                                  }
                                  setSelectedUpdateLinen(item);
                                  setUpdateTarget('terpakai');
                                  setUpdateMode('out');
                                  setUpdateValue('1'); // Default to +1 for quick use
                                  setShowUpdateModal(true);
                                }}
                              >
                                <span className="inline-flex items-center gap-1 font-bold text-teal-600 hover:bg-slate-100 px-2 py-1 rounded-lg cursor-pointer border border-dashed border-teal-200">
                                  {formatNumber(terpakai)}
                                  <svg className="w-3.5 h-3.5 text-teal-400 opacity-60" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                                    <path strokeLinecap="round" strokeLinejoin="round" d="M15.232 5.232l3.536 3.536m-2.036-5.036a2.5 2.5 0 113.536 3.536L6.5 21.036H3v-3.572L16.732 3.732z" />
                                  </svg>
                                </span>
                              </td>

                              {/* Dirty Utility Column (Read-only for Unit Staff) */}
                              <td className="py-4 px-6 text-center">
                                <span className="inline-flex items-center gap-1 font-bold text-slate-650">
                                  {formatNumber(dirty)}
                                </span>
                              </td>

                              {/* Lemari Column */}
                              <td className="py-4 px-6 text-center text-slate-700 font-semibold text-sm md:text-base">
                                {formatNumber(lemari)}
                              </td>

                              {/* Cuci Column */}
                              <td className="py-4 px-6 text-center text-slate-650 font-medium text-sm md:text-base">
                                {formatNumber(cuci)}
                              </td>

                              {/* Kurang Kirim Column */}
                              <td className="py-4 px-6 text-center">
                                <span className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-sm md:text-base font-bold ${hasShortage
                                  ? 'bg-rose-50 text-rose-700 border border-rose-100'
                                  : 'bg-slate-50 text-slate-400 border border-slate-100'
                                  }`}>
                                  {formatNumber(totalKurang)}
                                  {hasShortage && <AlertTriangle className="h-4 w-4 text-rose-500" />}
                                </span>
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              </section>
            </div>
          )}
        </div>
      </main>

      {/* Details Modal */}
      {selectedLinenDetail && (
        <ModalPortal><div className="fixed inset-0 bg-slate-950/60 backdrop-blur-sm z-[9999] overscroll-contain flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-5xl w-full shadow-2xl overflow-hidden border border-slate-100 flex flex-col max-h-[85vh] animate-[fadeIn_0.2s_ease-out]">

            {/* Modal Header */}
            <div className="p-6 bg-gradient-to-br from-[#126776] to-[#1ea59e] text-white flex justify-between items-start relative">
              <div className="absolute top-0 right-0 w-32 h-32 bg-white/5 rounded-full blur-2xl -translate-y-6 translate-x-6 pointer-events-none" />
              <div>
                <span className="text-xs font-semibold tracking-widest uppercase bg-white/15 px-3 py-1 rounded-full border border-white/10">
                  Rincian Kurang Kirim Linen
                </span>
                <h3 className="text-xl font-bold mt-3 tracking-tight">
                  {getLinenDisplayName(selectedLinenDetail)}
                </h3>
                <p className="text-sm text-white/80 font-semibold mt-1">
                  Kepemilikan: {selectedLinenDetail.ownership_type === 'SEWA' ? 'Sewa' : 'Milik RS'} ({selectedLinenDetail.unit || 'Pcs'})
                </p>
              </div>
              <button
                onClick={() => setSelectedLinenDetail(null)}
                className="p-1 rounded-xl text-white/80 hover:text-white hover:bg-white/10 transition cursor-pointer"
              >
                <svg className="h-6 w-6" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            </div>

            {/* Modal Body */}
            <div className="p-6 overflow-y-auto space-y-6">

              {/* Summary card */}
              <div className="bg-rose-500/[0.04] p-5 rounded-2xl border border-rose-100 flex flex-col items-center justify-center text-center">
                <AlertTriangle className="h-7 w-7 text-rose-500 mb-1" />
                <span className="text-xs font-bold text-rose-700 uppercase tracking-wider">Total Kurang Kirim Saat Ini</span>
                <span className="text-2xl font-extrabold text-rose-700 mt-1">
                  {formatNumber(selectedLinenDetail.total_kurang)}
                </span>
              </div>

              {/* Breadcrumb Navigation Tabs */}
              <nav className="flex items-center gap-2 px-1 text-xs font-bold text-slate-400 select-none pb-2 border-b border-slate-100">
                <button
                  type="button"
                  onClick={() => setDetailModalTab('shortage')}
                  className={`transition-colors cursor-pointer pb-1 ${detailModalTab === 'shortage'
                      ? 'text-teal-600 font-extrabold border-b-2 border-teal-500'
                      : 'hover:text-slate-600'
                    }`}
                >
                  Riwayat & Catatan Kurang Kirim
                </button>
                <span className="pb-1">/</span>
                <button
                  type="button"
                  onClick={() => setDetailModalTab('activity')}
                  className={`transition-colors cursor-pointer pb-1 ${detailModalTab === 'activity'
                      ? 'text-teal-600 font-extrabold border-b-2 border-teal-500'
                      : 'hover:text-slate-600'
                    }`}
                >
                  Riwayat Aktivitas Pemakaian Unit
                </button>
              </nav>

              {detailModalTab === 'shortage' ? (
                /* Riwayat & Catatan Kurang Kirim Section */
                <div className="space-y-3 animate-[fadeIn_0.2s_ease-out]">
                  <h4 className="text-sm font-semibold text-slate-500 uppercase tracking-widest flex items-center gap-1.5">
                    <Layers className="h-4 w-4 text-slate-400" />
                    Riwayat & Catatan Kurang Kirim
                  </h4>

                  {dashboardData?.history?.filter(h => h.hospital_linen_id === selectedLinenDetail.id).length > 0 ? (
                    <div className="border border-slate-150 rounded-2xl overflow-x-auto shadow-sm">
                      <table className="w-full text-left text-xs border-collapse min-w-[650px]">
                        <thead>
                          <tr className="bg-slate-50 text-slate-400 font-semibold uppercase tracking-wider text-[10px] border-b border-slate-155">
                            <th className="py-2.5 px-3 text-center">Tanggal</th>
                            <th className="py-2.5 px-3">No. Formulir</th>
                            <th className="py-2.5 px-3">Ruangan</th>
                            <th className="py-2.5 px-3 text-center">Kotor</th>
                            <th className="py-2.5 px-3 text-center">Bersih</th>
                            <th className="py-2.5 px-3 text-center">Selisih</th>
                            <th className="py-2.5 px-3">Keterangan</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 text-slate-700">
                          {dashboardData.history
                            .filter(h => h.hospital_linen_id === selectedLinenDetail.id)
                            .map((h, i) => (
                              <tr key={i} className="hover:bg-slate-50/50 transition-colors">
                                <td className="py-2.5 px-3 font-medium text-slate-550 text-center whitespace-nowrap">
                                  {formatDate(h.delivery_date || h.pickup_date)}
                                </td>
                                <td className="py-2.5 px-3 font-semibold text-slate-800">
                                  {h.form_number}
                                </td>
                                <td className="py-2.5 px-3 font-semibold text-teal-700 whitespace-nowrap">
                                  {h.room_name || '—'}
                                </td>
                                <td className="py-2.5 px-3 text-center font-medium text-slate-650">
                                  {formatNumber(h.qty_kotor)}
                                </td>
                                <td className="py-2.5 px-3 text-center font-medium text-slate-650">
                                  {formatNumber(h.qty_bersih)}
                                </td>
                                <td className="py-2.5 px-3 text-center font-bold text-rose-600">
                                  {formatNumber(h.qty_kurang)}
                                </td>
                                <td className="py-2.5 px-3 text-slate-500 italic max-w-[150px] truncate" title={h.notes || ''}>
                                  {h.notes || '—'}
                                </td>
                              </tr>
                            ))
                          }
                        </tbody>
                      </table>
                    </div>
                  ) : (
                    <div className="py-10 text-center text-slate-400 bg-slate-50 border border-dashed border-slate-200 rounded-2xl text-xs font-semibold">
                      Tidak ada riwayat kekurangan kirim untuk linen ini.
                    </div>
                  )}
                </div>
              ) : (
                /* Riwayat Aktivitas Pemakaian Unit Section */
                <div className="space-y-3 animate-[fadeIn_0.2s_ease-out]">
                  <h4 className="text-sm font-semibold text-slate-500 uppercase tracking-widest flex items-center gap-1.5">
                    <Database className="h-4 w-4 text-slate-400" />
                    Riwayat Aktivitas Pemakaian Unit
                  </h4>

                  {loadingLogs ? (
                    <div className="py-6 text-center text-slate-400 text-xs font-semibold">
                      <RefreshCw className="h-4 w-4 animate-spin text-teal-600 inline-block mr-2" />
                      Memuat log aktivitas...
                    </div>
                  ) : linenLogs.length > 0 ? (
                    <div className="border border-slate-150 rounded-2xl overflow-x-auto shadow-sm">
                      <table className="w-full text-left text-xs border-collapse min-w-[650px]">
                        <thead>
                          <tr className="bg-slate-50 text-slate-400 font-semibold uppercase tracking-wider text-[10px] border-b border-slate-155">
                            <th className="py-2.5 px-3 text-center">Waktu</th>
                            <th className="py-2.5 px-3">Petugas</th>
                            <th className="py-2.5 px-3 text-center">Aktivitas</th>
                            <th className="py-2.5 px-3 text-center">Sebelum</th>
                            <th className="py-2.5 px-3 text-center">Sesudah</th>
                            <th className="py-2.5 px-3 text-center">Selisih</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 text-slate-700">
                          {linenLogs.map((log) => {
                            const diff = parseInt(log.new_value || 0) - parseInt(log.old_value || 0);
                            const formattedDiff = diff > 0 ? `+${diff}` : diff;
                            const diffColor = diff > 0 ? 'text-emerald-600' : diff < 0 ? 'text-rose-600' : 'text-slate-500';

                            return (
                              <tr key={log.id} className="hover:bg-slate-50/50 transition-colors">
                                <td className="py-2.5 px-3 font-medium text-slate-550 text-center whitespace-nowrap">
                                  {new Date(log.created_at).toLocaleString('id-ID', {
                                    day: 'numeric',
                                    month: 'short',
                                    hour: '2-digit',
                                    minute: '2-digit'
                                  })}
                                </td>
                                <td className="py-2.5 px-3 font-bold text-slate-800">
                                  {log.nurse_name}
                                </td>
                                <td className="py-2.5 px-3 text-center">
                                  <span className={`inline-block px-1.5 py-0.5 rounded font-extrabold text-[9px] uppercase border ${log.action_type.startsWith('PICKUP_')
                                      ? 'bg-amber-50 text-amber-700 border-amber-100'
                                      : log.action_type.endsWith('_DIRTY') || log.action_type === 'UPDATE_DIRTY'
                                      ? 'bg-rose-50 text-rose-700 border-rose-100'
                                      : 'bg-teal-50 text-teal-700 border-teal-100'
                                    }`}>
                                    {LOG_ACTION_LABELS[log.action_type] || log.action_type}
                                  </span>
                                </td>
                                <td className="py-2.5 px-3 text-center font-semibold text-slate-650">
                                  {formatNumber(log.old_value)}
                                </td>
                                <td className="py-2.5 px-3 text-center font-semibold text-slate-650">
                                  {formatNumber(log.new_value)}
                                </td>
                                <td className={`py-2.5 px-3 text-center font-extrabold ${diffColor}`}>
                                  {formattedDiff}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  ) : (
                    <div className="py-6 text-center text-slate-400 bg-slate-50 border border-dashed border-slate-200 rounded-2xl text-xs font-semibold">
                      Belum ada log aktivitas untuk pemakaian linen ini.
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Modal Footer */}
            <div className="p-4 bg-slate-50 border-t border-slate-100 flex justify-end">
              <button
                onClick={() => setSelectedLinenDetail(null)}
                className="px-6 py-2.5 bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 rounded-xl text-sm font-bold transition shadow-sm active:scale-95 cursor-pointer"
              >
                Tutup
              </button>
            </div>

          </div>
        </div></ModalPortal>
      )}

      {/* Smart Terpakai Update Modal */}
      {showUpdateModal && selectedUpdateLinen && (() => {
        const roomRecord = dashboardData?.roomLinens?.find(
          rl => rl.hospital_linen_id === selectedUpdateLinen.id && rl.room_id.toString() === selectedRoom?.id?.toString()
        );
        const currentStokAwal = roomRecord ? parseInt(roomRecord.stock_in_rs || 0) : 0;
        const currentTerpakai = roomRecord ? parseInt(roomRecord.qty_terpakai || 0) : 0;
        const currentDirty = roomRecord ? parseInt(roomRecord.qty_dirty || 0) : 0;
        const currentLemari = Math.max(0, currentStokAwal - currentTerpakai - currentDirty);

        const numericVal = parseInt(updateValue || 0);
        let previewTerpakai = currentTerpakai;
        let previewDirty = currentDirty;

        if (updateTarget === 'terpakai') {
          if (updateMode === 'out') {
            previewTerpakai = currentTerpakai + numericVal;
          } else if (updateMode === 'in') {
            previewTerpakai = Math.max(0, currentTerpakai - numericVal);
          } else {
            previewTerpakai = numericVal;
          }
        } else {
          if (updateMode === 'out') {
            previewDirty = currentDirty + numericVal;
          } else if (updateMode === 'in') {
            previewDirty = Math.max(0, currentDirty - numericVal);
          } else {
            previewDirty = numericVal;
          }
        }

        const previewLemari = Math.max(0, currentStokAwal - previewTerpakai - previewDirty);

        let isValid = true;
        let errorMessage = '';

        if (updateTarget === 'terpakai') {
          isValid = previewTerpakai >= 0 && previewTerpakai + currentDirty <= currentStokAwal;
          if (updateMode === 'out' && numericVal > currentLemari) {
            isValid = false;
            errorMessage = 'Jumlah yang diambil melebihi stok Lemari Bersih!';
          } else if (updateMode === 'in' && numericVal > currentTerpakai) {
            isValid = false;
            errorMessage = 'Jumlah yang dimasukkan melebihi stok Terpakai!';
          } else if (previewTerpakai < 0) {
            isValid = false;
            errorMessage = 'Jumlah terpakai tidak boleh kurang dari 0!';
          } else if (previewTerpakai + currentDirty > currentStokAwal) {
            isValid = false;
            errorMessage = 'Jumlah terpakai + kotor melebihi Stok Awal Ruangan!';
          }
        } else {
          isValid = previewDirty >= 0 && previewDirty + currentTerpakai <= currentStokAwal;
          if (updateMode === 'out' && numericVal > currentLemari) {
            isValid = false;
            errorMessage = 'Jumlah kotor melebihi stok Lemari Bersih!';
          } else if (updateMode === 'in' && numericVal > currentDirty) {
            isValid = false;
            errorMessage = 'Jumlah yang dikurangi melebihi stok Dirty Utility!';
          } else if (previewDirty < 0) {
            isValid = false;
            errorMessage = 'Jumlah kotor tidak boleh kurang dari 0!';
          } else if (previewDirty + currentTerpakai > currentStokAwal) {
            isValid = false;
            errorMessage = 'Jumlah terpakai + kotor melebihi Stok Awal Ruangan!';
          }
        }

        const isDirtyTarget = updateTarget === 'dirty';

        return (
          <ModalPortal><div className="fixed inset-0 bg-slate-950/60 backdrop-blur-sm z-[9999] overscroll-contain flex items-center justify-center p-4">
            <div className="bg-white rounded-3xl max-w-md w-full shadow-2xl overflow-hidden border border-slate-100 flex flex-col animate-[fadeIn_0.2s_ease-out]">

              {/* Header */}
              <div className={`p-5 bg-gradient-to-br ${isDirtyTarget ? 'from-rose-600 to-red-700' : 'from-[#126776] to-[#1ea59e]'} text-white flex justify-between items-center`}>
                <div>
                  <span className="text-[10px] font-bold tracking-widest uppercase bg-white/15 px-2.5 py-0.5 rounded-full border border-white/10">
                    Pembaruan Stok {isDirtyTarget ? 'Dirty Utility' : 'Terpakai'}
                  </span>
                  <h3 className="text-base font-bold mt-1 tracking-tight">
                    {getLinenDisplayName(selectedUpdateLinen)}
                  </h3>
                </div>
                <button
                  onClick={() => {
                    setShowUpdateModal(false);
                    setSelectedUpdateLinen(null);
                    setUpdateValue('');
                  }}
                  className="p-1 rounded-xl text-white/80 hover:text-white hover:bg-white/10 transition cursor-pointer"
                >
                  <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                  </svg>
                </button>
              </div>

              {/* Body */}
              <div className="p-5 space-y-4">

                {/* Info Box */}
                <div className="grid grid-cols-4 gap-2 p-3 bg-slate-50 border border-slate-100 rounded-2xl text-center">
                  <div>
                    <span className="text-[9px] font-bold text-slate-400 uppercase tracking-wider block">Stok Awal</span>
                    <span className="text-xs font-extrabold text-slate-700 mt-0.5 block">{currentStokAwal} Pcs</span>
                  </div>
                  <div>
                    <span className="text-[9px] font-bold text-slate-400 uppercase tracking-wider block">Terpakai</span>
                    <span className="text-xs font-extrabold text-slate-700 mt-0.5 block">{currentTerpakai} Pcs</span>
                  </div>
                  <div>
                    <span className="text-[9px] font-bold text-slate-400 uppercase tracking-wider block">Kotor</span>
                    <span className="text-xs font-extrabold text-slate-700 mt-0.5 block">{currentDirty} Pcs</span>
                  </div>
                  <div>
                    <span className="text-[9px] font-bold text-slate-400 uppercase tracking-wider block">Lemari</span>
                    <span className="text-xs font-extrabold text-slate-700 mt-0.5 block">{currentLemari} Pcs</span>
                  </div>
                </div>

                {/* Tabs */}
                <div className="flex bg-slate-100 rounded-xl p-1 gap-1 border border-slate-200 shadow-inner">
                  <button
                    type="button"
                    onClick={() => {
                      setUpdateMode('out');
                      setUpdateValue('1');
                    }}
                    className={`flex-1 py-1.5 text-xs font-bold rounded-lg transition-all cursor-pointer border ${updateMode === 'out'
                        ? 'bg-white text-black shadow-sm font-extrabold border-slate-250'
                        : 'text-slate-800 hover:text-black font-extrabold border-transparent hover:bg-white/40'
                      }`}
                  >
                    {isDirtyTarget ? 'Kotor (+)' : 'Keluar (-)'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setUpdateMode('in');
                      setUpdateValue('1');
                    }}
                    className={`flex-1 py-1.5 text-xs font-bold rounded-lg transition-all cursor-pointer border ${updateMode === 'in'
                        ? 'bg-white text-black shadow-sm font-extrabold border-slate-250'
                        : 'text-slate-800 hover:text-black font-extrabold border-transparent hover:bg-white/40'
                      }`}
                  >
                    {isDirtyTarget ? 'Kurang (-)' : 'Masuk (+)'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setUpdateMode('override');
                      setUpdateValue(isDirtyTarget ? currentDirty.toString() : currentTerpakai.toString());
                    }}
                    className={`flex-1 py-1.5 text-xs font-bold rounded-lg transition-all cursor-pointer border ${updateMode === 'override'
                        ? 'bg-white text-black shadow-sm font-extrabold border-slate-250'
                        : 'text-slate-800 hover:text-black font-extrabold border-transparent hover:bg-white/40'
                      }`}
                  >
                    Ubah Total
                  </button>
                </div>

                {/* Input Fields */}
                <div className="space-y-1">
                  <label className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">
                    {updateTarget === 'terpakai' ? (
                      <>
                        {updateMode === 'out' && 'Jumlah linen yang dikeluarkan (diambil dari lemari)'}
                        {updateMode === 'in' && 'Jumlah linen yang dimasukkan (dikembalikan ke lemari)'}
                        {updateMode === 'override' && 'Ubah total terpakai menjadi'}
                      </>
                    ) : (
                      <>
                        {updateMode === 'out' && 'Jumlah linen kotor (diambil dari lemari)'}
                        {updateMode === 'in' && 'Jumlah linen yang dikurangi dari kantong kotor'}
                        {updateMode === 'override' && 'Ubah total kotor (dirty utility) menjadi'}
                      </>
                    )}
                  </label>
                  <input
                    type="number"
                    min="0"
                    value={updateValue}
                    onChange={(e) => setUpdateValue(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-350 rounded-xl text-sm font-bold focus:outline-none focus:ring-2 focus:ring-teal-500/25 focus:border-teal-500 text-slate-900 placeholder-slate-400"
                    placeholder="Masukkan jumlah..."
                    autoFocus
                  />
                </div>

                {/* Preview Calculation */}
                <div className={`p-3 rounded-2xl border text-xs font-semibold ${isValid ? 'bg-teal-50 border-teal-100 text-teal-800' : 'bg-rose-50 border-rose-100 text-rose-800'}`}>
                  <div className="flex items-center gap-1.5">
                    <AlertTriangle className={`h-4 w-4 ${isValid ? 'text-teal-600' : 'text-rose-500'}`} />
                    <span>Pratinjau Hasil Pembaruan:</span>
                  </div>
                  <div className="mt-1.5 space-y-1 pl-5 text-[11px] font-medium text-slate-650">
                    <div>
                      {isDirtyTarget ? (
                        <>
                          Dirty Utility Baru: {updateMode === 'out' && `${currentDirty} + ${numericVal} = ${previewDirty} Pcs`}
                          {updateMode === 'in' && `${currentDirty} - ${numericVal} = ${previewDirty} Pcs`}
                          {updateMode === 'override' && `${previewDirty} Pcs`}
                        </>
                      ) : (
                        <>
                          Terpakai Baru: {updateMode === 'out' && `${currentTerpakai} + ${numericVal} = ${previewTerpakai} Pcs`}
                          {updateMode === 'in' && `${currentTerpakai} - ${numericVal} = ${previewTerpakai} Pcs`}
                          {updateMode === 'override' && `${previewTerpakai} Pcs`}
                        </>
                      )}
                    </div>
                    <div>
                      Lemari Baru: {currentStokAwal} - {previewTerpakai} - {previewDirty} = {previewLemari} Pcs
                    </div>
                    {!isValid && (
                      <div className="text-rose-600 font-bold mt-1">
                        * {errorMessage || 'Jumlah input tidak valid!'}
                      </div>
                    )}
                  </div>
                </div>

              </div>

              {/* Footer */}
              <div className="p-4 bg-slate-50 border-t border-slate-150 flex items-center justify-end gap-2.5">
                <button
                  type="button"
                  onClick={() => {
                    setShowUpdateModal(false);
                    setSelectedUpdateLinen(null);
                    setUpdateValue('');
                  }}
                  className="px-4 py-2 border border-slate-400 text-slate-800 hover:text-black hover:border-slate-500 bg-white hover:bg-slate-50 active:scale-95 text-xs font-bold rounded-xl transition cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="button"
                  onClick={handleSaveModalTerpakai}
                  disabled={updating || !isValid}
                  className="px-4 py-2 bg-teal-600 hover:bg-teal-700 active:scale-95 text-white disabled:opacity-50 text-xs font-bold rounded-xl transition cursor-pointer shadow-sm"
                >
                  {updating ? 'Menyimpan...' : 'Simpan Perubahan'}
                </button>
              </div>

            </div>
          </div></ModalPortal>
        );
      })()}

      {/* Linen Transit Transfer Modal */}
      {showTransferModal && (
        <ModalPortal><div className="fixed inset-0 z-[9999] overscroll-contain flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm animate-[fadeIn_0.2s_ease-out]">
          <div className="bg-white rounded-3xl shadow-2xl border border-slate-100 max-w-5xl w-full flex flex-col max-h-[85vh] overflow-hidden">
            {/* Header */}
            <div className="px-6 py-5 border-b border-slate-100 flex items-center justify-between">
              <div>
                <h3 className="text-lg font-extrabold text-slate-950 flex items-center gap-2">
                  <Layers className="h-5 w-5 text-indigo-600 animate-pulse" />
                  Ambil Linen dari Transit / Special Unit
                </h3>
                <p className="text-xs text-slate-500 mt-1">
                  Kelola stok linen bersih dari Special Unit ke ruangan Anda ({selectedRoom.room_name}).
                </p>
              </div>
              <button
                onClick={handleCloseTransferModal}
                className="p-1.5 hover:bg-slate-100 rounded-lg text-slate-400 hover:text-slate-600 transition cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {/* Tabs */}
            <div className="flex border-b border-slate-100 px-6 bg-slate-50/50">
              <button
                onClick={() => setTransferTab('form')}
                className={`py-3 px-4 font-bold text-xs border-b-2 transition-all cursor-pointer ${
                  transferTab === 'form' 
                    ? 'border-indigo-600 text-indigo-600' 
                    : 'border-transparent text-slate-500 hover:text-indigo-600'
                }`}
              >
                Form Ambil Linen
              </button>
              <button
                onClick={() => {
                  setTransferTab('history');
                  fetchTransferHistory();
                }}
                className={`py-3 px-4 font-bold text-xs border-b-2 transition-all cursor-pointer ${
                  transferTab === 'history' 
                    ? 'border-indigo-600 text-indigo-600' 
                    : 'border-transparent text-slate-500 hover:text-indigo-600'
                }`}
              >
                Riwayat Pengambilan
              </button>
            </div>

            {/* Tab: Form */}
            {transferTab === 'form' && (
              <>
                {/* Content */}
                <div className="flex-1 overflow-y-auto p-6 space-y-5">
                  {/* Source Room Dropdown */}
                  <div className="space-y-2">
                    <label className="block text-xs font-bold uppercase tracking-wider text-slate-500">
                      Pilih Ruangan Asal (Transit)
                    </label>
                    <select
                      value={transferSourceId}
                      onChange={(e) => {
                        setTransferSourceId(e.target.value);
                        setTransferQuantities({});
                      }}
                      className="block w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-slate-700 font-semibold focus:outline-none focus:ring-4 focus:ring-indigo-500/5 focus:border-indigo-500 transition-all text-sm cursor-pointer"
                    >
                      <option value="">-- Pilih Ruangan Asal --</option>
                      {dashboardData?.rooms
                        ?.filter(r => r.is_special_unit === 1 && r.id.toString() !== selectedRoom?.id?.toString())
                        ?.map(room => (
                          <option key={room.id} value={room.id.toString()}>
                            {room.room_name}
                          </option>
                        ))}
                    </select>
                  </div>

                  {/* Items List */}
                  {transferSourceId && (() => {
                    // Get all hospital linens and their available stock in the source room
                    const linensWithStock = (dashboardData?.linens || []).map(linen => {
                      const sourceRecord = dashboardData?.roomLinens?.find(
                        rl => rl.hospital_linen_id === linen.id && rl.room_id.toString() === transferSourceId.toString()
                      );
                      const stockInRs = sourceRecord ? parseInt(sourceRecord.stock_in_rs || 0) : 0;
                      const terpakai = sourceRecord ? parseInt(sourceRecord.qty_terpakai || 0) : 0;
                      const dirty = sourceRecord ? parseInt(sourceRecord.qty_dirty || 0) : 0;
                      const cuci = sourceRecord ? parseInt(sourceRecord.qty_cuci || 0) : 0;
                      const kurang = sourceRecord ? parseInt(sourceRecord.qty_kurang || 0) : 0;
                      const cleanStock = Math.max(0, stockInRs - terpakai - dirty - cuci - kurang);

                      return {
                        ...linen,
                        cleanStock
                      };
                    }).filter(linen => linen.cleanStock > 0);

                    if (linensWithStock.length === 0) {
                      return (
                        <div className="py-10 text-center text-slate-400 font-semibold border border-dashed border-slate-200 rounded-2xl bg-slate-50/50">
                          <Layers className="h-8 w-8 mx-auto text-slate-300 mb-2" />
                          Tidak ada stok linen bersih yang tersedia di ruangan transit ini.
                        </div>
                      );
                    }

                    return (
                      <div className="space-y-3">
                        <label className="block text-xs font-bold uppercase tracking-wider text-slate-500">
                          Daftar Linen Bersih Tersedia
                        </label>
                        <div className="border border-slate-100 rounded-2xl overflow-x-auto shadow-sm">
                          <table className="w-full min-w-[560px] text-left text-xs border-collapse">
                            <thead>
                              <tr className="bg-slate-50 border-b border-slate-100 text-slate-500 font-bold uppercase tracking-wider text-[10px]">
                                <th className="py-3 px-4">Nama Linen</th>
                                <th className="py-3 px-4 text-center">Stok Transit</th>
                                <th className="py-3 px-4 text-center w-28">Jumlah Ambil</th>
                              </tr>
                            </thead>
                            <tbody>
                              {linensWithStock.map(linen => {
                                const currentQty = transferQuantities[linen.id] || '';
                                return (
                                  <tr key={linen.id} className="border-b border-slate-50 hover:bg-slate-50/50 transition">
                                    <td className="py-3.5 px-4">
                                      <div className="font-bold text-slate-800">{getLinenDisplayName(linen)}</div>
                                      <div className="text-[10px] text-indigo-500 font-medium">Linen ID: {linen.id}</div>
                                    </td>
                                    <td className="py-3.5 px-4 text-center font-extrabold text-slate-900 text-sm">
                                      {linen.cleanStock} <span className="text-[10px] text-slate-400">Pcs</span>
                                    </td>
                                    <td className="py-3.5 px-4 text-center">
                                      <input
                                        type="number"
                                        min="0"
                                        max={linen.cleanStock}
                                        value={currentQty}
                                        placeholder="0"
                                        onChange={(e) => {
                                          const val = e.target.value === '' ? '' : Math.min(linen.cleanStock, Math.max(0, parseInt(e.target.value || 0)));
                                          setTransferQuantities(prev => ({
                                            ...prev,
                                            [linen.id]: val
                                          }));
                                        }}
                                        className="block w-full px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-center text-slate-800 font-bold text-sm focus:outline-none focus:ring-4 focus:ring-indigo-500/5 focus:border-indigo-500 transition-all"
                                      />
                                    </td>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    );
                  })()}

                  {/* Notes Input */}
                  {transferSourceId && (
                    <div className="space-y-2">
                      <label className="block text-xs font-bold uppercase tracking-wider text-slate-500">
                        Catatan Pengambilan (Opsional)
                      </label>
                      <textarea
                        rows="2"
                        value={transferNotes}
                        onChange={(e) => setTransferNotes(e.target.value)}
                        placeholder="Masukkan catatan tambahan jika diperlukan..."
                        className="block w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-slate-700 font-semibold focus:outline-none focus:ring-4 focus:ring-indigo-500/5 focus:border-indigo-500 transition-all text-xs"
                      />
                    </div>
                  )}
                </div>

                {/* Footer */}
                <div className="px-6 py-4 bg-slate-50 border-t border-slate-100 flex items-center justify-end gap-3">
                  <button
                    type="button"
                    onClick={handleCloseTransferModal}
                    className="px-4 py-2 bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 rounded-xl text-xs font-bold transition shadow-sm active:scale-95 cursor-pointer"
                  >
                    Batal
                  </button>
                  <button
                    type="button"
                    onClick={handleTransferLinen}
                    disabled={transferring || !transferSourceId || Object.values(transferQuantities).filter(Boolean).length === 0}
                    className="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white disabled:opacity-50 text-xs font-bold rounded-xl transition shadow-sm active:scale-95 cursor-pointer"
                  >
                    {transferring ? 'Memproses...' : 'Konfirmasi Ambil Linen'}
                  </button>
                </div>
              </>
            )}

            {/* Tab: History */}
            {transferTab === 'history' && (
              <>
                <div className="flex-1 overflow-y-auto p-6 space-y-4">
                  {loadingHistory ? (
                    <div className="flex flex-col items-center justify-center py-20 text-slate-400 font-semibold">
                      <RefreshCw className="h-8 w-8 animate-spin text-indigo-600 mb-3" />
                      Memuat riwayat transfer...
                    </div>
                  ) : transferHistory.length === 0 ? (
                    <div className="py-16 text-center text-slate-400 font-semibold border border-dashed border-slate-200 rounded-3xl bg-slate-50/50">
                      <Layers className="h-10 w-10 mx-auto text-slate-350 mb-3" />
                      Belum ada riwayat transaksi transfer untuk ruangan ini.
                    </div>
                  ) : (
                    <div className="border border-slate-100 rounded-2xl overflow-x-auto shadow-sm">
                      <table className="w-full min-w-[560px] text-left text-xs border-collapse">
                        <thead>
                          <tr className="bg-slate-50 border-b border-slate-100 text-slate-500 font-bold uppercase tracking-wider text-[10px]">
                            <th className="py-3 px-4">Tanggal & PIC</th>
                            <th className="py-3 px-4">Tipe / Ruangan</th>
                            <th className="py-3 px-4">Linen & Jumlah</th>
                            <th className="py-3 px-4 text-center">Aksi</th>
                          </tr>
                        </thead>
                        <tbody>
                          {transferHistory.map(history => {
                            const isDest = history.dest_room_id.toString() === selectedRoom.id.toString();
                            return (
                              <tr key={history.id} className="border-b border-slate-50 hover:bg-slate-50/50 transition">
                                <td className="py-3.5 px-4">
                                  <div className="font-bold text-slate-800">
                                    {new Date(history.transfer_date).toLocaleString('id-ID', {
                                      dateStyle: 'medium',
                                      timeStyle: 'short'
                                    })}
                                  </div>
                                  <div className="text-[10px] text-slate-400 font-semibold mt-0.5">Oleh: {history.pic_name}</div>
                                </td>
                                <td className="py-3.5 px-4">
                                  <span className={`inline-block px-1.5 py-0.5 rounded-full text-[9px] font-bold ${
                                    isDest ? 'bg-emerald-50 text-emerald-700 border border-emerald-100' : 'bg-rose-50 text-rose-700 border border-rose-100'
                                  }`}>
                                    {isDest ? 'Masuk (In)' : 'Keluar (Out)'}
                                  </span>
                                  <div className="text-[10px] font-bold text-slate-700 mt-1">
                                    {isDest ? `Asal: ${history.source_room_name}` : `Tujuan: ${history.dest_room_name}`}
                                  </div>
                                </td>
                                <td className="py-3.5 px-4">
                                  <div className="font-bold text-slate-800">{history.linen_name}</div>
                                  <div className="text-sm font-extrabold text-slate-900 mt-0.5">
                                    {history.qty} <span className="text-[10px] text-slate-400">Pcs</span>
                                  </div>
                                </td>
                                <td className="py-3.5 px-4 text-center">
                                  {isDest ? (
                                    <button
                                      onClick={() => {
                                        setConfirmCancelId(history.id);
                                      }}
                                      className="px-2.5 py-1.5 bg-rose-50 hover:bg-rose-100 border border-rose-100 hover:border-rose-200 text-rose-700 font-bold rounded-lg transition active:scale-95 cursor-pointer text-[10px] shadow-sm"
                                    >
                                      Batal Ambil
                                    </button>
                                  ) : (
                                    <span className="text-slate-400 font-semibold text-[10px]">—</span>
                                  )}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>

                {/* Footer */}
                <div className="px-6 py-4 bg-slate-50 border-t border-slate-100 flex items-center justify-end">
                  <button
                    type="button"
                    onClick={handleCloseTransferModal}
                    className="px-6 py-2.5 bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 rounded-xl text-sm font-bold transition shadow-sm active:scale-95 cursor-pointer"
                  >
                    Tutup
                  </button>
                </div>
              </>
            )}

          </div>
        </div></ModalPortal>
      )}

      {/* Discard Modal Inputs Confirm */}
      <ConfirmDialog
        isOpen={confirmDiscard}
        onClose={() => setConfirmDiscard(false)}
        onConfirm={() => {
          setConfirmDiscard(false);
          setShowTransferModal(false);
          setTransferSourceId('');
          setTransferQuantities({});
          setTransferNotes('');
        }}
        title="Batalkan Pengisian?"
        message="Anda telah memasukkan beberapa jumlah transfer. Apakah Anda yakin ingin membatalkan dan membuang pengisian ini?"
        confirmText="Ya, Batalkan"
        cancelText="Kembali"
      />

      {/* Cancel Committed Transfer Confirm */}
      <ConfirmDialog
        isOpen={confirmCancelId !== null}
        onClose={() => setConfirmCancelId(null)}
        onConfirm={() => {
          handleCancelTransfer(confirmCancelId);
          setConfirmCancelId(null);
        }}
        title="Batalkan Pengambilan Linen?"
        message="Apakah Anda yakin ingin membatalkan transfer ini? Stok bersih akan dikembalikan ke ruangan transit asal."
        confirmText="Ya, Batalkan"
        cancelText="Kembali"
      />

      <ConfirmDialog
        isOpen={crossRoom !== null}
        onClose={() => setCrossRoom(null)}
        onConfirm={() => handleSelectRoom(crossRoom)}
        title="Cross Unit"
        message={`Ruangan "${crossRoom?.room_name}" bukan unit Anda. Aktivitas tetap dicatat atas nama ${lockedNurse}. Lanjutkan?`}
        confirmText="Ya, Lanjutkan"
        cancelText="Batal"
      />

      <ConfirmDialog
        isOpen={confirmLogout}
        onClose={() => setConfirmLogout(false)}
        onConfirm={() => { localStorage.clear(); sessionStorage.clear(); navigate('/login', { replace: true }); }}
        title="Keluar"
        message="Apakah Anda yakin ingin keluar dari sistem?"
        confirmText="Ya, Keluar"
        cancelText="Batal"
      />

      {/* Toast Notification */}
      {toast.show && (
        <div className="fixed top-5 right-5 z-[9999] flex items-center gap-3 px-4 py-3 bg-white border border-slate-100 rounded-2xl shadow-xl shadow-slate-200/50 animate-[slideIn_0.2s_ease-out] max-w-sm">
          <div className={`p-2 rounded-xl flex items-center justify-center ${
            toast.type === 'success' ? 'bg-emerald-50 text-emerald-600' :
            toast.type === 'error' ? 'bg-rose-50 text-rose-600' :
            toast.type === 'warning' ? 'bg-amber-50 text-amber-600' : 'bg-blue-50 text-blue-600'
          }`}>
            {toast.type === 'success' ? <CheckCircle2 className="h-5 w-5" /> : <AlertTriangle className="h-5 w-5" />}
          </div>
          <div className="flex-1">
            <p className="text-xs font-extrabold text-slate-800 tracking-tight">
              {toast.type === 'success' ? 'Berhasil' : 'Peringatan'}
            </p>
            <p className="text-[11px] font-semibold text-slate-500 mt-0.5 leading-snug">
              {toast.message}
            </p>
          </div>
          <button
            onClick={() => setToast(prev => ({ ...prev, show: false }))}
            className="p-1 hover:bg-slate-50 rounded-lg text-slate-400 hover:text-slate-600 transition"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      <style>{`
        @keyframes fadeIn {
          from { opacity: 0; transform: translateY(4px); }
          to { opacity: 1; transform: translateY(0); }
        }
        @keyframes slideIn {
          from { opacity: 0; transform: translateY(-10px) scale(0.95); }
          to { opacity: 1; transform: translateY(0) scale(1); }
        }
      `}</style>
    </>
  );
}
