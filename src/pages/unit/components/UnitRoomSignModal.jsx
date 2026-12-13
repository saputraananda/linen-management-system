import { useState } from 'react';
import axios from 'axios';
import { RefreshCw, Building, Shirt, PenLine, Info } from 'lucide-react';
import { Modal } from '../../../components/ComplaintShared';
import { SignatureInput } from '../../ikm/components/SerahTerima.jsx';

/**
 * TTD per unit dari akun unit: hanya Perawat Unit yang menandatangani.
 * TTD Valet IKM dilengkapi kemudian dari formulir Valet / Tim Linen RS.
 */
export default function UnitRoomSignModal({ txId, room, stage, onClose, onSigned }) {
  const lockedNurse = localStorage.getItem('nurseName') || '';
  const [nurseName, setNurseName] = useState(lockedNurse);
  const [sigNurse, setSigNurse] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const stageLabel = stage === 'pickup' ? 'Pengambilan Kotor' : 'Pengiriman Bersih';

  const submit = async () => {
    setError('');
    if (!nurseName.trim()) return setError('Nama perawat unit wajib diisi.');
    if (!sigNurse) return setError('Tanda tangan perawat wajib diisi.');
    setSaving(true);
    try {
      const token = localStorage.getItem('token');
      const { data } = await axios.put(`/api/unit/serah-terima/transactions/${txId}/rooms/${room.room_id}/sign`, {
        stage, nurseName, signatureNurse: sigNurse,
      }, { headers: { Authorization: `Bearer ${token}` } });
      onSigned?.(data?.message || 'TTD perawat tersimpan');
    } catch (err) {
      setError(err.response?.data?.message || 'Gagal menyimpan TTD perawat');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      title={room.room_name}
      subtitle={`TTD Perawat Unit · ${stageLabel}`}
      onClose={onClose}
      footer={(
        <>
          <button type="button" onClick={onClose}
            className="px-5 py-2.5 rounded-xl border border-slate-200 text-slate-600 text-xs font-semibold cursor-pointer hover:bg-slate-50">
            Batal
          </button>
          <button type="button" onClick={submit} disabled={saving}
            className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-xl bg-gradient-to-r from-[#126776] to-[#1ea59e] text-white text-xs font-semibold cursor-pointer hover:opacity-90 disabled:opacity-50">
            {saving ? <RefreshCw className="h-3.5 w-3.5 animate-spin" /> : <PenLine className="h-3.5 w-3.5" />}
            Simpan TTD
          </button>
        </>
      )}
    >
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 rounded-2xl border border-slate-100 bg-slate-50 px-4 py-3">
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600">
          <Building className="h-4 w-4 text-slate-400" /> {room.room_name}
        </span>
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600">
          <Shirt className="h-4 w-4 text-slate-400" /> Kotor {room.total_kotor ?? 0} pcs
        </span>
      </div>

      <label className="block space-y-1.5">
        <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">Nama Perawat Unit</span>
        <input
          type="text"
          value={nurseName}
          onChange={(e) => setNurseName(e.target.value)}
          readOnly={!!lockedNurse}
          placeholder="Nama perawat..."
          className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-sm font-semibold text-slate-800 placeholder-slate-400 focus:outline-none focus:ring-4 focus:ring-[#1ea59e]/10 focus:border-[#1ea59e] read-only:bg-slate-100 read-only:text-slate-600"
        />
      </label>

      <SignatureInput title="Tanda Tangan Perawat" value={sigNurse} onChange={setSigNurse} isEditable name={nurseName} />

      <p className="flex items-start gap-2 rounded-xl border border-sky-100 bg-sky-50 px-3.5 py-2.5 text-[11px] font-medium text-sky-800">
        <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />
        Setelah disimpan, TTD perawat terkunci. TTD Valet IKM dilengkapi oleh valet dari formulirnya.
      </p>

      {error && <p className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-semibold text-rose-700">{error}</p>}
    </Modal>
  );
}
