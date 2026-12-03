/**
 * Nota thermal Serah Terima Linen (IKM Valet) — ESC/POS 58mm & 80mm.
 *
 * Alur: buildNotaSerahTerimaModel(data, paper) → daftar baris → buildEscPosNotaSerahTerima() → Uint8Array
 * lalu dikirim lewat writeToThermalPrinter() (./thermalPrinter.js). Lihat agent/Setup.md.
 *
 * data = {
 *   title: 'LINEN BERSIH' (bawaan) | 'LINEN KOMERSIL' — baris kedua judul besar,
 *   hideRoom: true untuk nota tanpa ruangan (komersil),
 *   columns: ['KOTOR', 'BERSIH'] (bawaan) | ['KIRIM', 'TARIK'] (BAST) — maks 5 / 6 huruf,
 *   dateLabel: 'TANGGAL TURUN' (bawaan), emptyCell: isi sel kolom kedua yang kosong (bawaan '_____'),
 *   formNumber: 'ATJ-301126-001' | null (null = belum tersimpan, baris tidak dicetak),
 *   roomName: 'Dokter Jaga' | null (null = Semua Ruangan),
 *   date: '2026-12-03' | '2026-12-03T08:00' | Date,
 *   hospitalName: 'RS Atma Jaya',
 *   items: [{ name, kotor: number, bersih: number|null }]   // bersih null = dikosongkan (garis isian)
 * }
 */
import ikmLogoUrl from '../../../assets/images/ikm_black.png';

export const IKM_COMPANY = {
  name1: 'PT INTERSOLUSI',
  name2: 'KARYA MANDIRI',
  tagline: 'Total Care for Happy Life',
  phone: '08118871101',
  address: 'Jl. Harjamukti No.101, Cimanggis, Depok'
};

// ---------------------------------------------------------------------------
// Ukuran kertas
// ---------------------------------------------------------------------------

export const PAPER_SIZES = {
  58: { chars: 32, dots: 384 },
  80: { chars: 48, dots: 576 }
};

const PAPER_KEY = 'ikmNotaPaperSize';

export function getNotaPaperSize() {
  try {
    return localStorage.getItem(PAPER_KEY) === '80' ? '80' : '58';
  } catch {
    return '58';
  }
}

export function setNotaPaperSize(size) {
  try { localStorage.setItem(PAPER_KEY, String(size) === '80' ? '80' : '58'); } catch { /* ignore */ }
}

const paperOf = (paper) => PAPER_SIZES[String(paper) === '80' ? 80 : 58];

// ---------------------------------------------------------------------------
// Model nota (dipakai juga untuk preview di layar)
// ---------------------------------------------------------------------------

const BULAN = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];

export function formatTanggalNota(value) {
  if (!value) return '-';
  let d;
  if (value instanceof Date) d = value;
  else {
    const s = String(value);
    // Bertanda zona (ISO dari server) → konversi ke waktu lokal; selain itu ambil tanggalnya apa adanya
    d = /(Z|[+-]\d\d:?\d\d)$/.test(s) ? new Date(s) : new Date(`${s.slice(0, 10)}T00:00:00`);
  }
  if (Number.isNaN(d.getTime())) return String(value);
  return `${String(d.getDate()).padStart(2, '0')} ${BULAN[d.getMonth()]} ${d.getFullYear()}`;
}

const fmtQty = (n) => Number(n || 0).toLocaleString('id-ID');

/** Bungkus per kata ke lebar karakter (kata terlalu panjang dipotong). */
export function wrapText(str, width) {
  // Baris yang sudah muat dikembalikan apa adanya — spasi perataan kolom tidak boleh dirapatkan
  const raw = String(str || '');
  if (raw.length <= width) return [raw];
  const out = [];
  let cur = '';
  for (let word of String(str || '').split(/\s+/).filter(Boolean)) {
    while (word.length > width) {
      if (cur) { out.push(cur); cur = ''; }
      out.push(word.slice(0, width));
      word = word.slice(width);
    }
    if (!word) continue;
    const next = cur ? `${cur} ${word}` : word;
    if (next.length <= width) cur = next;
    else { out.push(cur); cur = word; }
  }
  if (cur || !out.length) out.push(cur);
  return out;
}

