/* 探针专用 preload：把 window.api 换成可切换状态的假实现
 * （真实 preload 用 contextBridge 暴露的对象是只读的，无法在页面里替换） */
const { contextBridge } = require('electron');

let hasGuard = false;
let setupPayload = null;

contextBridge.exposeInMainWorld('api', {
  __mode: (v) => { hasGuard = !!v; setupPayload = null; },
  __setupPayload: () => setupPayload,
  guardInfo: async () => ({ hasPassword: hasGuard, user: hasGuard ? '我' : '', enabled: false }),
  fortressGet: async () => ({ state: 'off', archive: [], violations: 0 }),
  fortressTick: async () => ({ view: { state: 'off', archive: [], violations: 0 }, tick: {} }),
  fortressSetup: async (opts) => {
    setupPayload = opts;
    return { ok: true, unified: true, recoveryCode: hasGuard ? '' : 'PQ-TEST-AAAA-BBBB', line: '堡垒落成' };
  },
  onRuleAction: () => () => {},
  onRuleMood: () => () => {},
  onFortressLock: () => () => {},
  onFortressNotice: () => () => {},
  onUpdateStage: () => () => {},
});
