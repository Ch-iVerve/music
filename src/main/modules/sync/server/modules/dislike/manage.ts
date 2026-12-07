import { type UserDataManage } from '../../user'
import { SnapshotDataManage } from './snapshotDataManage'
import { toContentKey } from '../../utils'
import { getLocalDislikeData } from '@main/modules/sync/dislikeEvent'

export class DislikeManage {
  snapshotDataManage: SnapshotDataManage

  constructor(userDataManage: UserDataManage) {
    this.snapshotDataManage = new SnapshotDataManage(userDataManage)
  }

  createSnapshot = async() => {
    const listData = await this.getDislikeRules()
    const key = toContentKey(listData.trim())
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

  getDislikeRules = async() => {
    return getLocalDislikeData()
  }
}

