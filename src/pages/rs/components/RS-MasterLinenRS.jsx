import { useCallback, useEffect, useState } from 'react';
import axios from 'axios';
import { Plus, Pencil, Power, RefreshCw, Search, X, Clock, Check, Ban, Info } from 'lucide-react';
import ModalPortal from '../../../components/ModalPortal';
import ConfirmDialog from '../../../components/ConfirmDialog';
import OwnershipBadge from '../../../components/OwnershipBadge';
import Pagination from '../../../components/Pagination';
import usePaging from '../../../utils/usePaging';
import { socket } from '../../../utils/socket';

const API = '/api/rs/master-linen';
const auth = () => ({ headers: { Authorization: `Bearer ${localStorage.getItem('token')}` } });
const errMsg = (e, fallback) => e.response?.data?.message || fallback;

const TABS = [
  { key: 'SEWA', label: 'Linen Sewa' },
  { key: 'MILIK_RS', label: 'Milik RS' },
  { key: 'KOMERSIL', label: 'Komersil' },
  { key: 'REQUEST', label: 'Riwayat Request', countKey: 'PENDING' },
];
const TYPE_LABEL = { ADD: 'Tambah', EDIT: 'Ubah', DEACTIVATE: 'Nonaktifkan', ACTIVATE: 'Aktifkan' };
const STATUS = {
  PENDING: { label: 'Menunggu', cls: 'border-amber-200 bg-amber-50 text-amber-700', Icon: Clock },
  APPROVED: { label: 'Disetujui', cls: 'border-emerald-200 bg-emerald-50 text-emerald-700', Icon: Check },
  REJECTED: { label: 'Ditolak', cls: 'border-rose-200 bg-rose-50 text-rose-700', Icon: X },
  CANCELLED: { label: 'Dibatalkan', cls: 'border-slate-200 bg-slate-100 text-slate-500', Icon: Ban },
};
const PRICE_SUFFIX = { PCS: '/pcs', KG: '/kg', M2: '/m²' };

const inputCls = 'w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-sm font-medium text-slate-800 outline-none transition placeholder:text-slate-400 focus:border-[#1ea59e] focus:bg-white focus:ring-4 focus:ring-[#1ea59e]/10';
const labelCls = 'mb-1 block text-[10px] font-bold uppercase tracking-wider text-slate-400';
const thCls = 'whitespace-nowrap px-4 py-3 text-xs font-semibold uppercase tracking-wider text-slate-500';
const tdCls = 'px-4 py-3.5 text-xs';
const iconBtn = 'inline-flex cursor-pointer items-center justify-center rounded-lg border border-slate-200 bg-white p-1.5 transition disabled:cursor-not-allowed disabled:opacity-40';
const cardBtn = (color) => `inline-flex min-h-11 flex-1 cursor-pointer items-center justify-center gap-1.5 text-xs font-bold transition active:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40 ${color}`;

const rupiah = (v) => `Rp${Math.round(Number(v) || 0).toLocaleString('id-ID')}`;
const num = (v) => Number(v || 0).toLocaleString('id-ID');
const dateTime = (v) => {
  const m = String(v || '').match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/);
  if (!m) return '-';
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
  return `${Number(m[3])} ${months[Number(m[2]) - 1]} ${m[1]}, ${m[4]}:${m[5]}`;
};
const asJson = (v) => (typeof v === 'string' ? JSON.parse(v) : v);

const gram = (v) => (Number(v) ? `${Number(v).toLocaleString('id-ID', { maximumFractionDigits: 4 })} g` : '—');
const EmptyPrice = () => <span className="text-slate-400">Belum diisi</span>;

