import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import useBodyScrollLock from '../../../utils/useBodyScrollLock';
import { Printer, X, Link2, Unlink, RefreshCw, AlertCircle, CheckCircle2 } from 'lucide-react';
import ikmLogo from '../../../assets/images/ikm_black.png';
import {
  IKM_COMPANY, PAPER_SIZES, getNotaPaperSize, setNotaPaperSize,
  buildNotaSerahTerimaModel, buildEscPosNotaSerahTerima, wrapText
} from '../utils/notaSerahTerimaThermal';
import {
  isIosDevice, isRawBtMode, isPrintSupported, isPrinterConnected,
  connectThermalPrinter, disconnectThermalPrinter, writeToThermalPrinter,
  makeIosPrintFile, shareIosPrintFile
} from '../utils/thermalPrinter';

/** Preview nota di layar, dibangun dari model yang sama dengan yang dicetak. */
function NotaPreview({ data, paper }) {
  const chars = PAPER_SIZES[paper].chars;
  const rows = useMemo(() => buildNotaSerahTerimaModel(data, paper), [data, paper]);
  return (
    <div
      className="mx-auto bg-white text-black shadow-sm border border-slate-200 px-3 py-4 font-mono text-[11px] leading-[1.35]"
      style={{ width: `calc(${chars}ch + 1.5rem)` }}
    >
      {rows.map((row, i) => {
        if (row.type === 'header') {
          return (
            <div key={i} className="font-sans pb-1.5">
              <div className="flex items-center justify-center gap-2.5">
                <img src={ikmLogo} alt="IKM" className="h-9 w-auto shrink-0" />
                <div className="w-[2px] h-10 bg-black shrink-0" />
                <div className="leading-[1.15] whitespace-nowrap">
                  <p className="font-extrabold text-[11px] tracking-wide">{IKM_COMPANY.name1}</p>
                  <p className="font-extrabold text-[11px] tracking-wide">{IKM_COMPANY.name2}</p>
                  <p className="text-[8.5px] mt-0.5">{IKM_COMPANY.tagline}</p>
                </div>
              </div>
              <p className="text-[8.5px] text-center mt-2 leading-snug">
                Telp. {IKM_COMPANY.phone}<br />{IKM_COMPANY.address}
              </p>
            </div>
          );
        }
        if (row.type === 'dash') return <div key={i} className="whitespace-pre overflow-hidden">{(row.char || '-').repeat(chars)}</div>;
        if (row.type === 'blank') return <div key={i}>&nbsp;</div>;
        const huge = row.size === 'huge';
        const lines = wrapText(row.text, huge ? Math.floor(chars / 2) : chars);
        return lines.map((l, j) => (
          <div
            key={`${i}-${j}`}
            className={`whitespace-pre ${row.align === 'center' ? 'text-center' : ''} ${row.bold ? 'font-bold' : ''}`}
            style={huge ? { fontSize: '2em', lineHeight: 0.95 } : row.size === 'tall' ? { fontSize: '1.35em', lineHeight: 1.4 } : undefined}
          >
            {l || ' '}
          </div>
        ));
      })}
    </div>
  );
}

/**
 * Tombol "Cetak Nota" + modal cetak thermal.
 * getData() dipanggil saat tombol ditekan → { roomName, date, hospitalName, items: [{ name, kotor, bersih }] }
 */
