/* 网页版守护适配层：纯浏览器环境没有原生能力，全部降级为「不支持」，
   保证 pq-core 调用时不抛异常（安卓版用的是 native-guard.js，两者不要混用）。 */
'use strict';

(function () {
  const NO = () => ({ ok: false, message: '网页版不支持系统级守护' });

  window.NativeGuard = {
    capabilities: () => ({ available: false, web: true }),

    setEnabled: NO,
    setLists: NO,
    grantTicket: NO,
    listWindowApps: async () => [],
    notify: NO,
    setEyeCare: NO,
    skipEyeCare: NO,
    eyeCareDone: NO,
    eyeCareInfo: async () => ({ enabled: false, phase: 'idle', endsAt: 0 }),
    requestUsageAccess: NO,
    requestOverlay: NO,
    showBlock: NO,
    goHome: NO,

    /* 原生堡垒：网页端无系统级能力，全部降级 */
    fortressInfo: async () => ({ on: false, locked: false, remainMs: 0, attemptsLeft: 3, deviceAdmin: false, usageStats: false, serviceRunning: false }),
    fortressSet: NO,
    fortressVerify: async () => ({ ok: false, message: '网页版不支持系统级堡垒' }),
    fortressAttemptStatus: async () => ({ locked: false, remainMs: 0, attemptsLeft: 3 }),
    fortressPause: NO,
    requestDeviceAdmin: NO,
    removeDeviceAdmin: NO,
    /* L1~L4 处置等级：网页版无系统级能力，全部降级 */
    setEnforceLevel: NO,
    enforceInfo: async () => ({ level: 1, deviceAdmin: false }),
    lockScreen: NO,
    setCameraDisabled: NO,
    fortressRecoveryInfo: async () => ({ hasRecovery: false, cooldownUntil: 0 }),
    fortressRecover: async () => ({ ok: false }),
    fortressMeltRequest: async () => ({ ok: false }),

    onUnlisted: () => () => {},
    onEyeCare: () => () => {},
    _onViolation: () => () => {},
  };
})();
