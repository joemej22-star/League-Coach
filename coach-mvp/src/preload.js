'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('coach', {
  getGameState: () => ipcRenderer.invoke('game:get-state'),
  getMatchHistory: () => ipcRenderer.invoke('match:get-history'),
  saveMatchNotes: (payload) => ipcRenderer.invoke('match:save-notes', payload),
  deleteMatchHistory: () => ipcRenderer.invoke('match:delete'),
  getKeyStatus: () => ipcRenderer.invoke('key:status'),
  saveKey: (key) => ipcRenderer.invoke('key:save', key),
  removeKey: () => ipcRenderer.invoke('key:remove'),
  analyzeLastMatch: (payload) => ipcRenderer.invoke('coach:analyze', payload),
  minimize: () => ipcRenderer.invoke('window:minimize'),
  hide: () => ipcRenderer.invoke('window:close')
});