const txt = (text, opts = {}) => ({ type: 'text', text, align: 'left', bold: false, size: 'normal', ...opts });

export function buildNotaSerahTerimaModel(data, paper = '58') {
  const W = paperOf(paper).chars;
  const rows = [];

  rows.push({ type: 'header' });
  rows.push({ type: 'dash', char: '=' });
  rows.push(txt('SERAH TERIMA', { align: 'center', bold: true, size: 'huge' }));
  rows.push(txt(data.title || 'LINEN BERSIH', { align: 'center', bold: true, size: 'huge' }));
  rows.push({ type: 'dash', char: '=' });

  // Ruangan & tanggal: "LABEL         : nilai" dengan indent gantung
  const labelW = 14;
  const valueW = W - labelW - 3;
  const kv = (label, value) => {
    wrapText(value, valueW).forEach((v, i) => {
      const prefix = i === 0 ? `${label.padEnd(labelW)} : ` : ' '.repeat(labelW + 3);
      rows.push(txt(prefix + v, { bold: true }));
    });
  };
  // Nomor formulir: satu baris di tengah, di atas Ruangan / Unit
  if (data.formNumber) {
    rows.push(txt(String(data.formNumber), { align: 'center', bold: true }));
  }
  if (!data.hideRoom) kv('RUANGAN / UNIT', data.roomName ? String(data.roomName).toUpperCase() : 'SEMUA RUANGAN');
  kv(data.dateLabel || 'TANGGAL TURUN', formatTanggalNota(data.date));
  rows.push({ type: 'dash' });

  // Tabel linen
  const kotorW = W === 48 ? 7 : 6;
  const bersihW = W === 48 ? 10 : 7;
  const nameW = W - kotorW - bersihW;
  const blank = data.emptyCell ?? '_'.repeat(5);
  const [colA, colB] = data.columns || ['KOTOR', 'BERSIH'];
  // Isi kolom rata tengah di bawah judulnya ("KOTOR" 5 huruf, "BERSIH" 6 huruf, judul rata kanan kolom)
  const cell = (str, colW, fieldW) => {
    const s = String(str);
    if (s.length >= fieldW) return s.padStart(colW);
    const left = Math.floor((fieldW - s.length) / 2);
    return (' '.repeat(colW - fieldW + left) + s).padEnd(colW);
  };
  const qtyCols = (k, b) => cell(k, kotorW, 5) + cell(b, bersihW, 6);
  rows.push(txt(
    'JENIS LINEN'.padEnd(nameW) + colA.padStart(kotorW) + colB.padStart(bersihW),
    { bold: true }
  ));
  rows.push({ type: 'dash' });

  const items = data.items || [];
  if (!items.length) {
    rows.push(txt('Tidak ada linen.', { align: 'center' }));
  }
  items.forEach((it) => {
    const kotor = fmtQty(it.kotor);
    const bersih = it.bersih === null || it.bersih === undefined ? blank : fmtQty(it.bersih);
    const tail = qtyCols(kotor, bersih);
    // Nama boleh memakai spasi kosong di depan angka Kotor; hanya nama yang sangat panjang dibungkus
    // Tiap item diawali "> "; baris lanjutan sejajar dengan teks nama (di bawah huruf pertama)
    const bullet = '> ';
    const firstMax = nameW + (tail.length - tail.trimStart().length) - 1 - bullet.length;
    const name = String(it.name || '').replace(/\s+/g, ' ').trim();
    const nameLines = name.length <= firstMax
      ? [name]
      : (() => {
          const [first, ...rest] = wrapText(name, firstMax);
          // Baris lanjutan tetap di dalam kolom nama (tidak masuk ke kolom Kotor/Bersih)
          return rest.length ? [first, ...wrapText(rest.join(' '), nameW - 1 - bullet.length)] : [first];
        })();
    nameLines.forEach((n, i) => {
      if (i > 0) { rows.push(txt(' '.repeat(bullet.length) + n)); return; }
      const first = bullet + n;
      rows.push(txt(first.padEnd(nameW) + tail.slice(Math.max(0, first.length - nameW))));
    });
  });

  if (items.length > 1) {
    const totalKotor = items.reduce((s, it) => s + (Number(it.kotor) || 0), 0);
    const anyBersih = items.some(it => it.bersih !== null && it.bersih !== undefined);
    const totalBersih = anyBersih ? fmtQty(items.reduce((s, it) => s + (Number(it.bersih) || 0), 0)) : '';
    rows.push({ type: 'dash' });
    rows.push(txt(
      'TOTAL'.padEnd(nameW) + qtyCols(fmtQty(totalKotor), totalBersih),
      { bold: true }
    ));
  }

  rows.push({ type: 'dash', char: '=' });
  rows.push({ type: 'blank' });
  rows.push(txt('Terima Kasih', { align: 'center', bold: true, size: 'tall' }));
  if (data.hospitalName) rows.push(txt(data.hospitalName, { align: 'center', bold: true }));
  rows.push({ type: 'blank' });
  rows.push({ type: 'dash', char: '=' });
  return rows;
}

