import { invoke } from '@tauri-apps/api/core'
import { defineStore } from 'pinia'
import { ref, watch } from 'vue'
import {
  BiliRadarSession,
  extractRadarSeedBvids,
  rankRadarVideos,
  type RadarHistorySignal,
} from '@/modules/classical/biliRadar'
import { useAuthStore } from './auth'
import { useHistoryStore } from './history'
import type { BiliMusicUpdateItem } from './movWorkspace'

export const useBiliRadarStore = defineStore('biliRadar', () => {
  const auth = useAuthStore()
  const history = useHistoryStore()
  const items = ref<BiliMusicUpdateItem[]>([])
  const loading = ref(false)
  const expired = ref(false)
  const message = ref('')
  let session = new BiliRadarSession()
  let verifiedAccount = false
  let seedCursor = 0

  watch(() => [auth.bilibili.loggedIn, auth.bilibili.mid], () => {
    session = new BiliRadarSession()
    verifiedAccount = false
    seedCursor = 0
    items.value = []
    loading.value = false
    expired.value = false
    message.value = ''
  }, { flush: 'sync' })

  function historySignals(): RadarHistorySignal[] {
    return history.entries.map(entry => ({
      bvid: entry.track.syncPayload?.bvid || (entry.track.id.startsWith('bilibili:') ? entry.track.id.slice(9) : undefined),
      title: entry.track.title,
      artist: entry.track.artist,
      album: entry.track.album,
    }))
  }

  function nextSeeds(signals: RadarHistorySignal[]): string[] {
    const all = extractRadarSeedBvids(signals, 16)
    if (!all.length) return []
    const picked: string[] = []
    for (let i = 0; i < Math.min(2, all.length); i++) {
      picked.push(all[(seedCursor + i) % all.length])
    }
    seedCursor = (seedCursor + picked.length) % all.length
    return picked
  }

  async function refresh() {
    if (!auth.bilibili.loggedIn || loading.value) return
    const current = session
    loading.value = true
    expired.value = false
    message.value = ''
    const signals = historySignals()
    const seeds = nextSeeds(signals)
    let pageCalls = 0
    try {
      const batch = await current.scan(async page => {
        if (current !== session) throw new Error('Bilibili account changed')
        const verifyAccount = !verifiedAccount && pageCalls === 0
        const seedBvids = pageCalls === 0 ? seeds : []
        pageCalls += 1
        const res = await invoke<BiliMusicUpdateItem[]>('get_bili_classical_radar', {
          page,
          verifyAccount,
          seedBvids,
        })
        if (verifyAccount) verifiedAccount = true
        return res
      })
      if (current !== session) return
      const ranked = rankRadarVideos(batch, signals)
      if (ranked.length) items.value = ranked
      else message.value = '这批推荐里没找到新的古典视频，可以再换一批。'
    } catch (error) {
      if (current !== session) return
      const text = String(error || '')
      if (text.includes('BILI_RADAR_LOGIN_REQUIRED')) {
        verifiedAccount = false
        expired.value = true
        items.value = []
        message.value = 'B 站登录已过期或尚未生效，请重新登录 B 站后再刷新推荐。'
      } else {
        message.value = '首页推荐加载失败，请稍后重试或检查 B 站登录状态。'
      }
    } finally {
      if (current === session) loading.value = false
    }
  }

  return { items, loading, expired, message, refresh }
})
