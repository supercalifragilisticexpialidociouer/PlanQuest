package com.planquest.app

import android.app.Activity
import android.app.ActivityManager
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.PowerManager
import android.provider.Settings
import com.getcapacitor.JSArray
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin

/* 守护插件：JS 层（pq-core / api-bridge）通过 window.NativeGuard 调用。
 * 职责：启停守护服务、同步名单、娱乐券、护眼模式开关、
 *       前台应用检测（UsageStats）、屏幕锁定检测（无障碍由 JS 引导开启）。 */
@CapacitorPlugin(name = "NativeGuard")
class GuardPlugin : Plugin() {

    override fun load() {
        Instance = this
    }

    companion object {
        var Instance: GuardPlugin? = null
    }

    fun capabilities(): JSObject = JSObject().apply {
        put("available", true)
        put("usageStats", hasUsageStats())
        put("deviceAdmin", isDeviceAdmin())
        put("overlay", Settings.canDrawOverlays(context))
        put("exactAlarm", if (Build.VERSION.SDK_INT >= 31) {
            val am = context.getSystemService(Context.ALARM_SERVICE) as android.app.AlarmManager
            am.canScheduleExactAlarms()
        } else true)
    }

    private fun hasUsageStats(): Boolean {
        val am = context.getSystemService(Context.USAGE_STATS_SERVICE) as android.app.usage.UsageStatsManager
        val now = System.currentTimeMillis()
        return am.queryEvents(now - 60_000L, now).hasNextEvent()
    }

    @PluginMethod
    fun capabilities(call: PluginCall) { call.resolve(capabilities()) }

    @PluginMethod
    fun setEnabled(call: PluginCall) {
        val on = call.getBoolean("on", false) == true
        GuardianStore.setEnabled(context, on)
        GuardianService.startOrStop(context, on)
        call.resolve()
    }

    /* 开机自启开关：BOOT_COMPLETED 时拉起提醒服务 */
    @PluginMethod
    fun setAutoStart(call: PluginCall) {
        val on = call.getBoolean("on", false) == true
        GuardianStore.setAutoStart(context, on)
        call.resolve()
    }

    @PluginMethod
    fun autoStartInfo(call: PluginCall) {
        call.resolve(JSObject().put("on", GuardianStore.autoStartOn(context)))
    }

    @PluginMethod
    fun setLists(call: PluginCall) {
        val lists = call.getObject("lists") ?: JSObject()
        GuardianStore.saveLists(context, lists)
        call.resolve()
    }

    @PluginMethod
    fun grantTicket(call: PluginCall) {
        val minutes = (call.getInt("minutes", 30) ?: 30).toLong()
        GuardianStore.setAllowUntil(context, System.currentTimeMillis() + minutes * 60_000)
        call.resolve()
    }

    /* 最近在前台出现过的应用（供守护页“进程扫描”展示） */
    @PluginMethod
    fun listWindowApps(call: PluginCall) {
        if (!hasUsageStats()) {
            call.reject("需要“使用情况访问”权限")
            return
        }
        val usm = context.getSystemService(Context.USAGE_STATS_SERVICE) as android.app.usage.UsageStatsManager
        val now = System.currentTimeMillis()
        val events = usm.queryEvents(now - 30 * 60_000L, now)
        val order = ArrayList<String>()
        val seen = HashSet<String>()
        val ev = android.app.usage.UsageEvents.Event()
        while (events.hasNextEvent()) {
            events.getNextEvent(ev)
            if (ev.eventType == android.app.usage.UsageEvents.Event.ACTIVITY_RESUMED) {
                if (seen.add(ev.packageName)) order.add(ev.packageName)
            }
        }
        val pm = context.packageManager
        val white = GuardianStore.list(context, "whitelist")
        val gray = GuardianStore.list(context, "graylist")
        val black = GuardianStore.list(context, "blacklist")
        val arr = JSArray()
        for (pkg in order.take(30)) {
            val label = try { pm.getApplicationLabel(pm.getApplicationInfo(pkg, 0)).toString() } catch (e: Exception) { pkg }
            val o = JSObject()
            o.put("name", label.lowercase())
            o.put("pkg", pkg)
            o.put("list", when {
                white.contains(label.lowercase()) -> "white"
                gray.contains(label.lowercase()) -> "gray"
                black.contains(label.lowercase()) -> "black"
                else -> "unlisted"
            })
            arr.put(o)
        }
        call.resolve(JSObject().put("apps", arr))
    }

