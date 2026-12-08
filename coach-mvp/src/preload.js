'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('coach', {
  getGameState: () => ipcRenderer.invoke('game:get-state'),
  getMatchHistory: () => ipcRenderer.invoke('match:get-history'),
  saveMatchNotes: (payload) => ipcRenderer.invoke('match:save-notes', payload),
  saveFocusRating: (payload) => ipcRenderer.invoke('match:save-focus-rating', payload),
  exportMatches: () => ipcRenderer.invoke('match:export'),
  getAutoReview: () => ipcRenderer.invoke('auto:get'),
  saveAutoReview: (enabled) => ipcRenderer.invoke('auto:save', enabled),
  getReviewModel: () => ipcRenderer.invoke('model:get'),
  saveReviewModel: (model) => ipcRenderer.invoke('model:save', model),
  getReviewStyle: () => ipcRenderer.invoke('style:get'),
  saveReviewStyle: (style) => ipcRenderer.invoke('style:save', style),
  getFocus: () => ipcRenderer.invoke('focus:get'),
  saveFocus: (focus) => ipcRenderer.invoke('focus:save', focus),
  deleteMatch: (matchId) => ipcRenderer.invoke('match:delete-one', matchId),
  deleteMatchHistory: () => ipcRenderer.invoke('match:delete'),
  getKeyStatus: () => ipcRenderer.invoke('key:status'),
  saveKey: (key) => ipcRenderer.invoke('key:save', key),
  removeKey: () => ipcRenderer.invoke('key:remove'),
  reviewRecentMatches: () => ipcRenderer.invoke('coach:trend'),
  analyzeLastMatch: (payload) => ipcRenderer.invoke('coach:analyze', payload),
  minimize: () => ipcRenderer.invoke('window:minimize'),
  hide: () => ipcRenderer.invoke('window:close')
});