// ---------------------------------------------------------------------------
// ESC/POS
// ---------------------------------------------------------------------------

const encoder = new TextEncoder();

function concat(...chunks) {
  const total = chunks.reduce((n, c) => n + c.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.length;
  }
  return out;
}

const ASCII_MAP = {
  'á': 'a', 'à': 'a', 'ä': 'a', 'â': 'a', 'é': 'e', 'è': 'e', 'ê': 'e', 'ë': 'e',
  'í': 'i', 'ì': 'i', 'î': 'i', 'ï': 'i', 'ó': 'o', 'ò': 'o', 'ô': 'o', 'ö': 'o',
  'ú': 'u', 'ù': 'u', 'û': 'u', 'ü': 'u', 'ñ': 'n', 'ç': 'c', 'Á': 'A', 'É': 'E',
  'Í': 'I', 'Ó': 'O', 'Ú': 'U', 'Ñ': 'N'
};

function text(str = '') {
  const safe = String(str)
    .replace(/[–—]/g, '-')
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/…/g, '...')
    .replace(/[^\x00-\x7F]/g, (ch) => ASCII_MAP[ch] || '?');
  return encoder.encode(safe);
}

const line = (str = '') => concat(text(str), Uint8Array.of(0x0a));
const cmd = (...bytes) => Uint8Array.from(bytes);

const INIT = cmd(0x1b, 0x40);
const ALIGN_CENTER = cmd(0x1b, 0x61, 0x01);
const ALIGN_LEFT = cmd(0x1b, 0x61, 0x00);
const BOLD_ON = cmd(0x1b, 0x45, 0x01);
const BOLD_OFF = cmd(0x1b, 0x45, 0x00);
const SIZE_NORMAL = cmd(0x1d, 0x21, 0x00);
const SIZE_TALL = cmd(0x1d, 0x21, 0x01);
const SIZE_HUGE = cmd(0x1d, 0x21, 0x11);
const FEED_BEFORE_CUT = concat(cmd(0x1b, 0x64, 0x08), cmd(0x0a, 0x0a));
const CUT = cmd(0x1d, 0x56, 0x00);
const LINE_SPACING_TIGHT = cmd(0x1b, 0x33, 50);
const LINE_SPACING_DEFAULT = cmd(0x1b, 0x32);

const resetStyle = () => concat(SIZE_NORMAL, BOLD_OFF, ALIGN_LEFT);

