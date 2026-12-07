import { throttle } from '@common/utils/common'
import fs from 'node:fs'
import path from 'node:path'
import syncLog from '../../../log'
import { getUserConfig, type UserDataManage } from '../../user/data'
import { File } from '../../../../../../common/constants_sync'
import { checkAndCreateDirSync, toContentKey } from '../../utils'


interface SnapshotInfo {
  latest: string | null
  time: number
  list: string[]
  clients: Record<string, LX.Sync.List.ListInfo>
}
export class SnapshotDataManage {
  userDataManage: UserDataManage
  listDir: string
  snapshotDir: string
  snapshotInfoFilePath: string
  snapshotInfo: SnapshotInfo
  clientSnapshotKeys: string[]
  private readonly saveSnapshotInfoThrottle: () => void

  isIncluedsDevice = (key: string) => {
    return this.clientSnapshotKeys.includes(key)
  }

  clearOldSnapshot = async() => {
    if (!this.snapshotInfo) return
    const snapshotList = this.snapshotInfo.list.filter(key => !this.isIncluedsDevice(key))
    // console.log(snapshotList.length, lx.config.maxSnapshotNum)
    const userMaxSnapshotNum = getUserConfig(this.userDataManage.userName).maxSnapshotNum
    let requiredSave = snapshotList.length > userMaxSnapshotNum
    while (snapshotList.length > userMaxSnapshotNum) {
      const name = snapshotList.pop()
      if (name) {
        await this.removeSnapshot(name)
        this.snapshotInfo.list.splice(this.snapshotInfo.list.indexOf(name), 1)
      } else break
    }
    if (requiredSave) this.saveSnapshotInfo(this.snapshotInfo)
  }

  updateDeviceSnapshotKey = async(clientId: string, key: string) => {
    // console.log('updateDeviceSnapshotKey', key)
    let client = this.snapshotInfo.clients[clientId]
    if (!client) client = this.snapshotInfo.clients[clientId] = { snapshotKey: '', lastSyncDate: 0 }
    if (client.snapshotKey) this.clientSnapshotKeys.splice(this.clientSnapshotKeys.indexOf(client.snapshotKey), 1)
    client.snapshotKey = key
    client.lastSyncDate = Date.now()
    this.clientSnapshotKeys.push(key)
    this.saveSnapshotInfoThrottle()
  }

  getDeviceCurrentSnapshotKey = async(clientId: string) => {
    // console.log('updateDeviceSnapshotKey', key)
    const client = this.snapshotInfo.clients[clientId]
    return client?.snapshotKey
  }

  getSnapshotInfo = async(): Promise<SnapshotInfo> => {
    return this.snapshotInfo
  }

  saveSnapshotInfo = (info: SnapshotInfo) => {
    this.snapshotInfo = info
    this.saveSnapshotInfoThrottle()
  }

  removeSnapshotInfo = (clientId: string) => {
    let client = this.snapshotInfo.clients[clientId]
    if (!client) return
    if (client.snapshotKey) this.clientSnapshotKeys.splice(this.clientSnapshotKeys.indexOf(client.snapshotKey), 1)
    // eslint-disable-next-line @typescript-eslint/no-dynamic-delete
    delete this.snapshotInfo.clients[clientId]
    this.saveSnapshotInfoThrottle()
  }

  getSnapshot = async(name: string) => {
    const filePath = path.join(this.snapshotDir, `snapshot_${name}`)
    let listData: LX.Sync.List.ListData
    try {
      listData = JSON.parse((await fs.promises.readFile(filePath)).toString('utf-8'))
    } catch (err) {
      syncLog.warn(err)
      return null
    }
    return listData
  }

  saveSnapshot = async(name: string, data: string) => {
    syncLog.info('saveSnapshot', this.userDataManage.userName, name)
    const filePath = path.join(this.snapshotDir, `snapshot_${name}`)
    try {
      await fs.promises.writeFile(filePath, data)
    } catch (err) {
      syncLog.error(err)
      throw err
    }
  }

  removeSnapshot = async(name: string) => {
    syncLog.info('removeSnapshot', this.userDataManage.userName, name)
    const filePath = path.join(this.snapshotDir, `snapshot_${name}`)
    try {
      await fs.promises.unlink(filePath)
    } catch (err) {
      syncLog.error(err)
    }
  }