    @PluginMethod
    fun notify(call: PluginCall) {
        /* 到点提醒：走带「完成 / 稍后」按钮的那条通道，id 与闹钟一致才能互相覆盖不重复 */
        val planId = call.getString("planId", "") ?: ""
        val id = call.getString("id")
            ?: (if (planId.isNotEmpty()) planId + "@" + java.text.SimpleDateFormat("yyyy-MM-dd", java.util.Locale.CHINA).format(java.util.Date()) else "js-" + System.currentTimeMillis())
        ReminderNotifications.show(
            context, id,
            call.getString("title", "PlanQuest 提醒") ?: "PlanQuest 提醒",
            call.getString("body", "") ?: "",
            planId
        )
        call.resolve()
    }

    /* ---------------- 护眼模式 ---------------- */
    @PluginMethod
    fun setEyeCare(call: PluginCall) {
        val on = call.getBoolean("on", false) == true
        val opts = call.getObject("opts") ?: JSObject()
        GuardianStore.saveEyeCare(
            context, on,
            (opts.optLong("exerciseMs", 252000L)),
            (opts.optLong("restMs", 600000L)),
            (opts.optLong("intervalMs", 3600000L))
        )
        // JS 已验证守护密码，同步一份给原生（护眼悬浮窗上的“跳过”要用）
        val pw = call.getString("password", "") ?: ""
        if (pw.isNotEmpty()) GuardianStore.saveHash(context, GuardianStore.salt(context).ifEmpty { "js" }, pw)
        if (on) GuardianService.startOrStop(context, true)
        EyeCareScheduler.reschedule(context)
        call.resolve()
    }

    @PluginMethod
    fun skipEyeCare(call: PluginCall) { EyeCareActivity.dismissCurrent(); call.resolve() }

    @PluginMethod
    fun eyeCareDone(call: PluginCall) { EyeCareActivity.dismissCurrent(); EyeCareScheduler.reschedule(context); call.resolve() }

    @PluginMethod
    fun eyeCareInfo(call: PluginCall) {
        call.resolve(JSObject().apply {
            put("enabled", GuardianStore.eyeCareOn(context))
            put("phase", EyeCareActivity.currentPhase())
            put("endsAt", EyeCareActivity.currentEndsAt())
            put("nextAt", GuardianStore.eyeNextAt(context))
        })
    }

    @PluginMethod
    fun showEyeCare(call: PluginCall) {
        val i = Intent(context, EyeCareActivity::class.java)
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        context.startActivity(i)
        call.resolve()
    }