function initFor(dots) {
  if (dots !== 576) return INIT;
  // 80mm: font A, spasi karakter 0, margin kiri 0, lebar area cetak 576 dot
  return concat(INIT, cmd(0x1b, 0x4d, 0x00), cmd(0x1b, 0x20, 0x00), cmd(0x1d, 0x4c, 0x00, 0x00),
    cmd(0x1d, 0x57, dots & 0xff, (dots >> 8) & 0xff));
}

/** Satu strip raster GS v 0 (stabil di RPP02N). */
function canvasToRaster(canvas) {
  const w = canvas.width;
  const h = canvas.height;
  const img = canvas.getContext('2d').getImageData(0, 0, w, h).data;
  const widthBytes = Math.ceil(w / 8);
  const data = new Uint8Array(widthBytes * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      // Piksel transparan dianggap putih
      if (img[i + 3] < 128) continue;
      const lum = img[i] * 0.299 + img[i + 1] * 0.587 + img[i + 2] * 0.114;
      if (lum < 180) data[y * widthBytes + (x >> 3)] |= (0x80 >> (x & 7));
    }
  }
  return concat(
    ALIGN_LEFT,
    cmd(0x1d, 0x76, 0x30, 0x00),
    cmd(widthBytes & 0xff, (widthBytes >> 8) & 0xff),
    cmd(h & 0xff, (h >> 8) & 0xff),
    data,
    line('')
  );
}

let logoPromise = null;
function loadLogo() {
  if (!logoPromise) {
    logoPromise = new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => { logoPromise = null; reject(new Error('Logo gagal dimuat')); };
      img.src = ikmLogoUrl;
    });
  }
  return logoPromise;
}

/** Kecilkan font sampai teks muat maxW. */
function fitFont(ctx, str, weight, px, minPx, maxW) {
  let size = px;
  ctx.font = `${weight} ${size}px Arial, Helvetica, sans-serif`;
  while (size > minPx && ctx.measureText(str).width > maxW) {
    size -= 1;
    ctx.font = `${weight} ${size}px Arial, Helvetica, sans-serif`;
  }
  return ctx.font;
}

/** Header: logo IKM | nama PT + tagline, lalu telepon & alamat — dirender ke raster. */
async function renderHeaderRaster(dots) {
  const s = dots / 384;
  const logo = await loadLogo();
  const pad = Math.round(4 * s);
  const logoH = Math.round(78 * s);
  const logoW = Math.round(logoH * (logo.naturalWidth / logo.naturalHeight));
  const gap = Math.round(8 * s);
  const dividerX = pad + logoW + gap;
  const textX = dividerX + Math.round(3 * s) + gap;
  const maxTextW = dots - textX - pad;

  const canvas = document.createElement('canvas');
  canvas.width = dots;
  let ctx = canvas.getContext('2d');

  const nameFont = fitFont(ctx, IKM_COMPANY.name1, 'bold', Math.round(23 * s), 12, maxTextW);
  const nameFont2 = fitFont(ctx, IKM_COMPANY.name2, 'bold', Math.round(23 * s), 12, maxTextW);
  const tagFont = fitFont(ctx, IKM_COMPANY.tagline, '', Math.round(16 * s), 10, maxTextW);
  const nameSize = Math.min(parseInt(nameFont.match(/(\d+)px/)[1], 10), parseInt(nameFont2.match(/(\d+)px/)[1], 10));
  const tagSize = parseInt(tagFont.match(/(\d+)px/)[1], 10);

  // Kontak: satu baris jika muat, kalau tidak dipisah telepon / alamat
  const contactPx = Math.round(15 * s);
  ctx.font = `${contactPx}px Arial, Helvetica, sans-serif`;
  const oneLine = `Telp. ${IKM_COMPANY.phone}  |  ${IKM_COMPANY.address}`;
  const contactLines = ctx.measureText(oneLine).width <= dots - pad * 2
    ? [oneLine]
    : [`Telp. ${IKM_COMPANY.phone}`, IKM_COMPANY.address];
  const contactFonts = contactLines.map(l => fitFont(ctx, l, '', contactPx, 10, dots - pad * 2));
  const contactLineH = Math.round(contactPx * 1.35);

  const topH = Math.max(logoH, Math.round(nameSize * 2.3 + tagSize * 1.3));
  const height = pad + topH + Math.round(10 * s) + contactLines.length * contactLineH + pad;
  canvas.height = height;
  ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, dots, height);
  ctx.fillStyle = '#000000';
  ctx.textBaseline = 'top';

  ctx.drawImage(logo, pad, pad + Math.round((topH - logoH) / 2), logoW, logoH);
  ctx.fillRect(dividerX, pad + 2, Math.max(2, Math.round(3 * s)), topH - 4);

  const blockH = nameSize * 2.3 + tagSize * 1.3;
  let y = pad + Math.round((topH - blockH) / 2);
  ctx.font = `bold ${nameSize}px Arial, Helvetica, sans-serif`;
  ctx.fillText(IKM_COMPANY.name1, textX, y);
  y += Math.round(nameSize * 1.15);
  ctx.fillText(IKM_COMPANY.name2, textX, y);
  y += Math.round(nameSize * 1.15);
  ctx.font = tagFont;
  ctx.fillText(IKM_COMPANY.tagline, textX, y);

  y = pad + topH + Math.round(10 * s);
  ctx.textAlign = 'center';
  contactLines.forEach((l, i) => {
    ctx.font = contactFonts[i];
    ctx.fillText(l, dots / 2, y);
    y += contactLineH;
  });

  return canvasToRaster(canvas);
}

