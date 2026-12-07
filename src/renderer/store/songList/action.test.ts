import { beforeEach, describe, expect, it, vi } from 'vitest'
import { getAndSetListDetailAll } from './action'
import { listDetailInfo } from './state'

/**
 * 歌单详情「一次拉全」的回归（2026-11-20 用户要求：不再只显示 30 首、不再一页页点）。
 *
 * 主路径（fcg 回 cdlist）一次回全量；这里用 CGI 回退的分页形态钉住循环：
 * 第一页拿到的 total 大于本页条数时，必须继续拉到 total 为止，并把 limit 写成全量条数
 * （分页器据此只剩 1 页）。写死「只拉一页」或忘记同步 limit 都会让这条变红。
 */

const { getListDetail } = vi.hoisted(() => ({ getListDetail: vi.fn() }))

vi.mock('@renderer/utils/musicSdk', () => ({
  default: {
    sources: [{ id: 'tx' }],
    tx: { songList: { getListDetail, sortList: [] } },
  },
}))
vi.mock('@renderer/store/setting', () => ({ appSetting: { 'list.pageSize': 30 } }))

/** SDK 内部流通的「老式歌曲对象」，字段与 `tx/utils/song.js` 的 createSong 输出同形。 */
const makeSongs = (num: number, offset = 0) => Array.from({ length: num }, (_, i) => ({
  singer: `歌手${offset + i}`,
  name: `歌${offset + i}`,
  albumName: '专辑',
  albumId: `albmid${offset + i}`,
  albumMid: `albmid${offset + i}`,
  source: 'tx',
  interval: '03:00',
  songId: 1000 + offset + i,
  songType: 0,
  strMediaMid: `media${offset + i}`,
  songmid: `mid${offset + i}`,
  img: '',
  lrc: null,
  otherSource: null,
  types: [],
  _types: {},
  typeUrl: {},
}))

const page = (songs: ReturnType<typeof makeSongs>, pageNum: number, total: number) => ({
  list: songs,
  page: pageNum,
  limit: 100,
  total,
  source: 'tx',
  info: {},
})

describe('songList/getAndSetListDetailAll：一次拉全歌单', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    listDetailInfo.list = []
    listDetailInfo.key = null
    listDetailInfo.total = 0
    listDetailInfo.limit = 0
    listDetailInfo.page = 1
    listDetailInfo.noItemLabel = ''
  })

  it('第一页总数大于本页条数时，继续翻页到总数为止，并把 limit 记为全量', async() => {
    getListDetail.mockImplementation(async(_id: string, pageNum = 1) => {
      if (pageNum === 1) return page(makeSongs(100), 1, 250)
      if (pageNum === 2) return page(makeSongs(100, 100), 2, 250)
      return page(makeSongs(50, 200), 3, 250)
    })

    await getAndSetListDetailAll('slist1', 'tx')

    expect(getListDetail.mock.calls.map(call => call[1])).toEqual([1, 2, 3])
    expect(listDetailInfo.list).toHaveLength(250)
    expect(listDetailInfo.total).toBe(250)
    expect(listDetailInfo.limit).toBe(250)
    expect(listDetailInfo.page).toBe(1)
    expect(listDetailInfo.noItemLabel).toBe('')
  })

  it('主路径一次回全量（total == 本页条数）时不再多翻一页', async() => {
    getListDetail.mockResolvedValue(page(makeSongs(13), 1, 13))

    await getAndSetListDetailAll('slist-main', 'tx')

    expect(getListDetail).toHaveBeenCalledTimes(1)
    expect(listDetailInfo.list).toHaveLength(13)
    expect(listDetailInfo.limit).toBe(13)
  })

  it('同一歌单重复进入时命中内存态，不重复请求；refresh 时重新拉取', async() => {
    // 每次调用都返回**新对象**：store 会就地改写 result.list，复用同一份会让第二次映射吃到新式对象
    getListDetail.mockImplementation(async() => page(makeSongs(5), 1, 5))

    await getAndSetListDetailAll('slist-repeat', 'tx')
    await getAndSetListDetailAll('slist-repeat', 'tx')
    expect(getListDetail).toHaveBeenCalledTimes(1)

    await getAndSetListDetailAll('slist-repeat', 'tx', true)
    expect(getListDetail).toHaveBeenCalledTimes(2)
  })
})
