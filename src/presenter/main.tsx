import React from 'react';
import { createRoot } from 'react-dom/client';
import { Presenter } from './ui/Presenter';
import '../presenter.css';

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <Presenter />
  </React.StrictMode>,
);
