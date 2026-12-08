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

    /* 软强制：回桌面 + 拉起拦截页 + 弹阿刺台词 + 通知 JS 记违规 */
    private fun enforce(ctx: Context, pkg: String, list: String) {
        // 回桌面
        val home = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME)
        home.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        try { ctx.startActivity(home) } catch (_: Exception) {}

        // 阿刺台词（Toast 先行，拦截页随后）
        Handler(Looper.getMainLooper()).post {
            Toast.makeText(ctx, "哟，堡垒开着呢，这就想跑？回桌面，谢谢。", Toast.LENGTH_LONG).show()
        }

        // 拉起拦截页（可点「回 PlanQuest 打卡」）
        val block = Intent(ctx, BlockActivity::class.java)
        block.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)
        block.putExtra("pkg", pkg)
        try { ctx.startActivity(block) } catch (_: Exception) {}

        // 通知 JS 记违规（扣里程 / 里程负 → 灰升黑，沿用既有规则）
        val d = com.getcapacitor.JSObject().apply {
            put("pkg", pkg)
            put("list", list)
            put("time", java.text.SimpleDateFormat("HH:mm", java.util.Locale.CHINA).format(java.util.Date()))
        }
        GuardianPluginBridge.emit("violation", d)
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
