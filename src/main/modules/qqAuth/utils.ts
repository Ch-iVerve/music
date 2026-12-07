import { sendEvent } from '@main/modules/winMain/main'
import { QQ_AUTH_EVENT_NAME } from '@common/ipcNames'
import { log } from '@common/utils'
import {
  getCredential,
  saveCredential,
  getLastRefreshError,
  markRefresh,
  maskMusicid,
} from './store'
import { refreshCredential } from './refresh'

/**
 * QQ 凭证的业务逻辑层。
 *
 * 分三层是为了避开循环依赖（对照 hotKey 模块的组织方式）：
 *   index.ts（注册） → rendererEvent.ts（IPC 适配） → utils.ts（业务，本文件）
 * 业务层不 import 上面两层，故无环。
 *
 * 调度策略依据实测：
 *   - `keyExpiresIn` = 259200 秒 = 3 天
 *   - 刷新有过渡期（新旧 key 短期并存），所以刷新失败不必登出、可重试
 */

/** 距过期不足该秒数即触发刷新（3 天有效期的前提下，提前半天足够） */
const REFRESH_AHEAD_SECONDS = 12 * 60 * 60
/** 巡检间隔 */
const CHECK_INTERVAL_MS = 30 * 60 * 1000

let timer: NodeJS.Timeout | null = null
let refreshing = false

/**
 * 计算 musickey 的失效时刻。
 *
 * ⚠️ 字段语义容易搞错（实测踩到）：
 *   - `expiredAt`（上游字段名 `expired_at`）实测是 **60 天后**——那是账号/session
 *     级的有效期，**不是 musickey 的**。
 *   - musickey 的有效期是 `musickeyCreateTime + keyExpiresIn`，实测 **3 天**。
 *
 * 因此**必须优先用后者**：若用 `expiredAt` 判定刷新时机，会得出「还有 60 天」而
 * 永不刷新（反之若该字段被旧值污染，又会每次启动都刷）。
 * `expiredAt` 只作为两者都缺失时的兜底。
 */
const expiresAtOf = (cred: LX.QQAuth.Credential | null): number | null => {
  if (cred == null) return null
  const createTime = toNumber(cred.musickeyCreateTime)
  const lifetime = toNumber(cred.keyExpiresIn)
  if (createTime != null && lifetime != null) return createTime + lifetime
  const fallback = toNumber(cred.expiredAt)
  return fallback != null && fallback > 0 ? fallback : null
}

/** 上游偶尔把时间戳以字符串返回，统一转成数字，避免类型判断悄悄失效。 */
const toNumber = (value: unknown): number | null => {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string' && /^[0-9]+$/.test(value)) return Number(value)
  return null
}

export const getStatus = (): LX.QQAuth.Status => {
  const cred = getCredential()
  const expiresAt = expiresAtOf(cred)
  return {
    isLogin: cred != null,
    // 界面上只显示脱敏账号，避免完整 musicid 出现在截图/日志里
    musicidMasked: maskMusicid(cred?.musicid),
    expiresAt,
    expiresInSeconds: expiresAt == null ? null : expiresAt - Math.floor(Date.now() / 1000),
    lastRefreshError: getLastRefreshError(),
  }
}

const broadcast = (): LX.QQAuth.Status => {
  const status = getStatus()
  sendEvent(QQ_AUTH_EVENT_NAME.status_change, status)
  return status
}

/** 登录成功后的调用入口。 */
export const setCredential = (cred: LX.QQAuth.Credential): LX.QQAuth.Status => {
  saveCredential(cred)
  markRefresh(null)
  startTimer()
  return broadcast()
}

export const logout = (): LX.QQAuth.Status => {
  saveCredential(null)
  // 上一次刷新的失败文案属于「上一个账号」：不清掉的话登出后设置页还挂着它，
  // 看起来像是当前（未登录）状态出的错
  markRefresh(null)
  return broadcast()
}

/**
 * 刷新凭证。
 * @param force 跳过「距过期还早」的判断强制刷新（界面上的手动刷新按钮用）
 */
export const refresh = async(force = false): Promise<LX.QQAuth.RefreshResult> => {
  const cred = getCredential()
  if (cred == null) return { ok: false, status: getStatus(), message: '未登录' }
  if (refreshing) return { ok: false, status: getStatus(), message: '已有刷新任务进行中' }

  if (!force) {
    const { expiresInSeconds } = getStatus()
    if (expiresInSeconds != null && expiresInSeconds > REFRESH_AHEAD_SECONDS) {
      return { ok: true, status: getStatus() }
    }
  }

  refreshing = true
  try {
    const next = await refreshCredential(cred)
    /**
     * 刷新是异步的，这期间用户可能已经登出、或换了账号（`logout()` / `setCredential()` 都会替换
     * 内存里那份凭证）。此时旧凭证刷出来的结果**绝不能再写回**——否则表现为
     * 「点了登出，凭证自己复活」「换号后被旧账号盖回去」，而且界面会被随后的广播翻回已登录。
     * `getCredential()` 返回的就是内存里那个对象，引用不等即说明换过。
     */
    if (getCredential() !== cred) {
      log.info('[qqAuth] 刷新期间凭证已变更，丢弃本次刷新结果')
      return { ok: false, status: getStatus(), message: '凭证已变更，已丢弃本次刷新结果' }
    }
    saveCredential(next)
    markRefresh(null)
    return { ok: true, status: broadcast() }
  } catch (err: any) {
    const message = err?.message ?? String(err)
    markRefresh(message)
    log.error('[qqAuth] refresh failed:', message)
    // 刷新失败不登出：实测刷新有过渡期，旧 key 短期仍可用，可重试
    return { ok: false, status: broadcast(), message }
  } finally {
    // eslint-disable-next-line require-atomic-updates -- 与开头的 `refreshing = true` 配对，必须清掉
    refreshing = false
  }
}

export const startTimer = (): void => {
  if (timer) return
  timer = setInterval(() => {
    void refresh()
  }, CHECK_INTERVAL_MS)
  timer.unref()
}

export { getCredential } from './store'
export { refreshCredential } from './refresh'
