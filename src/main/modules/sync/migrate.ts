import { File } from '../../../common/constants_sync'
import fs from 'node:fs'
import path from 'node:path'
import { exists, resolveDataPath } from './utils'

interface ServerKeyInfo {
  clientId: string
  key: string
  deviceName: string
  lastSyncDate?: number
  snapshotKey?: string
  lastConnectDate?: number
  isMobile: boolean
}


// 迁移 v2 sync 数据
export default async(dataPath: string) => {
  const root = path.resolve(dataPath)
  const syncDataPath = resolveDataPath(root, 'sync')
  // console.log(syncDataPath)
  if (await exists(syncDataPath)) return
  const oldInfoPath = resolveDataPath(root, 'sync.json')
  // console.log(oldInfoPath)
  if (!await exists(oldInfoPath)) return
  const serverSyncDataPath = resolveDataPath(root, File.serverDataPath)
  const clientSyncDataPath = resolveDataPath(root, File.clientDataPath)

  await fs.promises.mkdir(serverSyncDataPath, { recursive: true })
  await fs.promises.mkdir(clientSyncDataPath, { recursive: true })
  const info = JSON.parse((await fs.promises.readFile(oldInfoPath)).toString())


  const serverInfoPath = resolveDataPath(serverSyncDataPath, File.serverInfoJSON)
  const devicesInfoPath = resolveDataPath(serverSyncDataPath, File.userDevicesJSON)
  const listDir = resolveDataPath(serverSyncDataPath, File.listDir)
  await fs.promises.mkdir(listDir)


  const snapshotInfo = info.snapshotInfo
  delete info.snapshotInfo
  snapshotInfo.clients = {}
  for (const device of Object.values<ServerKeyInfo>(info.clients)) {
    snapshotInfo.clients[device.clientId] = {
      snapshotKey: device.snapshotKey,
      lastSyncDate: device.lastSyncDate,
    }
    device.lastConnectDate = device.lastSyncDate
    delete device.lastSyncDate
    delete device.snapshotKey
  }
  const devicesInfo = {
    userName: 'default',
    clients: info.clients,
  }
  await fs.promises.writeFile(serverInfoPath, JSON.stringify({ serverId: info.serverId, version: 2 }))
  await fs.promises.writeFile(devicesInfoPath, JSON.stringify(devicesInfo))
  await fs.promises.writeFile(path.join(listDir, File.listSnapshotInfoJSON), JSON.stringify(snapshotInfo))

  const snapshotPath = resolveDataPath(listDir, File.listSnapshotDir)
  await fs.promises.mkdir(snapshotPath)
  // 目录项名来自上一次落盘的目录内容，仍然按「只接受 basename」处理：
  // 带路径分隔符或 `..` 的项直接拒绝，避免把迁移写到数据根之外。
  const snapshots = (await fs.promises.readdir(root)).filter(name => name.startsWith('snapshot_') && name === path.basename(name))
  if (snapshots.length) {
    for (const file of snapshots) {
      await fs.promises.copyFile(resolveDataPath(root, file), resolveDataPath(snapshotPath, file))
    }
  }


  await fs.promises.writeFile(resolveDataPath(clientSyncDataPath, File.syncAuthKeysJSON), JSON.stringify(info.syncAuthKey))

  for (const file of snapshots) {
    await fs.promises.unlink(resolveDataPath(root, file))
  }
  await fs.promises.unlink(oldInfoPath)
}