export default function PrintNotaSerahTerima({ getData, disabled, variant = 'icon' }) {
  const [open, setOpen] = useState(false);
  useBodyScrollLock(open);
  const [data, setData] = useState(null);
  const [paper, setPaper] = useState(getNotaPaperSize());
  const [connected, setConnected] = useState(isPrinterConnected());
  const [busy, setBusy] = useState(''); // '' | 'connect' | 'print'
  const [status, setStatus] = useState(null); // { type: 'error'|'success', message }
  const [iosFile, setIosFile] = useState(null);

  const ios = isIosDevice();
  const rawbt = isRawBtMode();
  const supported = ios || isPrintSupported();
  const hasItems = !!data?.items?.length;

  const openModal = () => {
    setData(getData());
    setConnected(isPrinterConnected());
    setStatus(null);
    setOpen(true);
  };

  const changePaper = (p) => {
    setPaper(p);
    setNotaPaperSize(p);
  };

  // iOS: Share Sheet wajib dibuka langsung di handler tap, jadi file disiapkan lebih dulu
  useEffect(() => {
    if (!open || !ios || !hasItems) { setIosFile(null); return; }
    let alive = true;
    setIosFile(null);
    buildEscPosNotaSerahTerima(data, paper)
      .then(bytes => { if (alive) setIosFile(makeIosPrintFile(bytes, 'nota-serah-terima')); })
      .catch(err => { if (alive) setStatus({ type: 'error', message: err.message || 'Gagal menyiapkan nota.' }); });
    return () => { alive = false; };
  }, [open, ios, data, paper, hasItems]);

  const handleConnect = async () => {
    setBusy('connect');
    setStatus(null);
    try {
      await connectThermalPrinter();
      setConnected(true);
    } catch (err) {
      setStatus({ type: 'error', message: err.message || 'Gagal menghubungkan printer.' });
      setConnected(isPrinterConnected());
    } finally {
      setBusy('');
    }
  };

  const handleDisconnect = async () => {
    await disconnectThermalPrinter();
    setConnected(false);
  };

  const handlePrint = async () => {
    setStatus(null);
    if (ios) {
      if (!iosFile) return;
      shareIosPrintFile(iosFile, 'Cetak Nota Serah Terima').catch(err => {
        if (err?.name !== 'AbortError') setStatus({ type: 'error', message: err.message || 'Gagal membagikan nota.' });
      });
      return;
    }
    setBusy('print');
    try {
      const bytes = await buildEscPosNotaSerahTerima(data, paper);
      await writeToThermalPrinter(bytes);
      setStatus({ type: 'success', message: 'Nota dikirim ke printer.' });
    } catch (err) {
      setStatus({ type: 'error', message: err.message || 'Gagal mencetak nota.' });
      setConnected(isPrinterConnected());
    } finally {
      setBusy('');
    }
  };

  const canPrint = hasItems && supported && !busy && (ios ? !!iosFile : connected);

  return (
    <>
      {variant === 'onDark' ? (
        // Header gradasi (BAST): gaya sama dengan tombol "Unduh" di sebelahnya
        <button
          type="button"
          onClick={openModal}
          disabled={disabled}
          title="Cetak nota"
          aria-label="Cetak nota"
          className="inline-flex items-center justify-center self-stretch rounded-xl bg-white/15 px-2.5 text-white hover:bg-white/25 cursor-pointer disabled:cursor-not-allowed disabled:opacity-50"
        >
          <Printer className="h-4 w-4" />
        </button>
      ) : (
      <button
        type="button"
        onClick={openModal}
        disabled={disabled}
        title="Cetak nota (sesuai filter ruangan)"
        aria-label="Cetak nota"
        className="shrink-0 self-stretch inline-flex items-center justify-center px-2.5 bg-white border border-slate-200 rounded-xl text-[#126776] hover:border-[#1ea59e] hover:bg-[#1ea59e]/5 transition cursor-pointer disabled:cursor-not-allowed disabled:opacity-50"
      >
        <Printer className="h-4 w-4" />
      </button>
      )}

      {open && createPortal(
        <div className="fixed inset-0 z-[9999] flex items-center justify-center overscroll-contain bg-slate-950/60 backdrop-blur-sm p-4" onClick={() => !busy && setOpen(false)}>
          <div className="w-full max-w-md max-h-[92vh] flex flex-col bg-white rounded-2xl shadow-xl overflow-hidden" onClick={e => e.stopPropagation()}>
            <div className="flex items-start justify-between gap-3 px-5 py-4 border-b border-slate-100">
              <div>
                <h3 className="text-sm font-bold text-slate-800">Cetak Nota Serah Terima</h3>
                <p className="text-xs text-slate-500 mt-0.5">{data?.hideRoom ? 'Linen Komersil' : (data?.roomName || 'Semua Ruangan')}</p>
              </div>
              <button type="button" onClick={() => setOpen(false)} disabled={!!busy} className="p-1 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100 cursor-pointer">
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="px-5 py-4 space-y-4 overflow-y-auto">
              {/* Ukuran kertas */}
              <div className="space-y-1.5">
                <p className="text-xs font-semibold text-slate-400 uppercase tracking-widest">Ukuran Kertas</p>
                <div className="grid grid-cols-2 gap-2">
                  {['58', '80'].map(p => (
                    <button
                      key={p}
                      type="button"
                      onClick={() => changePaper(p)}
                      className={`py-2 rounded-xl border text-xs font-semibold transition cursor-pointer ${paper === p
                        ? 'bg-[#1ea59e]/10 border-[#1ea59e] text-[#126776]'
                        : 'bg-white border-slate-200 text-slate-500 hover:border-slate-300'}`}
                    >
                      {p} mm
                    </button>
                  ))}
                </div>
              </div>

              {/* Printer */}
              {!supported ? (
                <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-800">
                  Browser ini tidak bisa mencetak ke printer thermal. Pakai Google Chrome / Microsoft Edge di laptop, RawBT di Android, atau BR RawPrinter di iPhone/iPad.
                </div>
              ) : ios ? (
                <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-600">
                  iPhone/iPad: tekan <b>Cetak</b>, lalu pilih aplikasi <b>BR RawPrinter</b> di menu Bagikan.
                </div>
              ) : (
                <div className="flex items-center justify-between gap-3 p-3 rounded-xl bg-slate-50 border border-slate-200">
                  <div className="flex items-center gap-2 text-xs font-semibold">
                    <span className={`h-2 w-2 rounded-full ${connected ? 'bg-emerald-500' : 'bg-slate-300'}`} />
                    <span className={connected ? 'text-emerald-700' : 'text-slate-500'}>
                      {connected ? (rawbt ? 'Siap (RawBT)' : 'Printer terhubung') : 'Printer belum terhubung'}
                    </span>
                  </div>
                  {connected ? (
                    <button type="button" onClick={handleDisconnect} disabled={!!busy} className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold text-slate-600 bg-white border border-slate-200 hover:bg-slate-100 cursor-pointer">
                      <Unlink className="h-3.5 w-3.5" /> Putuskan
                    </button>
                  ) : (
                    <button type="button" onClick={handleConnect} disabled={!!busy} className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold text-white bg-[#126776] hover:bg-[#0f5763] cursor-pointer disabled:opacity-60">
                      {busy === 'connect' ? <RefreshCw className="h-3.5 w-3.5 animate-spin" /> : <Link2 className="h-3.5 w-3.5" />}
                      Hubungkan Printer
                    </button>
                  )}
                </div>
              )}

              {status && (
                <div className={`p-3 rounded-xl text-xs font-semibold flex items-start gap-2 whitespace-pre-line ${status.type === 'error'
                  ? 'bg-rose-50 border border-rose-100 text-rose-700'
                  : 'bg-emerald-50 border border-emerald-100 text-emerald-700'}`}>
                  {status.type === 'error' ? <AlertCircle className="h-4 w-4 shrink-0" /> : <CheckCircle2 className="h-4 w-4 shrink-0" />}
                  <span>{status.message}</span>
                </div>
              )}

              {/* Preview */}
              <div className="space-y-1.5">
                <p className="text-xs font-semibold text-slate-400 uppercase tracking-widest">Preview</p>
                <div className="bg-slate-100 rounded-xl p-3 overflow-x-auto">
                  {hasItems
                    ? <NotaPreview data={data} paper={paper} />
                    : <p className="py-8 text-center text-xs font-semibold text-slate-400">Belum ada linen untuk dicetak.</p>}
                </div>
              </div>
            </div>

            <div className="flex justify-end gap-2 px-5 py-3 border-t border-slate-100 bg-slate-50/70">
              <button type="button" onClick={() => setOpen(false)} disabled={!!busy} className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-600 bg-white border border-slate-200 hover:bg-slate-100 cursor-pointer">
                Tutup
              </button>
              <button
                type="button"
                onClick={handlePrint}
                disabled={!canPrint}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-semibold text-white bg-[#1ea59e] hover:bg-[#178f89] cursor-pointer disabled:cursor-not-allowed disabled:opacity-50"
              >
                {busy === 'print' || (ios && hasItems && !iosFile) ? <RefreshCw className="h-4 w-4 animate-spin" /> : <Printer className="h-4 w-4" />}
                Cetak
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}
    </>
  );
}