function renderHeaderFallback(chars) {
  const center = (s) => concat(ALIGN_CENTER, line(String(s).slice(0, chars)));
  return concat(
    resetStyle(), BOLD_ON, SIZE_TALL, center('IKM'), SIZE_NORMAL,
    center(`${IKM_COMPANY.name1} ${IKM_COMPANY.name2}`), BOLD_OFF,
    center(IKM_COMPANY.tagline),
    ...wrapText(`Telp. ${IKM_COMPANY.phone} | ${IKM_COMPANY.address}`, chars).map(center),
    resetStyle()
  );
}

function buildTextRow(row, chars) {
  const parts = [resetStyle(), row.align === 'center' ? ALIGN_CENTER : ALIGN_LEFT];
  parts.push(row.size === 'huge' ? SIZE_HUGE : row.size === 'tall' ? SIZE_TALL : SIZE_NORMAL);
  parts.push(row.bold ? BOLD_ON : BOLD_OFF);
  const maxLen = row.size === 'huge' ? Math.floor(chars / 2) : chars;
  // Judul besar: rapatkan jarak baris (ESC 3 n, huruf 2x tingginya ±48 dot), lalu kembali ke default (ESC 2)
  if (row.size === 'huge') parts.push(LINE_SPACING_TIGHT);
  wrapText(row.text, maxLen).forEach((l) => parts.push(line(l)));
  if (row.size === 'huge') parts.push(LINE_SPACING_DEFAULT);
  parts.push(resetStyle());
  return concat(...parts);
}

export async function buildEscPosNotaSerahTerima(data, paper = '58') {
  const { chars, dots } = paperOf(paper);
  const rows = buildNotaSerahTerimaModel(data, paper);
  const segments = [initFor(dots), resetStyle()];

  for (const row of rows) {
    if (row.type === 'blank') segments.push(line(''));
    else if (row.type === 'dash') segments.push(concat(resetStyle(), line((row.char || '-').repeat(chars))));
    else if (row.type === 'header') {
      try {
        segments.push(await renderHeaderRaster(dots));
      } catch (err) {
        console.warn('Header raster gagal, fallback teks:', err);
        segments.push(renderHeaderFallback(chars));
      }
      segments.push(resetStyle());
    } else segments.push(buildTextRow(row, chars));
  }

  segments.push(concat(FEED_BEFORE_CUT, CUT));
  return concat(...segments);
}
