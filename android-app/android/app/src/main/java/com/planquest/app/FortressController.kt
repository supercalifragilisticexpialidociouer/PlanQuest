package com.planquest.app

import android.app.ActivityManager
import android.app.AlarmManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.widget.Toast

/* 安卓堡垒 · 拦截控制器（对应方案里的 UsageMonitor + BlockController）
 * - 复用 GuardianService 的 8 秒轮询，堡垒开启时命中黑名单 → 回桌面
 * - 不硬杀别人进程（普通权限做不到也不该做），只做软强制 + 记违规
 * - AlarmManager 兜底：服务被系统回收时 500ms 后自拉（单进程自拉，不双进程互拉） */
object FortressController {

    /* 最近一次拦截时间，避免 8 秒内反复弹 */
    private var lastBlockAt = 0L

    /* 由 GuardianService.tick 调用：pkg 是检测到的前台包名 */
    fun onForeground(ctx: Context, pkg: String) {
        if (!GuardianStore.fortressOn(ctx)) return
        if (pkg == ctx.packageName) return
        val label = pkg.lowercase()
        val black = GuardianStore.list(ctx, "blacklist")
        val gray = GuardianStore.list(ctx, "graylist")
        val isBlack = black.contains(label)
        val isGray = gray.contains(label)
        if (!isBlack && !isGray) return
        // 临时放行（娱乐券）：仅灰名单受 allowUntil 影响，黑名单不受
        if (isGray && !isBlack && System.currentTimeMillis() < GuardianStore.allowUntil(ctx)) return
        val now = System.currentTimeMillis()
        if (now - lastBlockAt < 4000L) return
        lastBlockAt = now
        enforce(ctx, pkg, if (isBlack) "black" else "gray")
    }

    /* 违规处置：按等级执行。等级来自 GuardianStore.enforceLevel（1~4，全端同一套口径）。
     *  L1 提醒     —— 仅通知 + 记录违规，不打断当前应用
     *  L2 遮挡     —— BlockActivity 挡住屏幕，给「回桌面 / 回打卡」
     *  L3 回桌面   —— Intent.ACTION_MAIN + HOME 直接踢出去（强度低）
     *  L4 加摩擦   —— 回桌面 + DeviceAdmin 锁屏 / 禁用摄像头（强硬，需用户授权，
     *                 强度中）；未授权设备管理员时自动回落 L3，并提示去授权
     * 无论哪一档，违规都会通知 JS 记账（扣里程 / 负分升黑，沿用既有规则）。 */
    private fun enforce(ctx: Context, pkg: String, list: String) {
        val level = GuardianStore.enforceLevel(ctx)
        val dpm = ctx.getSystemService(Context.DEVICE_POLICY_SERVICE) as android.app.admin.DevicePolicyManager
        val admin = android.content.ComponentName(ctx, GuardDeviceAdmin::class.java)
        val deviceAdminOn = try { dpm.isAdminActive(admin) } catch (_: Exception) { false }

        when (level) {
            1 -> { /* L1：只记账，不打断；不弹屏、不回桌面 */ }
            2 -> showBlockScreen(ctx, pkg)
            3 -> goHomeThenBlock(ctx, pkg)              // L3：直接踢回桌面
            4 -> {
                if (deviceAdminOn) {
                    // L4：先回桌面，再上摩擦（锁屏 + 禁摄像头），最后留拦截页
                    goHomeOnly(ctx)
                    addFriction(ctx, dpm, admin)
                } else {
                    // 没授权 → 回落 L3，并引导去守护页授权
                    goHomeThenBlock(ctx, pkg)
                    Handler(Looper.getMainLooper()).post {
                        Toast.makeText(ctx, "想上最强的 L4 拦截？先去守护页授权设备管理员。", Toast.LENGTH_LONG).show()
                    }
                }
            }
            else -> goHomeThenBlock(ctx, pkg)
        }

        // 通知 JS 记违规（扣里程 / 里程负 → 灰升黑，沿用既有规则）
        val d = com.getcapacitor.JSObject().apply {
            put("pkg", pkg)
            put("list", list)
            put("time", java.text.SimpleDateFormat("HH:mm", java.util.Locale.CHINA).format(java.util.Date()))
            put("level", level)
        }
        GuardianPluginBridge.emit("violation", d)
    }

    /* L4 加摩擦：锁屏 + 禁用摄像头（调用前须确认已授权 DeviceAdmin） */
    private fun addFriction(ctx: Context, dpm: android.app.admin.DevicePolicyManager, admin: android.content.ComponentName) {
        try { dpm.lockNow() } catch (_: Exception) {}            // 锁屏
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
                dpm.setCameraDisabled(admin, true)               // 禁用摄像头
            }
        } catch (_: Exception) {}
    }

    private fun goHomeOnly(ctx: Context) {
        val home = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME)
        home.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        try { ctx.startActivity(home) } catch (_: Exception) {}
    }

    private fun goHomeThenBlock(ctx: Context, pkg: String) {
        goHomeOnly(ctx)
        Handler(Looper.getMainLooper()).post {
            Toast.makeText(ctx, "哟，堡垒开着呢，这就想跑？回桌面，谢谢。", Toast.LENGTH_LONG).show()
        }
        showBlockScreen(ctx, pkg)
    }

    private fun showBlockScreen(ctx: Context, pkg: String) {
        val block = Intent(ctx, BlockActivity::class.java)
        block.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)
        block.putExtra("pkg", pkg)
        try { ctx.startActivity(block) } catch (_: Exception) {}
    }

    /* AlarmManager 兜底自拉：服务 onTaskRemoved 里调用，500ms 后重启前台服务 */
    fun scheduleSelfRestart(ctx: Context) {
        try {
            val i = Intent(ctx, GuardianService::class.java)
            val flags = if (Build.VERSION.SDK_INT >= 31)
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            else PendingIntent.FLAG_UPDATE_CURRENT
            val pi = PendingIntent.getService(ctx, 9001, i, flags)
            val am = ctx.getSystemService(Context.ALARM_SERVICE) as AlarmManager
            val at = System.currentTimeMillis() + 500L
            if (Build.VERSION.SDK_INT >= 23) am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi)
            else am.setExact(AlarmManager.RTC_WAKEUP, at, pi)
        } catch (_: Exception) {}
    }

    /* 判断服务是否存活 */
    fun isServiceRunning(ctx: Context): Boolean {
        val am = ctx.getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager
        @Suppress("DEPRECATION")
        for (s in am.getRunningServices(Int.MAX_VALUE)) {
            if (GuardianService::class.java.name == s.service.className) return true
        }
        return false
    }
}