  /**
   * 把历史快照键从 MD5 迁到 SHA-256。
   *
   * 快照文件名为 `snapshot_<key>`、内容是原始数据，因此可以对每个文件重算新键并改名；
   * `snapshotInfo.latest` / `list` / `clients[*].snapshotKey` 同步改成新键。
   * 迁移幂等：已经等于内容 SHA-256 的键直接跳过。单个文件失败只记日志、跳过，
   * 不影响其余快照，也不会让服务启动失败。
   */
  migrateSnapshotKeys = () => {
    if (!fs.existsSync(this.snapshotDir)) return
    const snapshotRoot = path.resolve(this.snapshotDir)
    // 目录项名来自磁盘：只接受不含分隔符的 basename，且解析结果必须仍在快照根内。
    const pathInSnapshotDir = (name: string) => {
      if (name !== path.basename(name)) return null
      const resolved = path.resolve(snapshotRoot, name)
      return resolved.startsWith(snapshotRoot + path.sep) ? resolved : null
    }
    const remap = new Map<string, string>()
    for (const entry of fs.readdirSync(snapshotRoot)) {
      if (!entry.startsWith('snapshot_')) continue
      const oldKey = entry.slice('snapshot_'.length)
      const from = pathInSnapshotDir(entry)
      if (!from) continue
      try {
        const data = fs.readFileSync(from, 'utf8')
        const newKey = toContentKey(data)
        if (newKey === oldKey) continue
        const renamed = pathInSnapshotDir(`snapshot_${newKey}`)
        if (!renamed) continue
        fs.renameSync(from, renamed)
        remap.set(oldKey, newKey)
      } catch (err) {
        syncLog.warn(`snapshot key migration skipped: ${entry}`, err)
      }
    }
    if (!remap.size) return
    // `list` 里只存具体键（不会是 null），所以这里用不返回 null 的重载版本。
    const remapKey = (key: string) => remap.get(key) ?? key
    const remapOptionalKey = (key: string | null) => (key ? remapKey(key) : key)
    this.snapshotInfo.latest = remapOptionalKey(this.snapshotInfo.latest)
    this.snapshotInfo.list = this.snapshotInfo.list.map(remapKey)
    for (const device of Object.values(this.snapshotInfo.clients)) {
      if (device?.snapshotKey) device.snapshotKey = remapKey(device.snapshotKey)
    }
    fs.writeFileSync(this.snapshotInfoFilePath, JSON.stringify(this.snapshotInfo), 'utf8')
  }

  constructor(userDataManage: UserDataManage) {
    this.userDataManage = userDataManage

    this.listDir = path.join(userDataManage.userDir, File.listDir)
    checkAndCreateDirSync(this.listDir)

    this.snapshotDir = path.join(this.listDir, File.listSnapshotDir)
    checkAndCreateDirSync(this.snapshotDir)

    this.snapshotInfoFilePath = path.join(this.listDir, File.listSnapshotInfoJSON)
    this.snapshotInfo = fs.existsSync(this.snapshotInfoFilePath)
      ? JSON.parse(fs.readFileSync(this.snapshotInfoFilePath).toString())
      : { latest: null, time: 0, list: [], clients: {} }

    // 旧版本的快照键是 MD5；现在统一用 SHA-256。快照文件里存的是原文，
    // 所以能就地按内容重算出新键并改名 —— 老数据不会因为换算法而失效。
    this.migrateSnapshotKeys()

    this.saveSnapshotInfoThrottle = throttle(() => {
      fs.writeFile(this.snapshotInfoFilePath, JSON.stringify(this.snapshotInfo), 'utf8', (err) => {
        if (err) console.error(err)
        void this.clearOldSnapshot()
      })
    })

    this.clientSnapshotKeys = Object.values(this.snapshotInfo.clients).map(device => device.snapshotKey).filter(k => k)
  }
}
// type UserDataManages = Map<string, UserDataManage>

// export const createUserDataManage = (user: LX.UserConfig) => {
//   const manage = Object.create(userDataManage) as typeof userDataManage
//   manage.userDir = user.dataPath
// }
