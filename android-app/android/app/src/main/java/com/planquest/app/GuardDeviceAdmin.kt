package com.planquest.app

import android.app.admin.DeviceAdminReceiver
import android.content.Context
import android.content.Intent
import android.widget.Toast

/* 设备管理员：激活后设置页「卸载 / 强制停止 / 清除数据」变灰，增加误触成本。
 * 明确不承诺"无法卸载"——用户仍可在 设置→安全→设备管理员 取消，或安全模式卸载。
 * 文案按阿刺口径：拆家可以，但白名单没了、任务还在。 */
class GuardDeviceAdmin : DeviceAdminReceiver() {
    override fun onEnabled(context: Context, intent: Intent) {
        super.onEnabled(context, intent)
        Toast.makeText(
            context,
            "L4 加摩擦已授权：违规时会自动锁屏、临时禁用摄像头。随时可在 设置→安全→设备管理员 取消；取消后自动回落 L3 回桌面。",
            Toast.LENGTH_LONG
        ).show()
    }

    override fun onDisableRequested(context: Context, intent: Intent): CharSequence? {
        return "取消管理员 = 拆堡垒。任务还给你留着，但白名单会清零，要重新设。确定拆吗？"
    }

    override fun onDisabled(context: Context, intent: Intent) {
        super.onDisabled(context, intent)
        GuardianStore.setFortress(context, false)
        Toast.makeText(context, "堡垒已拆。白名单清零，任务数据没动。", Toast.LENGTH_LONG).show()
    }
}