    /* ---------------- 违规处置 ---------------- */
    @PluginMethod
    fun goHome(call: PluginCall) {
        val i = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME)
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        context.startActivity(i)
        call.resolve()
    }

    @PluginMethod
    fun showBlock(call: PluginCall) {
        val i = Intent(context, BlockActivity::class.java)
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        i.putExtra("pkg", call.getString("pkg", "") ?: "")
        context.startActivity(i)
        call.resolve()
    }

    /* JS 发起（已验证守护密码） */
    @PluginMethod
    fun requestUsageAccess(call: PluginCall) {
        val i = Intent(Settings.ACTION_USAGE_ACCESS_SETTINGS)
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        context.startActivity(i)
        call.resolve()
    }

    @PluginMethod
    fun requestOverlay(call: PluginCall) {
        if (!Settings.canDrawOverlays(context)) {
            val i = Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, Uri.parse("package:" + context.packageName))
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            context.startActivity(i)
        }
        call.resolve()
    }

    /* ---------------- 安卓原生堡垒 ---------------- */

    @PluginMethod
    fun fortressInfo(call: PluginCall) {
        val st = GuardianStore.pwdAttemptStatus(context)
        call.resolve(JSObject().apply {
            put("on", GuardianStore.fortressOn(context))
            put("locked", st.optBoolean("locked"))
            put("remainMs", st.optLong("remainMs"))
            put("attemptsLeft", st.optInt("attemptsLeft"))
            put("deviceAdmin", isDeviceAdmin())
            put("usageStats", hasUsageStats())
            put("serviceRunning", FortressController.isServiceRunning(context))
        })
    }

    /* 堡垒开关：on=true 时确保前台服务在跑；原生层只记镜像，数据源仍是 JS pq-fortress */
    @PluginMethod
    fun fortressSet(call: PluginCall) {
        val on = call.getBoolean("on", false) == true
        GuardianStore.setFortress(context, on)
        if (on) {
            GuardianService.startOrStop(context, true)
        } else {
            GuardianStore.resetPwdAttempts(context)
            // 服务可能还因普通守护/护眼需要继续跑，这里不强行 stop，由 setEnabled 统一管
            if (!GuardianStore.isEnabled(context) && !GuardianStore.eyeCareOn(context)) {
                GuardianService.startOrStop(context, false)
            }
        }
        call.resolve(JSObject().put("ok", true))
    }

    /* 堡垒密码校验（3错锁5分钟，落盘 + 时间回拨防护） */
    @PluginMethod
    fun fortressVerify(call: PluginCall) {
        val pw = call.getString("password", "") ?: ""
        val r = GuardianStore.verifyGuarded(context, pw)
        call.resolve(JSObject().apply {
            put("ok", r.optBoolean("ok"))
            put("locked", r.optBoolean("locked"))
            put("remainMs", r.optLong("remainMs"))
            put("attemptsLeft", r.optInt("attemptsLeft"))
        })
    }

    @PluginMethod
    fun fortressAttemptStatus(call: PluginCall) {
        val st = GuardianStore.pwdAttemptStatus(context)
        call.resolve(JSObject().apply {
            put("locked", st.optBoolean("locked"))
            put("remainMs", st.optLong("remainMs"))
            put("attemptsLeft", st.optInt("attemptsLeft"))
        })
    }

    /* 暂停堡垒：临时放行 N 分钟（写 allowUntil，黑名单不受影响） */
    @PluginMethod
    fun fortressPause(call: PluginCall) {
        val minutes = (call.getInt("minutes", 15) ?: 15).toLong()
        GuardianStore.setAllowUntil(context, System.currentTimeMillis() + minutes * 60_000)
        call.resolve(JSObject().put("ok", true))
    }

    /* ---------------- 违规处置等级 L1~L4（全端同一口径） ----------------
     * L1 提醒 / L2 遮挡 / L3 回桌面 / L4 加摩擦（锁屏+禁摄像头，需 DeviceAdmin） */

    /* 设置等级（JS 侧 pq-fortress 是数据源，这里存原生镜像） */
    @PluginMethod
    fun setEnforceLevel(call: PluginCall) {
        val level = (call.getInt("level", 3) ?: 3).coerceIn(1, 4)
        GuardianStore.setEnforceLevel(context, level)
        call.resolve(JSObject().put("level", level))
    }

    /* 读取等级 + 是否能用 L4（已授权 DeviceAdmin） */
    @PluginMethod
    fun enforceInfo(call: PluginCall) {
        call.resolve(JSObject().apply {
            put("level", GuardianStore.enforceLevel(context))
            put("deviceAdmin", isDeviceAdmin())
        })
    }

    /* L4 加摩擦单命令：锁屏 + 禁摄像头（未授权则拒绝，交给 JS 走授权引导） */
    @PluginMethod
    fun lockScreen(call: PluginCall) {
        if (!isDeviceAdmin()) { call.reject("未授权设备管理员，无法锁屏"); return }
        try {
            val dpm = context.getSystemService(Context.DEVICE_POLICY_SERVICE) as android.app.admin.DevicePolicyManager
            dpm.lockNow()
            call.resolve(JSObject().put("ok", true))
        } catch (e: Exception) { call.reject("锁屏失败：" + (e.message ?: "")) }
    }

    @PluginMethod
    fun setCameraDisabled(call: PluginCall) {
        if (!isDeviceAdmin()) { call.reject("未授权设备管理员，无法禁用摄像头"); return }
        try {
            val dpm = context.getSystemService(Context.DEVICE_POLICY_SERVICE) as android.app.admin.DevicePolicyManager
            val admin = android.content.ComponentName(context, GuardDeviceAdmin::class.java)
            val disabled = call.getBoolean("disabled", true) == true
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) dpm.setCameraDisabled(admin, disabled)
            call.resolve(JSObject().put("ok", true).put("disabled", disabled))
        } catch (e: Exception) { call.reject("摄像头操作失败：" + (e.message ?: "")) }
    }

    /* DeviceAdmin：激活后卸载/强制停止/清数据变灰（增加误触成本，不承诺无法卸载） */
    @PluginMethod
    fun requestDeviceAdmin(call: PluginCall) {
        val intent = Intent(android.app.admin.DevicePolicyManager.ACTION_ADD_DEVICE_ADMIN)
        intent.putExtra(android.app.admin.DevicePolicyManager.EXTRA_DEVICE_ADMIN,
            android.content.ComponentName(context, GuardDeviceAdmin::class.java))
        intent.putExtra(android.app.admin.DevicePolicyManager.EXTRA_ADD_EXPLANATION,
            "开启后卸载需多一道确认；任务数据不受影响，随时可取消。")
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        try { context.startActivity(intent); call.resolve(JSObject().put("ok", true)) }
        catch (e: Exception) { call.reject("无法激活设备管理员") }
    }

    @PluginMethod
    fun removeDeviceAdmin(call: PluginCall) {
        val dpm = context.getSystemService(Context.DEVICE_POLICY_SERVICE) as android.app.admin.DevicePolicyManager
        val cn = android.content.ComponentName(context, GuardDeviceAdmin::class.java)
        try { dpm.removeActiveAdmin(cn); call.resolve(JSObject().put("ok", true)) }
        catch (e: Exception) { call.reject("取消失败：" + (e.message ?: "")) }
    }

    private fun isDeviceAdmin(): Boolean {
        val dpm = context.getSystemService(Context.DEVICE_POLICY_SERVICE) as android.app.admin.DevicePolicyManager
        return dpm.isAdminActive(android.content.ComponentName(context, GuardDeviceAdmin::class.java))
    }

    /* 忘记密码：恢复码 / 72h 冷却 */
    @PluginMethod
    fun fortressRecoveryInfo(call: PluginCall) {
        call.resolve(JSObject().apply {
            put("hasRecovery", GuardianStore.hasRecovery(context))
            put("cooldownUntil", GuardianStore.cooldownUntil(context))
        })
    }

    @PluginMethod
    fun fortressRecover(call: PluginCall) {
        val code = call.getString("code", "") ?: ""
        if (GuardianStore.verifyRecovery(context, code)) {
            GuardianStore.resetPwdAttempts(context)
            call.resolve(JSObject().put("ok", true).put("needReset", true))
        } else call.resolve(JSObject().put("ok", false).put("reason", "恢复码不对"))
    }

    @PluginMethod
    fun fortressMeltRequest(call: PluginCall) {
        // 无恢复码 → 72h 冷却重设
        val until = System.currentTimeMillis() + 72 * 60 * 60 * 1000L
        GuardianStore.setCooldownUntil(context, until)
        call.resolve(JSObject().put("ok", true).put("cooldownUntil", until))
    }

    /* 前台服务把事件抛给 JS */
    fun emitToJs(name: String, data: JSObject) {
        notifyListeners(name, data)
    }
}
