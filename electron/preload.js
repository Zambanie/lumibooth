const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('lumibooth', {
  listEvents: () => ipcRenderer.invoke('event:list'),
  getEvent: (eventId) => ipcRenderer.invoke('event:get', eventId),
  saveEvent: (eventObj) => ipcRenderer.invoke('event:save', eventObj),
  deleteEvent: (eventId) => ipcRenderer.invoke('event:delete', eventId),
  duplicateEvent: (eventId) => ipcRenderer.invoke('event:duplicate', eventId),
  getPaymentProviderInfo: () => ipcRenderer.invoke('payment:provider-info'),
  createPayment: (payload) => ipcRenderer.invoke('payment:create', payload),
  getPaymentStatus: (payload) => ipcRenderer.invoke('payment:status', payload),
  customerConfirmPayment: (payload) => ipcRenderer.invoke('payment:customer-confirm', payload),
  adminApprovePayment: (payload) => ipcRenderer.invoke('payment:admin-approve', payload),
  adminRejectPayment: (payload) => ipcRenderer.invoke('payment:admin-reject', payload),
  verifyStaffPin: (payload) => ipcRenderer.invoke('payment:verify-staff-pin', payload),
  canStartSession: (payload) => ipcRenderer.invoke('session:can-start', payload),
  listPayments: (eventId) => ipcRenderer.invoke('payment:list', eventId),
  listAllPayments: () => ipcRenderer.invoke('payment:list-all'),
  printAuthorized: (payload) => ipcRenderer.invoke('printer:print-authorized', payload),
  getSettings: () => ipcRenderer.invoke('settings:get'),
  saveSettings: (patch) => ipcRenderer.invoke('settings:save', patch),
  chooseFolder: (title) => ipcRenderer.invoke('dialog:choose-folder', title),
  chooseImageFile: (title) => ipcRenderer.invoke('dialog:choose-image', title),
  decodeQris: (dataUrl) => ipcRenderer.invoke('qris:decode', dataUrl),
  getDanaWebhookInfo: () => ipcRenderer.invoke('payment:dana-webhook-info'),
  getDriveStatus: () => ipcRenderer.invoke('drive:status'),
  connectDrive: () => ipcRenderer.invoke('drive:connect'),
  disconnectDrive: () => ipcRenderer.invoke('drive:disconnect'),
  onDriveSessionLink: (callback) => {
    const listener = (_event, data) => callback(data);
    ipcRenderer.on('drive:session-link', listener);
    return () => ipcRenderer.removeListener('drive:session-link', listener);
  },
  onDriveStatus: (callback) => {
    const listener = (_event, data) => callback(data);
    ipcRenderer.on('drive:status', listener);
    return () => ipcRenderer.removeListener('drive:status', listener);
  },
  openOutputFolder: () => ipcRenderer.invoke('shell:open-output'),
  openExternalUrl: (url) => ipcRenderer.invoke('shell:open-external', url),
  getServerInfo: () => ipcRenderer.invoke('server:info'),
  generateQr: (text) => ipcRenderer.invoke('qr:generate', text),
  saveSession: (payload) => ipcRenderer.invoke('session:save', payload),
  listSessions: () => ipcRenderer.invoke('session:list'),
  getSessionDetail: (sessionId) => ipcRenderer.invoke('session:detail', sessionId),
  deleteSession: (sessionId) => ipcRenderer.invoke('session:delete', sessionId),
  listPrinters: () => ipcRenderer.invoke('printer:list'),
  printPhoto: (payload) => ipcRenderer.invoke('printer:print', payload),
  encodeGif: (payload) => ipcRenderer.invoke('gif:encode', payload),
  toggleFullscreen: (flag) => ipcRenderer.invoke('window:fullscreen', flag),
  onHotFolderPhoto: (callback) => {
    const listener = (_event, data) => callback(data);
    ipcRenderer.on('hotfolder:new-photo', listener);
    return () => ipcRenderer.removeListener('hotfolder:new-photo', listener);
  },
  onTunnelStatus: (callback) => {
    const listener = (_event, data) => callback(data);
    ipcRenderer.on('tunnel:status', listener);
    return () => ipcRenderer.removeListener('tunnel:status', listener);
  },
});
