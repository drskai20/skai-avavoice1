import path from 'path'
import os from 'os'

const isWin = process.platform === 'win32'
const aiHost = process.env.AI_HOST || '127.0.0.1'

// Cross-platform data root (~/skai_avatar_data) — no D: drive required
const dataRoot = isWin
  ? path.join('D:', 'skai_avatar_data')
  : path.join(os.homedir(), 'skai_avatar_data')

export const cloudApiUrl = process.env.SKAI_CLOUD_URL || 'https://skai-avatar-premier.drskapps.workers.dev'

export const serviceUrl = {
  face2face: `http://${aiHost}:8383/easy`,
  tts: `http://${aiHost}:18180`,
  asr: `http://${aiHost}:10095`
}

export const assetPath = {
  model: path.join(dataRoot, 'face2face', 'temp'), // 模特视频
  ttsProduct: path.join(dataRoot, 'face2face', 'temp'), // TTS 产物
  ttsRoot: path.join(dataRoot, 'voice', 'data'), // TTS服务根目录
  ttsTrain: path.join(dataRoot, 'voice', 'data', 'origin_audio') // TTS 训练产物
}

// Ensure macOS-specific directories exist at runtime
export function ensureAssetDirs() {
  const fs = require('fs')
  Object.values(assetPath).forEach((dir) => {
    if (dir && !fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true })
    }
  })
}