function StatusBadge({ status }) {
  const { label, cls, Icon } = STATUS[status];
  return (
    <span className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full border px-2.5 py-0.5 text-[10px] font-bold ${cls}`}>
      <Icon className="h-3 w-3" /> {label}
    </span>
  );
}

function LinenStatus({ l }) {
  if (l.pending_type) {
    return <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-[10px] font-bold text-amber-700"><Clock className="h-3 w-3" /> Menunggu: {TYPE_LABEL[l.pending_type]}</span>;
  }
  return <span className={`whitespace-nowrap rounded-full px-2.5 py-0.5 text-[10px] font-bold ${l.is_active ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-500'}`}>{l.is_active ? 'Aktif' : 'Nonaktif'}</span>;
}

// Kartu linen untuk HP/tablet
function LinenCard({ l, showOwner, onOpen, onEdit, onToggle }) {
  const sewa = l.ownership_type === 'SEWA';
  const info = [
    ['Gramasi', gram(l.grammage)],
    ['Harga Cuci', Number(l.washing_price) ? `${rupiah(l.washing_price)}${PRICE_SUFFIX[l.washing_price_type] || ''}` : <EmptyPrice />],
    ...(sewa ? [['Harga Sewa', Number(l.rental_price) ? rupiah(l.rental_price) : <EmptyPrice />]] : []),
  ];
  return (
    <article className={`flex flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm ${l.is_active ? '' : 'opacity-60'}`}>
      <button type="button" onClick={onOpen} className="flex-1 cursor-pointer p-4 text-left transition active:bg-slate-50">
        <span className="flex items-start justify-between gap-3">
          <span className="min-w-0">
            <span className="block break-words text-sm font-bold text-slate-900">{l.linen_name}</span>
            <span className="mt-1.5 flex flex-wrap items-center gap-1.5"><LinenStatus l={l} />{showOwner && <OwnershipBadge type={l.ownership_type} />}</span>
          </span>
          <span className="shrink-0 text-right">
            <span className="block text-xl font-extrabold leading-tight text-[#126776]">{num(l.stock_in_rs)}</span>
            <span className="block text-[10px] font-semibold text-slate-400">{l.unit} di RS</span>
          </span>
        </span>
        <span className={`mt-3 grid gap-2 border-t border-slate-100 pt-3 ${sewa ? 'grid-cols-3' : 'grid-cols-2'}`}>
          {info.map(([k, v]) => (
            <span key={k} className="min-w-0"><span className="block text-[10px] font-semibold text-slate-400">{k}</span><span className="block break-words text-xs font-bold text-slate-700">{v}</span></span>
          ))}
        </span>
      </button>
      <div className="flex divide-x divide-slate-100 border-t border-slate-100">
        <button type="button" disabled={!!l.pending_type} onClick={onEdit} className={cardBtn('text-[#126776]')}><Pencil className="h-3.5 w-3.5" /> Ubah</button>
        {!sewa && <button type="button" disabled={!!l.pending_type} onClick={onToggle} className={cardBtn(l.is_active ? 'text-rose-600' : 'text-emerald-700')}><Power className="h-3.5 w-3.5" /> {l.is_active ? 'Nonaktifkan' : 'Aktifkan'}</button>}
      </div>
    </article>
  );
}

// Kartu riwayat request untuk HP/tablet
function RequestCard({ r, units, onCancel, onRetry }) {
  return (
    <article className="flex flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
      <div className="flex-1 space-y-3 p-4">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-[11px] font-semibold text-slate-400">{TYPE_LABEL[r.request_type]} · {dateTime(r.created_at)}</p>
            <p className="mt-0.5 break-words text-sm font-bold text-slate-900">{r.linen_name}</p>
          </div>
          <StatusBadge status={r.status} />
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <OwnershipBadge type={r.ownership_type} />
          {r.is_commercial ? <span className="rounded-md bg-violet-50 px-1.5 py-0.5 text-[10px] font-bold text-violet-700">Komersil</span> : null}
        </div>
        <div className="break-words text-xs"><RequestDetail r={r} units={units} /></div>
        <div className="border-t border-slate-100 pt-3 text-[11px] text-slate-500">
          <p>Diajukan: <span className="font-semibold text-slate-700">{r.requested_by_name}</span></p>
          {r.processed_at && <p className="mt-0.5">Diproses: <span className="font-semibold text-slate-700">{r.processed_by_name}</span> · {dateTime(r.processed_at)}</p>}
        </div>
      </div>
      {r.status === 'PENDING' && <div className="flex border-t border-slate-100"><button type="button" onClick={onCancel} className={cardBtn('text-rose-600')}>Batalkan</button></div>}
      {r.status === 'REJECTED' && r.request_type === 'ADD' && <div className="flex border-t border-slate-100"><button type="button" onClick={onRetry} className={cardBtn('text-[#126776]')}>Ajukan Lagi</button></div>}
    </article>
  );
}

// Ringkasan isi request dalam satu kolom
function RequestDetail({ r, units }) {
  const unitName = (id) => units.find((u) => Number(u.id) === Number(id))?.name || '-';
  const before = asJson(r.before_json);
  const rooms = asJson(r.rooms_json) || [];
  const changes = [];
  if (r.request_type === 'EDIT' && before) {
    if (before.linen_name !== r.linen_name) changes.push(['Nama', before.linen_name, r.linen_name]);
    if (Number(before.unit_id) !== Number(r.unit_id)) changes.push(['Satuan', unitName(before.unit_id), unitName(r.unit_id)]);
    if (Number(before.is_commercial) !== Number(r.is_commercial)) changes.push(['Komersil', before.is_commercial ? 'Ya' : 'Tidak', r.is_commercial ? 'Ya' : 'Tidak']);
    if ('grammage' in before && Number(before.grammage) !== Number(r.grammage)) changes.push(['Gramasi', gram(before.grammage), gram(r.grammage)]);
  }
  return (
    <div className="space-y-1 text-slate-600">
      {changes.map(([k, a, b]) => (
        <p key={k}><span className="font-semibold text-slate-500">{k}:</span> {a} <span className="text-slate-400">→</span> <span className="font-semibold text-slate-800">{b}</span></p>
      ))}
      {r.request_type === 'ADD' && Number(r.grammage) > 0 && <p>Gramasi: {gram(r.grammage)}</p>}
      {rooms.length > 0 && <p>{rooms.map((x) => `${x.room_name}: ${num(x.qty)}`).join(' · ')}</p>}
      {r.notes && <p className="text-slate-500">Catatan: {r.notes}</p>}
      {r.status === 'REJECTED' && <p className="font-semibold text-rose-600">Alasan ditolak: {r.reject_reason}</p>}
      {!changes.length && !rooms.length && !r.notes && !(r.request_type === 'ADD' && Number(r.grammage)) && r.status !== 'REJECTED' && <span className="text-slate-300">—</span>}
    </div>
  );
}

function RequestModal({ form, setForm, options, saving, error, onClose, onSubmit }) {
  const [roomSearch, setRoomSearch] = useState('');
  const isAdd = form.request_type === 'ADD';
  const sewa = form.ownership_type === 'SEWA';
  const set = (patch) => setForm((f) => ({ ...f, ...patch }));
  const total = Object.values(form.qty).reduce((s, v) => s + (Number(v) || 0), 0);
  const rooms = options.rooms.filter((r) => r.room_name.toLowerCase().includes(roomSearch.trim().toLowerCase()));

  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <ModalPortal>
      <div className="fixed inset-0 z-[9999] flex items-end justify-center bg-slate-950/60 backdrop-blur-sm sm:items-center sm:p-4" style={{ colorScheme: 'light' }}>
        <form onSubmit={onSubmit} className="flex max-h-[92vh] w-full max-w-2xl flex-col overflow-hidden rounded-t-3xl bg-white text-slate-800 shadow-2xl sm:rounded-3xl">
          <div className="flex shrink-0 items-start justify-between bg-gradient-to-r from-[#126776] to-[#1ea59e] px-6 py-5 text-white">
            <div>
              <h3 className="text-lg font-bold tracking-tight">{isAdd ? 'Request Linen Baru' : sewa ? 'Request Ubah Linen Sewa' : 'Request Ubah Linen'}</h3>
              <p className="mt-0.5 text-xs text-white/80">Berlaku setelah disetujui admin IKM.</p>
            </div>
            <button type="button" aria-label="Tutup" onClick={onClose} className="cursor-pointer rounded-xl p-1 text-white/80 transition hover:bg-white/10 hover:text-white"><X className="h-5 w-5" /></button>
          </div>

          <div className="flex-1 space-y-4 overflow-y-auto p-6">
            {error && <div className="rounded-xl border border-rose-100 bg-rose-50 px-4 py-3 text-sm font-semibold text-rose-700">{error}</div>}

            {isAdd && (
              <div>
                <span className={labelCls}>Kepemilikan</span>
                <div className="grid grid-cols-2 gap-2">
                  {[['MILIK_RS', 'Milik RS', 'Linen milik rumah sakit'], ['SEWA', 'Linen Sewa', 'Minta tambahan ke IKM']].map(([v, l, d]) => (
                    <button key={v} type="button" onClick={() => set({ ownership_type: v })}
                      className={`cursor-pointer rounded-xl border px-4 py-3 text-left transition ${form.ownership_type === v ? 'border-[#126776] bg-[#126776]/5 ring-2 ring-[#126776]/15' : 'border-slate-200 hover:bg-slate-50'}`}>
                      <span className={`block text-sm font-bold ${form.ownership_type === v ? 'text-[#126776]' : 'text-slate-700'}`}>{l}</span>
                      <span className="block text-[11px] text-slate-500">{d}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div>
              <label className={labelCls} htmlFor="ml-name">Nama Linen <span className="text-rose-500">*</span></label>
              <input id="ml-name" list={isAdd ? 'ml-masters' : undefined} value={form.linen_name} maxLength={150} autoComplete="off" autoFocus
                onChange={(e) => set({ linen_name: e.target.value })} placeholder="Contoh: Selimut Tebal Anak" className={inputCls} />
              {isAdd && <datalist id="ml-masters">{options.masters.map((m) => <option key={m.id} value={m.name} />)}</datalist>}
              {!isAdd && <p className="mt-1 text-[11px] text-slate-400">Nama sekarang: {form.old_name}</p>}
            </div>

            {(isAdd || !sewa) && (
              <div className={`grid gap-4 ${sewa ? '' : 'sm:grid-cols-2'}`}>
                <div>
                  <label className={labelCls} htmlFor="ml-unit">Satuan</label>
                  <select id="ml-unit" value={form.unit_id} onChange={(e) => set({ unit_id: Number(e.target.value) })} className={`${inputCls} cursor-pointer`}>
                    {options.units.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
                  </select>
                </div>
                {!sewa && (
                  <div>
                    <span className={labelCls}>Linen Komersil?</span>
                    <div className="grid grid-cols-2 gap-2">
                      {[[false, 'Tidak'], [true, 'Ya, komersil']].map(([v, l]) => (
                        <button key={l} type="button" onClick={() => set({ is_commercial: v })}
                          className={`cursor-pointer rounded-xl border px-3 py-2.5 text-sm font-bold transition ${form.is_commercial === v ? 'border-[#126776] bg-[#126776] text-white' : 'border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100'}`}>{l}</button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            <div>
              <label className={labelCls} htmlFor="ml-gram">Gramasi per {options.units.find((u) => Number(u.id) === Number(form.unit_id))?.name || 'pcs'} (gram){isAdd ? ' - opsional' : ''}</label>
              <input id="ml-gram" type="number" inputMode="decimal" step="any" min="0" value={form.grammage} placeholder="Contoh: 160"
                onWheel={(e) => e.currentTarget.blur()} onChange={(e) => set({ grammage: e.target.value })} className={inputCls} />
              {!isAdd && <p className="mt-1 text-[11px] text-slate-400">Gramasi sekarang: {Number(form.old_grammage) ? gram(form.old_grammage) : 'belum diisi'}</p>}
            </div>

            {isAdd && (
              <div>
                <div className="mb-2 flex flex-wrap items-end justify-between gap-2">
                  <div>
                    <span className={`${labelCls} !mb-0`}>{sewa ? 'Jumlah Dibutuhkan per Unit' : 'Stok per Unit (opsional)'} {sewa && <span className="text-rose-500">*</span>}</span>
                    <p className="text-[11px] text-slate-400">{sewa ? 'Hanya sebagai permintaan. Stok bertambah lewat BAST.' : 'Boleh dikosongkan bila belum tahu jumlahnya.'}</p>
                  </div>
                  <span className="rounded-full bg-teal-50 px-2.5 py-0.5 text-[11px] font-bold text-teal-700">Total {num(total)}</span>
                </div>
                {options.rooms.length > 8 && (
                  <input value={roomSearch} onChange={(e) => setRoomSearch(e.target.value)} placeholder="Cari unit..." className={`${inputCls} mb-2 !py-2 !text-xs`} />
                )}
                <div className="grid max-h-60 gap-x-4 overflow-y-auto rounded-xl border border-slate-200 px-4 sm:grid-cols-2">
                  {rooms.map((r) => (
                    <label key={r.id} className="flex items-center justify-between gap-3 border-b border-slate-100 py-2">
                      <span className="min-w-0 truncate text-xs font-semibold text-slate-700" title={r.room_name}>{r.room_name}</span>
                      <input type="text" inputMode="numeric" placeholder="0" value={form.qty[r.id] || ''}
                        onChange={(e) => set({ qty: { ...form.qty, [r.id]: e.target.value.replace(/\D/g, '').slice(0, 6) } })}
                        className="w-20 shrink-0 rounded-lg border border-slate-200 bg-slate-50 px-2 py-1.5 text-center text-xs font-bold text-slate-800 outline-none focus:border-[#1ea59e] focus:bg-white" />
                    </label>
                  ))}
                  {!rooms.length && <p className="py-6 text-center text-xs text-slate-400 sm:col-span-2">Unit tidak ditemukan</p>}
                </div>
              </div>
            )}

            <div>
              <label className={labelCls} htmlFor="ml-notes">Catatan</label>
              <textarea id="ml-notes" rows={2} maxLength={500} value={form.notes} onChange={(e) => set({ notes: e.target.value })} placeholder="Opsional" className={`${inputCls} resize-none`} />
            </div>
          </div>

          <div className="flex shrink-0 justify-end gap-3 border-t border-slate-100 bg-white p-4 sm:px-6">
            <button type="button" onClick={onClose} className="cursor-pointer rounded-xl px-4 py-2.5 text-sm font-semibold text-slate-600 transition hover:bg-slate-100">Batal</button>
            <button type="submit" disabled={saving} className="cursor-pointer rounded-xl bg-gradient-to-r from-[#126776] to-[#1ea59e] px-5 py-2.5 text-sm font-bold text-white shadow-md shadow-[#126776]/20 transition active:scale-[0.98] disabled:opacity-60">{saving ? 'Mengirim...' : 'Kirim Request'}</button>
          </div>
        </form>
      </div>
    </ModalPortal>
  );
}

// Detail linen + sebaran stok per ruangan (dibuka dengan klik baris)
function LinenDetailModal({ linen, onClose, onEdit, onToggle }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [roomSearch, setRoomSearch] = useState('');
  const sewa = linen.ownership_type === 'SEWA';
  const pending = !!linen.pending_type;

  useEffect(() => {
    let active = true;
    axios.get(`${API}/${linen.id}/rooms`, auth())
      .then((r) => { if (active) setData(r.data); })
      .catch((e) => { if (active) setError(errMsg(e, 'Gagal memuat stok ruangan')); });
    return () => { active = false; };
  }, [linen.id]);

  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const all = data?.rooms || [];
  const rooms = all.filter((r) => r.room_name.toLowerCase().includes(roomSearch.trim().toLowerCase()));
  const unassigned = data ? data.total - all.reduce((s, r) => s + Number(r.stock), 0) : 0;
  const info = [
    ['Satuan', linen.unit || '—'],
    ['Gramasi', gram(linen.grammage)],
    ['Harga Cuci', Number(linen.washing_price) ? `${rupiah(linen.washing_price)}${PRICE_SUFFIX[linen.washing_price_type] || ''}` : <EmptyPrice />],
    ...(sewa ? [['Harga Sewa', Number(linen.rental_price) ? rupiah(linen.rental_price) : <EmptyPrice />]] : []),
  ];

  return (
    <ModalPortal>
      <div onClick={(e) => { if (e.target === e.currentTarget) onClose(); }} className="fixed inset-0 z-[9999] flex items-end justify-center bg-slate-950/60 backdrop-blur-sm sm:items-center sm:p-4" style={{ colorScheme: 'light' }}>
        <div role="dialog" aria-modal="true" aria-label={`Detail ${linen.linen_name}`} className="flex max-h-[92vh] w-full max-w-xl flex-col overflow-hidden rounded-t-3xl bg-white text-slate-800 shadow-2xl sm:rounded-3xl">
          <div className="flex shrink-0 items-start justify-between gap-3 bg-gradient-to-r from-[#126776] to-[#1ea59e] px-6 py-5 text-white">
            <div className="min-w-0">
              <h3 className="break-words text-lg font-bold tracking-tight">{linen.linen_name}</h3>
              <p className="mt-0.5 text-xs text-white/80">{sewa ? 'Linen Sewa' : 'Milik RS'}{linen.is_commercial ? ' · Komersil' : ''}{linen.is_active ? '' : ' · Nonaktif'}</p>
            </div>
            <button type="button" aria-label="Tutup" onClick={onClose} className="cursor-pointer rounded-xl p-1 text-white/80 transition hover:bg-white/10 hover:text-white"><X className="h-5 w-5" /></button>
          </div>

          <div className="flex-1 space-y-5 overflow-y-auto p-6">
            <div className={`grid grid-cols-2 gap-4 ${sewa ? 'sm:grid-cols-4' : 'sm:grid-cols-3'}`}>
              {info.map(([k, v]) => <div key={k}><span className={labelCls}>{k}</span><p className="text-sm font-bold text-slate-800">{v}</p></div>)}
            </div>

            <div>
              <div className="mb-2 flex items-center justify-between gap-2">
                <span className="text-sm font-bold text-slate-800">Stok per Ruangan</span>
                {data && <span className="rounded-full bg-teal-50 px-2.5 py-0.5 text-[11px] font-bold text-teal-700">Total {num(data.total)}</span>}
              </div>
              {error && <div className="rounded-xl border border-rose-100 bg-rose-50 px-4 py-3 text-sm font-semibold text-rose-700">{error}</div>}
              {!data && !error && <div className="animate-pulse space-y-2">{[1, 2, 3].map((i) => <div key={i} className="h-10 rounded-xl bg-slate-100" />)}</div>}
              {data && all.length === 0 && (
                <p className="rounded-xl border border-dashed border-slate-200 px-4 py-8 text-center text-xs text-slate-500">
                  {data.total ? `Stok ${num(data.total)} belum terbagi ke ruangan.` : 'Belum ada stok di ruangan mana pun.'}
                </p>
              )}
              {all.length > 0 && (
                <>
                  {all.length > 8 && <input value={roomSearch} onChange={(e) => setRoomSearch(e.target.value)} placeholder="Cari ruangan..." className={`${inputCls} mb-2 !py-2 !text-xs`} />}
                  <div className="divide-y divide-slate-100 rounded-xl border border-slate-200">
                    {rooms.map((r) => (
                      <div key={r.room_id} className="flex items-center justify-between gap-3 px-4 py-2.5">
                        <span className="min-w-0 break-words text-xs font-semibold text-slate-700">{r.room_name}</span>
                        <span className="shrink-0 text-sm font-bold text-slate-900">{num(r.stock)}</span>
                      </div>
                    ))}
                    {!rooms.length && <p className="py-6 text-center text-xs text-slate-400">Ruangan tidak ditemukan</p>}
                    {unassigned !== 0 && !roomSearch.trim() && (
                      <div className="flex items-center justify-between gap-3 bg-amber-50 px-4 py-2.5 text-amber-700">
                        <span className="text-xs font-semibold">{unassigned > 0 ? 'Belum terbagi ke ruangan' : 'Selisih dengan total'}</span>
                        <span className="text-sm font-bold">{num(unassigned)}</span>
                      </div>
                    )}
                  </div>
                </>
              )}
            </div>
          </div>

          <div className="flex shrink-0 flex-wrap items-center justify-end gap-3 border-t border-slate-100 bg-white p-4 sm:px-6">
            {pending && <span className="mr-auto inline-flex items-center gap-1 text-xs font-semibold text-amber-700"><Clock className="h-3.5 w-3.5" /> Menunggu persetujuan: {TYPE_LABEL[linen.pending_type]}</span>}
            {!pending && !sewa && (
              <button type="button" onClick={onToggle} className={`inline-flex cursor-pointer items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold transition ${linen.is_active ? 'text-rose-600 hover:bg-rose-50' : 'text-emerald-700 hover:bg-emerald-50'}`}><Power className="h-4 w-4" /> {linen.is_active ? 'Nonaktifkan' : 'Aktifkan'}</button>
            )}
            {!pending && (
              <button type="button" onClick={onEdit} className="inline-flex cursor-pointer items-center gap-2 rounded-xl bg-gradient-to-r from-[#126776] to-[#1ea59e] px-5 py-2.5 text-sm font-bold text-white shadow-md shadow-[#126776]/20 transition active:scale-[0.98]"><Pencil className="h-4 w-4" /> Request Ubah</button>
            )}
          </div>
        </div>
      </div>
    </ModalPortal>
  );
}

export default function RSMasterLinen() {
  const [tab, setTab] = useState('SEWA');
  const [rows, setRows] = useState([]);
  const [counts, setCounts] = useState({});
  const [options, setOptions] = useState({ rooms: [], units: [], masters: [] });
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState(null);
  const [form, setForm] = useState(null);
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);
  const [confirm, setConfirm] = useState(null);
  const [detail, setDetail] = useState(null);
  const { page, pageSize, pagination, accept, resetPage, setPageSize, goTo } = usePaging();
  const hospitalName = localStorage.getItem('fullName') || 'Rumah Sakit';
  const isRequest = tab === 'REQUEST';

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const params = { search: search.trim() || undefined, page, limit: pageSize };
      // Jumlah per tab ikut di daftar linen; di tab request diambil dengan limit 1 supaya ringan
      const [main, side] = await Promise.all([
        isRequest
          ? axios.get(`${API}/requests`, { ...auth(), params: { ...params, status: status || undefined } })
          : axios.get(API, { ...auth(), params: { ...params, tab } }),
        isRequest ? axios.get(API, { ...auth(), params: { limit: 1 } }) : null,
      ]);
      setRows(main.data.data);
      accept(main.data.pagination);
      setCounts((side || main).data.counts);
    } catch (e) {
      setNotice({ type: 'error', text: errMsg(e, 'Gagal memuat data') });
    } finally {
      setLoading(false);
    }
  }, [tab, isRequest, search, status, page, pageSize, accept]);

  useEffect(() => { const t = setTimeout(load, 250); return () => clearTimeout(t); }, [load]);

  useEffect(() => {
    axios.get(`${API}/options`, auth())
      .then(({ data }) => setOptions(data))
      .catch((e) => setNotice({ type: 'error', text: errMsg(e, 'Gagal memuat pilihan unit dan satuan') }));
  }, []);

  // Persetujuan admin langsung terlihat tanpa muat ulang
  useEffect(() => {
    let hid;
    try { hid = JSON.parse(atob(localStorage.getItem('token').split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))).id; } catch { return undefined; }
    const onChange = (ev) => { if (['LINEN_REQUEST', 'HOSPITAL_LINEN_MASTER'].includes(ev?.type)) load(); };
    const join = () => socket.emit('join_hospital', hid);
    socket.on('connect', join);
    socket.on('data_changed', onChange);
    if (socket.connected) join(); else socket.connect();
    return () => { socket.off('connect', join); socket.off('data_changed', onChange); socket.disconnect(); };
  }, [load]);

  useEffect(() => {
    if (notice?.type !== 'success') return undefined;
    const t = setTimeout(() => setNotice(null), 4000);
    return () => clearTimeout(t);
  }, [notice]);

  const switchTab = (key) => { if (key === tab) return; setTab(key); setRows([]); setSearch(''); setStatus(''); resetPage(); };

  const openAdd = (from) => {
    setFormError('');
    const rooms = asJson(from?.rooms_json) || [];
    setForm({
      request_type: 'ADD',
      ownership_type: from?.ownership_type || (tab === 'SEWA' ? 'SEWA' : 'MILIK_RS'),
      linen_name: from?.linen_name || '',
      unit_id: from?.unit_id || options.units.find((u) => u.code === 'PCS')?.id || options.units[0]?.id || 2,
      is_commercial: from ? Boolean(from.is_commercial) : tab === 'KOMERSIL',
      grammage: Number(from?.grammage) ? String(Number(from.grammage)) : '',
      qty: Object.fromEntries(rooms.map((r) => [r.room_id, String(r.qty)])),
      notes: from?.notes || '',
    });
  };
  const openEdit = (l) => {
    setFormError('');
    setForm({
      request_type: 'EDIT', hospital_linen_id: l.id, ownership_type: l.ownership_type, old_name: l.linen_name,
      linen_name: l.linen_name, unit_id: l.unit_id, is_commercial: Boolean(l.is_commercial), qty: {}, notes: '',
      grammage: Number(l.grammage) ? String(Number(l.grammage)) : '', old_grammage: l.grammage,
    });
  };
  const closeForm = useCallback(() => setForm(null), []);
  const closeDetail = useCallback(() => setDetail(null), []);
  const askToggle = (l) => setConfirm({ kind: l.is_active ? 'DEACTIVATE' : 'ACTIVATE', row: l });

  const send = async (body) => {
    await axios.post(`${API}/requests`, body, auth());
    setNotice({ type: 'success', text: 'Request terkirim. Menunggu persetujuan admin IKM.' });
    load();
  };

  const submit = async (e) => {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    setFormError('');
    try {
      const { qty, ...body } = form;
      const picked = options.masters.find((m) => m.name.toLowerCase() === form.linen_name.trim().toLowerCase());
      await send({ ...body, linen_id: picked?.id || null, rooms: Object.entries(qty).map(([room_id, q]) => ({ room_id: Number(room_id), qty: Number(q) || 0 })) });
      setForm(null);
    } catch (err) {
      setFormError(errMsg(err, 'Gagal mengirim request'));
    } finally {
      setSaving(false);
    }
  };

  const runConfirm = async () => {
    try {
      if (confirm.kind === 'cancel') {
        await axios.post(`${API}/requests/${confirm.row.id}/cancel`, {}, auth());
        setNotice({ type: 'success', text: 'Request dibatalkan' });
        load();
      } else {
        await send({ request_type: confirm.kind, hospital_linen_id: confirm.row.id });
      }
    } catch (err) {
      setNotice({ type: 'error', text: errMsg(err, 'Gagal memproses') });
    }
  };

  const linenHead = ['No', 'Nama Linen', 'Satuan', 'Gramasi', 'Harga Cuci', 'Harga Sewa', 'Stok di RS', 'Status', 'Aksi'];
  const requestHead = ['No', 'Tanggal', 'Jenis', 'Nama Linen', 'Kepemilikan', 'Rincian', 'Diajukan', 'Status', 'Aksi'];
  const head = isRequest ? requestHead : linenHead;
  const leftCols = isRequest ? [3, 5] : [1];
  const emptyState = (
    <>
      <p className="text-sm font-bold text-slate-600">{isRequest ? 'Belum ada request' : 'Linen tidak ditemukan'}</p>
      <p className="mt-1 text-xs text-slate-400">{search || status ? 'Ubah pencarian atau filter.' : 'Klik Request Linen untuk mengajukan linen baru.'}</p>
    </>
  );
  const offset = (pagination.page - 1) * pagination.limit;

  return (
    <main className="min-h-screen bg-slate-50 py-6 text-slate-800 sm:py-10" style={{ colorScheme: 'light' }}>
      <div className="mx-auto max-w-screen-2xl space-y-5 px-4 sm:px-6 lg:px-8">
        <div className="flex flex-col gap-4 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm md:flex-row md:items-center md:justify-between">
          <div className="min-w-0 space-y-2">
            <h2 className="text-2xl font-extrabold tracking-tight text-slate-900">Master Linen</h2>
            <p className="text-xs font-medium text-slate-400">{hospitalName} · Semua perubahan berlaku setelah disetujui admin IKM.</p>
          </div>
          <button type="button" onClick={() => openAdd()} className="inline-flex h-10 shrink-0 cursor-pointer items-center justify-center gap-2 self-start rounded-xl bg-gradient-to-r from-[#126776] to-[#1ea59e] px-4 text-sm font-bold text-white shadow-md shadow-[#126776]/20 transition hover:shadow-lg active:scale-[0.98] md:self-center">
            <Plus className="h-4 w-4" /> Request Linen
          </button>
        </div>

        {notice && (
          <div className={`flex items-center justify-between gap-3 rounded-xl border px-4 py-3 text-sm font-semibold ${notice.type === 'error' ? 'border-rose-100 bg-rose-50 text-rose-700' : 'border-emerald-100 bg-emerald-50 text-emerald-700'}`}>
            {notice.text}
            <button type="button" aria-label="Tutup pesan" onClick={() => setNotice(null)} className="cursor-pointer"><X className="h-4 w-4" /></button>
          </div>
        )}

        <div className="flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-3 shadow-sm lg:flex-row lg:items-center lg:justify-between">
          <div className="grid grid-cols-2 gap-1 sm:flex sm:overflow-x-auto" role="tablist">
            {TABS.map((t) => {
              const on = tab === t.key;
              const n = counts[t.countKey || t.key];
              return (
                <button key={t.key} type="button" role="tab" aria-selected={on} onClick={() => switchTab(t.key)}
                  className={`inline-flex shrink-0 cursor-pointer items-center justify-center gap-2 whitespace-nowrap rounded-xl px-3 py-2.5 text-xs sm:px-4 font-bold transition ${on ? 'bg-gradient-to-r from-[#126776] to-[#1ea59e] text-white shadow-sm' : 'text-slate-500 hover:bg-slate-100'}`}>
                  {t.label}
                  {(t.countKey ? n > 0 : n != null) && (
                    <span className={`rounded-full px-1.5 py-0.5 text-[10px] leading-none ${t.countKey ? 'bg-rose-500 text-white' : on ? 'bg-white/20' : 'bg-slate-100 text-slate-500'}`}>{n}</span>
                  )}
                </button>
              );
            })}
          </div>
          <div className="flex gap-2">
            <div className="relative flex-1 lg:w-64">
              <Search className="absolute inset-y-0 left-3.5 my-auto h-4 w-4 text-slate-400" />
              <input type="text" value={search} onChange={(e) => { setSearch(e.target.value); resetPage(); }} placeholder="Cari nama linen..." className={`${inputCls} !py-2 pl-10 !text-xs`} />
            </div>
            {isRequest && (
              <select aria-label="Status request" value={status} onChange={(e) => { setStatus(e.target.value); resetPage(); }} className={`${inputCls} !w-auto cursor-pointer !py-2 !text-xs`}>
                <option value="">Semua Status</option>
                {Object.entries(STATUS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
              </select>
            )}
            <button type="button" title="Muat ulang" onClick={load} className="inline-flex cursor-pointer items-center justify-center rounded-xl border border-slate-200 bg-slate-100 p-2.5 text-slate-500 transition hover:bg-slate-200">
              <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>

        {tab === 'SEWA' && (
          <p className="flex items-start gap-2 px-1 text-xs text-slate-500"><Info className="mt-px h-3.5 w-3.5 shrink-0 text-[#1ea59e]" /> Linen sewa hanya bisa diminta tambah, ubah nama, dan ubah gramasi. Pengiriman dan penarikan stok tetap lewat BAST.</p>
        )}

        {/* HP & tablet: kartu */}
        <div className="grid gap-3 md:grid-cols-2 xl:hidden">
          {loading && !rows.length && [1, 2, 3, 4].map((i) => <div key={i} className="h-40 animate-pulse rounded-2xl border border-slate-200 bg-white" />)}
          {!loading && !rows.length && <div className="rounded-2xl border border-slate-200 bg-white px-4 py-14 text-center md:col-span-2">{emptyState}</div>}
          {rows.map((x) => (isRequest
            ? <RequestCard key={x.id} r={x} units={options.units} onCancel={() => setConfirm({ kind: 'cancel', row: x })} onRetry={() => openAdd(x)} />
            : <LinenCard key={x.id} l={x} showOwner={tab === 'KOMERSIL'} onOpen={() => setDetail(x)} onEdit={() => openEdit(x)} onToggle={() => askToggle(x)} />))}
        </div>

        {/* Desktop: tabel */}
        <div className="hidden overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm xl:block">
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-sm">
              <thead className="bg-slate-50">
                <tr>{head.map((h, i) => <th key={h} className={`${thCls} ${leftCols.includes(i) ? 'text-left' : 'text-center'}`}>{h}</th>)}</tr>
              </thead>
              <tbody>
                {loading && !rows.length && Array.from({ length: 5 }).map((_, i) => (
                  <tr key={i} className="animate-pulse border-t border-slate-100">{head.map((h) => <td key={h} className={tdCls}><div className="h-3.5 rounded bg-slate-100" /></td>)}</tr>
                ))}
                {!loading && !rows.length && (
                  <tr><td colSpan={head.length} className="px-4 py-16 text-center">
                    {emptyState}
                  </td></tr>
                )}
                {!isRequest && rows.map((l, i) => {
                  const sewa = l.ownership_type === 'SEWA';
                  return (
                    <tr key={l.id} tabIndex={0} title="Klik untuk lihat stok per ruangan" onClick={() => setDetail(l)}
                      onKeyDown={(e) => { if (e.key === 'Enter' && e.target === e.currentTarget) setDetail(l); }}
                      className={`cursor-pointer border-t border-slate-100 outline-none hover:bg-slate-50 focus-visible:bg-teal-50 ${l.is_active ? '' : 'opacity-60'}`}>
                      <td className={`${tdCls} text-center text-slate-400`}>{offset + i + 1}</td>
                      <td className={`${tdCls} min-w-[200px]`}>
                        <p className="font-bold text-slate-800">{l.linen_name}</p>
                        {tab === 'KOMERSIL' && <div className="mt-1"><OwnershipBadge type={l.ownership_type} /></div>}
                      </td>
                      <td className={`${tdCls} text-center text-slate-600`}>{l.unit}</td>
                      <td className={`${tdCls} whitespace-nowrap text-center text-slate-600`}>{gram(l.grammage)}</td>
                      <td className={`${tdCls} whitespace-nowrap text-center font-semibold text-slate-700`}>{Number(l.washing_price) ? `${rupiah(l.washing_price)}${PRICE_SUFFIX[l.washing_price_type] || ''}` : <EmptyPrice />}</td>
                      <td className={`${tdCls} whitespace-nowrap text-center font-semibold text-slate-700`}>{!sewa ? '—' : Number(l.rental_price) ? rupiah(l.rental_price) : <EmptyPrice />}</td>
                      <td className={`${tdCls} text-center font-bold text-slate-800`}>{num(l.stock_in_rs)}</td>
                      <td className={`${tdCls} text-center`}>
                        <LinenStatus l={l} />
                      </td>
                      <td className={`${tdCls} cursor-default text-center`} title="" onClick={(e) => e.stopPropagation()}>
                        <div className="flex items-center justify-center gap-1.5">
                          <button type="button" title="Request ubah" disabled={!!l.pending_type} onClick={() => openEdit(l)} className={`${iconBtn} text-slate-500 hover:border-[#1ea59e] hover:text-[#126776]`}><Pencil className="h-3.5 w-3.5" /></button>
                          {!sewa && (
                            <button type="button" title={l.is_active ? 'Request nonaktifkan' : 'Request aktifkan'} disabled={!!l.pending_type}
                              onClick={() => askToggle(l)}
                              className={`${iconBtn} ${l.is_active ? 'text-rose-500 hover:border-rose-300 hover:bg-rose-50' : 'text-emerald-600 hover:border-emerald-300 hover:bg-emerald-50'}`}><Power className="h-3.5 w-3.5" /></button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
                {isRequest && rows.map((r, i) => (
                  <tr key={r.id} className="border-t border-slate-100 hover:bg-slate-50">
                    <td className={`${tdCls} text-center text-slate-400`}>{offset + i + 1}</td>
                    <td className={`${tdCls} whitespace-nowrap text-center text-slate-600`}>{dateTime(r.created_at)}</td>
                    <td className={`${tdCls} whitespace-nowrap text-center font-semibold text-slate-700`}>{TYPE_LABEL[r.request_type]}</td>
                    <td className={`${tdCls} min-w-[160px] font-bold text-slate-800`}>{r.linen_name}{r.is_commercial ? <span className="ml-1.5 rounded-md bg-violet-50 px-1.5 py-0.5 text-[10px] font-bold text-violet-700">Komersil</span> : null}</td>
                    <td className={`${tdCls} text-center`}><OwnershipBadge type={r.ownership_type} /></td>
                    <td className={`${tdCls} min-w-[220px]`}><RequestDetail r={r} units={options.units} /></td>
                    <td className={`${tdCls} text-center text-slate-600`}>{r.requested_by_name}</td>
                    <td className={`${tdCls} text-center`}>
                      <StatusBadge status={r.status} />
                      {r.processed_at && <p className="mt-1 whitespace-nowrap text-[10px] text-slate-400">{r.processed_by_name} · {dateTime(r.processed_at)}</p>}
                    </td>
                    <td className={`${tdCls} text-center`}>
                      {r.status === 'PENDING' && <button type="button" onClick={() => setConfirm({ kind: 'cancel', row: r })} className={`${iconBtn} !px-2.5 text-[11px] font-bold text-rose-600 hover:border-rose-300 hover:bg-rose-50`}>Batalkan</button>}
                      {r.status === 'REJECTED' && r.request_type === 'ADD' && <button type="button" onClick={() => openAdd(r)} className={`${iconBtn} whitespace-nowrap !px-2.5 text-[11px] font-bold text-[#126776] hover:border-[#1ea59e]`}>Ajukan Lagi</button>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <Pagination pagination={pagination} shown={rows.length} pageSize={pageSize} onChange={goTo} onPageSizeChange={setPageSize} />
      </div>

      {detail && (
        <LinenDetailModal key={detail.id} linen={detail} onClose={closeDetail}
          onEdit={() => { setDetail(null); openEdit(detail); }} onToggle={() => { setDetail(null); askToggle(detail); }} />
      )}
      {form && <RequestModal form={form} setForm={setForm} options={options} saving={saving} error={formError} onClose={closeForm} onSubmit={submit} />}
      <ConfirmDialog
        isOpen={!!confirm} onClose={() => setConfirm(null)} onConfirm={runConfirm}
        title={confirm?.kind === 'cancel' ? 'Batalkan request?' : confirm?.kind === 'ACTIVATE' ? 'Aktifkan linen?' : 'Nonaktifkan linen?'}
        message={confirm?.kind === 'cancel'
          ? `Request "${confirm?.row.linen_name}" akan dibatalkan.`
          : confirm?.kind === 'ACTIVATE' ? `"${confirm?.row.linen_name}" akan diajukan aktif kembali.` : `"${confirm?.row.linen_name}" tidak bisa dipilih lagi di serah terima setelah disetujui admin.`}
        confirmText={confirm?.kind === 'cancel' ? 'Ya, batalkan' : 'Ya, ajukan'} cancelText="Kembali"
      />
    </main>
  );
}
