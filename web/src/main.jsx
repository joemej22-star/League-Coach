import React from 'react';
import { createRoot } from 'react-dom/client';
import '../../coach-mvp/src/style.css';
import './web.css';
import { App } from './App.jsx';

createRoot(document.getElementById('root')).render(<App />);
