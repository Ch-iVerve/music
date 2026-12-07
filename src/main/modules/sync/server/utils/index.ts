import fs from 'node:fs'


export const createDirSync = (path: string) => {
  if (!fs.existsSync(path)) {
    try {
      fs.mkdirSync(path, { recursive: true })
    } catch (e: any) {
      if (e.code !== 'EEXIST') {
        console.error('Could not set up log directory, error was: ', e)
        process.exit(1)
      }
    }
  }
}

const fileNameRxp = /[\\/:*?#"<>|]/g
export const filterFileName = (name: string): string => name.replace(fileNameRxp, '')

/**
 * 内容指纹（SHA-256）。
 *
 * 只用于「同一份内容算出同一个 key」的等价判定：不参与签名、不做密钥派生，
 * 因此可以独立替换。历史快照里的旧键由 `snapshotDataManage` 在启动时按内容重算迁移，
 * 老数据不会被丢。
 */
export { toContentKey } from '../../utils'

/**
 * 同步口令派生密钥的再导出。
 *
 * 实现在 `../../utils`（客户端与服务端共用一份，避免两边各写一份派生逻辑而漂移）；
 * 这里保留同名导出，服务端原有调用点不需要改 import 路径。
 */
export { deriveSyncKey } from '../../utils'

export const checkAndCreateDirSync = (path: string) => {
  if (!fs.existsSync(path)) {
    fs.mkdirSync(path, { recursive: true })
  }
}
