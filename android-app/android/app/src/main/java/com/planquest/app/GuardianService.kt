package com.planquest.app

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.Context
import android.content.Intent
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.app.usage.UsageEvents
import android.app.usage.UsageStatsManager
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/* 守护前台服务：
 * - 每 8 秒读一次 UsageEvents 的前台应用
 * - 黑名单 / 负分升级的灰名单 → 广播给 JS 裁决（BlockActivity 拦截）
 * - 护眼模式计时到点 → 拉起 EyeCareActivity
 * 服务存活期间检测有效；App 被系统杀掉后由 JS 引导用户重新打开（v2 再做进程级自拉起） */
class GuardianService : Service() {
    private val handler = Handler(Looper.getMainLooper())
    private var running = false

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        startForeground(1001, buildNotification("守护运行中", "黑名单/灰名单监控与护眼模式已就绪"))
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (!running) {
            running = true
            handler.postDelayed(tick, 3000)
        }
        return START_STICKY
    }

    override fun onDestroy() {
        running = false
        handler.removeCallbacksAndMessages(null)
        super.onDestroy()
    }

    /* 用户划掉 App / 系统回收时，堡垒开着就靠 AlarmManager 500ms 兜底自拉 */
    override fun onTaskRemoved(rootIntent: Intent?) {
        super.onTaskRemoved(rootIntent)
        if (GuardianStore.fortressOn(this) || GuardianStore.isEnabled(this)) {
            FortressController.scheduleSelfRestart(this)
        }
    }

    private val tick = object : Runnable {
        override fun run() {
            try {
                val fortressOn = GuardianStore.fortressOn(this@GuardianService)
                if (GuardianStore.isEnabled(this@GuardianService) || fortressOn) {
                    val pkg = checkForeground()
                    /* 堡垒独立分支：命中黑/灰名单 → 回桌面 + 记违规（不依赖普通守护开关） */
                    if (fortressOn && pkg != null) {
                        FortressController.onForeground(this@GuardianService, pkg)
                    }
                    if (GuardianStore.eyeCareOn(this@GuardianService) &&
                        System.currentTimeMillis() >= GuardianStore.eyeNextAt(this@GuardianService) &&
                        !EyeCareActivity.isActive()
                    ) {
                        EyeCareScheduler.launch(this@GuardianService)
                    }
                }
            } catch (_: Exception) {
            }
            handler.postDelayed(this, 8000)
        }
    }

    private fun currentForegroundPkg(): String? {
        val usm = getSystemService(Context.USAGE_STATS_SERVICE) as UsageStatsManager
        val now = System.currentTimeMillis()
        val events = usm.queryEvents(now - 30_000L, now)
        var last: String? = null
        val ev = UsageEvents.Event()
        while (events.hasNextEvent()) {
            events.getNextEvent(ev)
            if (ev.eventType == UsageEvents.Event.ACTIVITY_RESUMED) last = ev.packageName
        }
        return last
    }

    private fun checkForeground(): String? {
        val pkg = currentForegroundPkg() ?: return null
        if (pkg == packageName) return null
        val white = GuardianStore.list(this, "whitelist")
        val gray = GuardianStore.list(this, "graylist")
        val black = GuardianStore.list(this, "blacklist")
        val label = pkg.lowercase()
        if (white.contains(label)) return pkg
        val escalated = false // 负分状态由 JS 侧判断后下发 killBlackMode；原生只做基础黑白灰
        if (black.contains(label) || (gray.contains(label) && System.currentTimeMillis() > GuardianStore.allowUntil(this))) {
            val d = com.getcapacitor.JSObject().apply {
                put("pkg", pkg)
                put("list", if (black.contains(label)) "black" else "gray")
                put("time", SimpleDateFormat("HH:mm", Locale.CHINA).format(Date()))
            }
            GuardianPluginBridge.emit("violation", d)
        }
        return pkg
    }

    private fun buildNotification(title: String, text: String): Notification {
        val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        if (android.os.Build.VERSION.SDK_INT >= 26) {
            nm.createNotificationChannel(
                NotificationChannel("guard", "守护服务", NotificationManager.IMPORTANCE_LOW)
            )
        }
        val b = if (android.os.Build.VERSION.SDK_INT >= 26)
            Notification.Builder(this, "guard") else Notification.Builder(this)
        return b.setContentTitle(title).setContentText(text).setSmallIcon(android.R.drawable.ic_lock_lock).build()
    }

    companion object {
        fun startOrStop(ctx: Context, on: Boolean) {
            val i = Intent(ctx, GuardianService::class.java)
            if (on) ctx.startForegroundService(i) else ctx.stopService(i)
        }
    }
}

/* 服务与插件之间的桥（服务没有插件实例，用静态转发） */
object GuardianPluginBridge {
    fun emit(name: String, data: com.getcapacitor.JSObject) {
        GuardPlugin.Instance?.emitToJs(name, data)
    }
}

/* 护眼调度：到点拉起 EyeCareActivity；结束后排下一次 */
object EyeCareScheduler {
    fun launch(ctx: Context) {
        val i = Intent(ctx, EyeCareActivity::class.java)
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        ctx.startActivity(i)
    }

    fun reschedule(ctx: Context) {
        if (GuardianStore.eyeCareOn(ctx)) {
            GuardianStore.setEyeNextAt(ctx, System.currentTimeMillis() + GuardianStore.eyeIntervalMs(ctx))
        }
    }
}
