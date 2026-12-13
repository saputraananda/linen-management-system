import { createPortal } from 'react-dom';
import useBodyScrollLock from '../utils/useBodyScrollLock';

// Pembungkus modal standar: dirender ke document.body (di atas header/sidebar) dan mengunci scroll halaman
export default function ModalPortal({ children }) {
  useBodyScrollLock(true);
  return createPortal(children, document.body);
}
