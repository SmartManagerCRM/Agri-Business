import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './styles.css';
import i18n, { applyLang, type Lang } from './i18n';
import App from './App';
applyLang(i18n.language as Lang);
createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);
