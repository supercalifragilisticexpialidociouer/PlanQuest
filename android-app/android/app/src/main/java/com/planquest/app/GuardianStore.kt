package com.planquest.app

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject

/* 守护配置的本地存储（SharedPreferences + JSON）。
 * JS 侧（pq-core）是数据源，这里只存一份给原生层用的镜像。 */
object GuardianStore {
    private const val PREFS = "planquest_guard"

    private fun prefs(ctx: Context) = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    fun saveLists(ctx: Context, lists: JSONObject) {
        prefs(ctx).edit()
            .putString("whitelist", lists.optJSONArray("whitelist")?.toString() ?: "[]")
            .putString("graylist", lists.optJSONArray("graylist")?.toString() ?: "[]")
            .putString("blacklist", lists.optJSONArray("blacklist")?.toString() ?: "[]")
            .apply()
    }

    fun list(ctx: Context, key: String): Set<String> {
        val arr = JSONArray(prefs(ctx).getString(key, "[]") ?: "[]")
        val out = mutableSetOf<String>()
        for (i in 0 until arr.length()) out.add(arr.getString(i).lowercase())
        return out
    }

    fun setEnabled(ctx: Context, on: Boolean) = prefs(ctx).edit().putBoolean("enabled", on).apply()
    fun isEnabled(ctx: Context) = prefs(ctx).getBoolean("enabled", false)

    /* 开机自启（独立于守护开关）：BOOT_COMPLETED 时拉起提醒服务 */
    fun setAutoStart(ctx: Context, on: Boolean) = prefs(ctx).edit().putBoolean("autoStart", on).apply()
    fun autoStartOn(ctx: Context) = prefs(ctx).getBoolean("autoStart", false)

    fun setAllowUntil(ctx: Context, ts: Long) = prefs(ctx).edit().putLong("allowUntil", ts).apply()
    fun allowUntil(ctx: Context) = prefs(ctx).getLong("allowUntil", 0)

    fun saveEyeCare(ctx: Context, on: Boolean, exerciseMs: Long, restMs: Long, intervalMs: Long) =
        prefs(ctx).edit().putBoolean("eyeCare", on)
            .putLong("eyeExerciseMs", exerciseMs).putLong("eyeRestMs", restMs).putLong("eyeIntervalMs", intervalMs)
            .putLong("eyeNextAt", System.currentTimeMillis() + intervalMs).apply()

    fun eyeCareOn(ctx: Context) = prefs(ctx).getBoolean("eyeCare", false)
    fun eyeNextAt(ctx: Context) = prefs(ctx).getLong("eyeNextAt", 0)
    fun setEyeNextAt(ctx: Context, ts: Long) = prefs(ctx).edit().putLong("eyeNextAt", ts).apply()
    fun eyeExerciseMs(ctx: Context) = prefs(ctx).getLong("eyeExerciseMs", 252000L)
    fun eyeRestMs(ctx: Context) = prefs(ctx).getLong("eyeRestMs", 600000L)
    fun eyeIntervalMs(ctx: Context) = prefs(ctx).getLong("eyeIntervalMs", 3600000L)

    fun saveHash(ctx: Context, salt: String, hash: String) = prefs(ctx).edit().putString("salt", salt).putString("hash", hash).apply()
    fun salt(ctx: Context) = prefs(ctx).getString("salt", "") ?: ""
    fun hash(ctx: Context) = prefs(ctx).getString("hash", "") ?: ""
    fun verify(ctx: Context, pw: String): Boolean {
        val s = salt(ctx); val h = hash(ctx)
        if (s.isEmpty() || h.isEmpty()) return true // 未设密码 = 不拦
        return syncHash(s, pw) == h
    }

    /* 与 JS 侧 pq-core.js 同算法的同步哈希（双 FNV 变体） */
    fun syncHash(salt: String, pw: String): String {
        val s = salt + '\u0001' + pw
        var h1 = 0x811c9dc5L; var h2 = 0xc9dc5118L
        for (i in s.indices) {
            val c = s[i].code.toLong()
            h1 = (h1 xor c); h1 = (h1 * 0x01000193L) and 0xffffffffL
            h2 = (h2 + (c + i) * 0x85ebca6bL) and 0xffffffffL
            h2 = h2 xor (h2 ushr 13)
        }
        return String.format("%08x%08x", h1, h2)
    }

    /* ---------------- 安卓原生堡垒 ---------------- */

    /* 堡垒开关（独立于普通守护）：JS 侧 pq-fortress 是数据源，这里存原生镜像 */
    fun setFortress(ctx: Context, on: Boolean) = prefs(ctx).edit().putBoolean("fortress", on).apply()
    fun fortressOn(ctx: Context) = prefs(ctx).getBoolean("fortress", false)

    /* 违规处置等级（全端同一套口径，强度从轻到重）：
     *   L1 提醒     —— 仅通知 + 记录违规，不打断（默认）
     *   L2 拦截遮挡 —— BlockActivity 挡住屏幕，给「回桌面 / 回打卡」
     *   L3 回桌面   —— Intent.ACTION_MAIN + HOME 直接踢出去；强度：低
     *   L4 加摩擦   —— DeviceAdmin 锁屏 / 禁用摄像头；强硬，需用户授权；
     *                  强度：中；必须在设置页引导授权并说明如何取消
     * 3、4 为「强制踢走」档；L4 未授权时自动回落到 L3。未设置默认 L3。 */
    fun setEnforceLevel(ctx: Context, level: Int) = prefs(ctx).edit().putInt("enforceLevel", level.coerceIn(1, 4)).apply()
    fun enforceLevel(ctx: Context) = prefs(ctx).getInt("enforceLevel", 3)

