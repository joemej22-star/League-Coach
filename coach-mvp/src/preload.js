'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('coach', {
  getGameState: () => ipcRenderer.invoke('game:get-state'),
  getMatchHistory: () => ipcRenderer.invoke('match:get-history'),
  saveMatchNotes: (payload) => ipcRenderer.invoke('match:save-notes', payload),
  saveFocusRating: (payload) => ipcRenderer.invoke('match:save-focus-rating', payload),
  backupMatches: () => ipcRenderer.invoke('backup:export'),
  restoreBackup: () => ipcRenderer.invoke('backup:import'),
  exportMatches: () => ipcRenderer.invoke('match:export'),
  getHistoryLimit: () => ipcRenderer.invoke('history-limit:get'),
  saveHistoryLimit: (limit) => ipcRenderer.invoke('history-limit:save', limit),
  getNudgeSettings: () => ipcRenderer.invoke('nudges:get'),
  saveNudgeSettings: (settings) => ipcRenderer.invoke('nudges:save', settings),
  getAutoReview: () => ipcRenderer.invoke('auto:get'),
  saveAutoReview: (enabled) => ipcRenderer.invoke('auto:save', enabled),
  getReviewLanguage: () => ipcRenderer.invoke('language:get'),
  saveReviewLanguage: (language) => ipcRenderer.invoke('language:save', language),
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
  getAlwaysOnTop: () => ipcRenderer.invoke('window:get-pin'),
  setAlwaysOnTop: (enabled) => ipcRenderer.invoke('window:set-pin', enabled),
  minimize: () => ipcRenderer.invoke('window:minimize'),
  hide: () => ipcRenderer.invoke('window:close')
});
