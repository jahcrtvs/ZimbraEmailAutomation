import { contextBridge, ipcRenderer } from "electron";

async function call(channel, ...args) {
  const r = await ipcRenderer.invoke(channel, ...args);
  if (r.ok) return r.value;
  // contextBridge strips custom props (like .code) from Error objects; a plain object survives.
  throw { code: r.error.code, message: r.error.message };
}
const on = channel => cb => {
  const fn = (_e, payload) => cb(payload);
  ipcRenderer.on(channel, fn);
  return () => ipcRenderer.removeListener(channel, fn);
};

contextBridge.exposeInMainWorld("api", {
  store: { load: () => call("store:load"), save: (name, data) => call("store:save", name, data) },
  schedule: {
    upsert: item => call("schedule:upsert", item),
    setStatus: (id, status) => call("schedule:setStatus", id, status),
    onChanged: on("schedule:changed")
  },
  update: { check: () => call("update:check"), download: () => call("update:download") },
  notifications: {
    addError: (title, body) => call("notifications:addError", { title, body }),
    markAllRead: () => call("notifications:markAllRead"),
    clear: () => call("notifications:clear"),
    onChanged: on("notifications:changed")
  },
  missed: { check: o => call("missed:check", o), dismiss: date => call("missed:dismiss", date) },
  checkin: { onOpen: on("checkin:open"), ready: () => ipcRenderer.send("page:ready") },
  logError: e => call("log:error", e),
  generate: p => call("ai:generate", p),
  onGenerateProgress: on("ai:progress"),
  slides: { pick: () => call("slides:pick"), sort: p => call("slides:sort", p) },
  localStatus: () => call("ai:status"),
  testAI: provider => call("ai:test", provider),
  setApiKey: (key, provider) => call("ai:setKey", key, provider),
  zimbra: {
    check: () => call("zimbra:check"),
    prepare: p => call("zimbra:prepare", p),
    open: () => call("zimbra:open"),
    onStep: on("prepare:step")
  }
});