    /* 时间回拨防护：wallClock 与 elapsedRealtime 双锚。
     * 锁定用 elapsedRealtime 做单调时钟；存一份 wallClock 用于跨重启校验。
     * 若检测到系统时间被往回调（wallClock 比上次记录还小），剩余时间封顶，不放宽。 */
    private fun nowMono(ctx: Context): Long = android.os.SystemClock.elapsedRealtime()
    fun saveClockAnchor(ctx: Context) = prefs(ctx).edit()
        .putLong("wallAnchor", System.currentTimeMillis())
        .putLong("monoAnchor", nowMono(ctx)).apply()

    /* 密码尝试：失败计数与锁定截止时间落盘（进程被杀不清零）。
     * until 存的是 elapsedRealtime 时间点（单调，回拨不影响）。 */
    private const val PWD_LIMIT = 3
    private const val PWD_LOCK_MS = 5 * 60 * 1000L

    fun pwdAttemptStatus(ctx: Context): org.json.JSONObject {
        val p = prefs(ctx)
        var failed = p.getInt("pwdFailed", 0)
        var untilMono = p.getLong("pwdLockUntilMono", 0L)
        val mono = nowMono(ctx)
        // 时间回拨检测：wallClock 倒退则锁定时间不缩短
        val wallNow = System.currentTimeMillis()
        val wallAnchor = p.getLong("wallAnchor", wallNow)
        if (wallNow < wallAnchor - 60_000L) {
            // 回拨：把剩余时间按单调锚重新计算，绝不放宽
            val monoAnchor = p.getLong("monoAnchor", mono)
            val elapsed = mono - monoAnchor
            if (untilMono in 1..mono) untilMono = monoAnchor + elapsed + PWD_LOCK_MS
        }
        if (untilMono in 1..mono) {
            return org.json.JSONObject().put("locked", true)
                .put("remainMs", untilMono - mono).put("attemptsLeft", 0)
        }
        if (untilMono > 0 && untilMono <= mono) {
            // 锁定到期，清零
            prefs(ctx).edit().putInt("pwdFailed", 0).putLong("pwdLockUntilMono", 0L).apply()
            failed = 0; untilMono = 0L
        }
        return org.json.JSONObject().put("locked", false)
            .put("remainMs", 0).put("attemptsLeft", Math.max(0, PWD_LIMIT - failed))
    }

    /* 校验守护密码并记账：未设密码恒通过；空密码不计失败。
     * 返回 JSONObject：ok / locked / remainMs / attemptsLeft */
    fun verifyGuarded(ctx: Context, pw: String): org.json.JSONObject {
        val st = pwdAttemptStatus(ctx)
        if (st.optBoolean("locked")) return org.json.JSONObject().put("ok", false)
            .put("locked", true).put("remainMs", st.optLong("remainMs"))
            .put("attemptsLeft", 0)
        if (verify(ctx, pw)) {
            prefs(ctx).edit().putInt("pwdFailed", 0).putLong("pwdLockUntilMono", 0L).apply()
            saveClockAnchor(ctx)
            return org.json.JSONObject().put("ok", true)
        }
        if (pw.isEmpty()) return org.json.JSONObject().put("ok", false).put("locked", false)
            .put("attemptsLeft", st.optInt("attemptsLeft"))
        var failed = prefs(ctx).getInt("pwdFailed", 0) + 1
        if (failed >= PWD_LIMIT) {
            val until = nowMono(ctx) + PWD_LOCK_MS
            prefs(ctx).edit().putInt("pwdFailed", PWD_LIMIT).putLong("pwdLockUntilMono", until).apply()
            return org.json.JSONObject().put("ok", false).put("locked", true)
                .put("remainMs", PWD_LOCK_MS).put("attemptsLeft", 0)
        }
        prefs(ctx).edit().putInt("pwdFailed", failed).apply()
        return org.json.JSONObject().put("ok", false).put("locked", false)
            .put("attemptsLeft", PWD_LIMIT - failed)
    }

    fun resetPwdAttempts(ctx: Context) = prefs(ctx).edit()
        .putInt("pwdFailed", 0).putLong("pwdLockUntilMono", 0L).apply()

    /* 72 小时重置冷却：忘记密码后走恢复码 / 冷却重设 */
    fun setCooldownUntil(ctx: Context, wallTs: Long) = prefs(ctx).edit().putLong("cooldownUntil", wallTs).apply()
    fun cooldownUntil(ctx: Context) = prefs(ctx).getLong("cooldownUntil", 0L)
    fun hasRecovery(ctx: Context) = prefs(ctx).getString("recoveryHash", "").isNullOrEmpty().not()
    fun saveRecoveryHash(ctx: Context, h: String) = prefs(ctx).edit().putString("recoveryHash", h).apply()
    fun verifyRecovery(ctx: Context, code: String): Boolean {
        val h = prefs(ctx).getString("recoveryHash", "") ?: ""
        return h.isNotEmpty() && syncHash("recovery", code) == h
    }
}
