import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import { Access } from './components/Access';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Access />
  </StrictMode>,
);
