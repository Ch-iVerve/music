import { type UserDataManage } from '../../user'
import { SnapshotDataManage } from './snapshotDataManage'
import { toContentKey } from '../../utils'
import { getLocalListData } from '@main/modules/sync/listEvent'

export class ListManage {
  snapshotDataManage: SnapshotDataManage

  constructor(userDataManage: UserDataManage) {
    this.snapshotDataManage = new SnapshotDataManage(userDataManage)
  }

  createSnapshot = async() => {
    const listData = JSON.stringify(await this.getListData())
    const key = toContentKey(listData)
    const snapshotInfo = await this.snapshotDataManage.getSnapshotInfo()
    console.log(key, snapshotInfo.latest)
    if (snapshotInfo.latest == key) return key
    if (snapshotInfo.list.includes(key)) {
      snapshotInfo.list.splice(snapshotInfo.list.indexOf(key), 1)
    } else await this.snapshotDataManage.saveSnapshot(key, listData)
    if (snapshotInfo.latest) snapshotInfo.list.unshift(snapshotInfo.latest)
    snapshotInfo.latest = key
    snapshotInfo.time = Date.now()
    this.snapshotDataManage.saveSnapshotInfo(snapshotInfo)
    return key
  }

  getCurrentListInfoKey = async() => {
    return this.createSnapshot()
  }

  getDeviceCurrentSnapshotKey = async(clientId: string) => {
    return this.snapshotDataManage.getDeviceCurrentSnapshotKey(clientId)
  }

  updateDeviceSnapshotKey = async(clientId: string, key: string) => {
    await this.snapshotDataManage.updateDeviceSnapshotKey(clientId, key)
  }

  removeDevice = async(clientId: string) => {
    this.snapshotDataManage.removeSnapshotInfo(clientId)
  }

  getListData = async(): Promise<LX.Sync.List.ListData> => {
    return getLocalListData()
  }
}

