import ffmpeg from 'fluent-ffmpeg'
import path from 'path'
import log from '../logger.js'

function initFFmpeg() {
  const arch = process.arch === 'arm64' ? 'arm64' : 'x64'
  const ffmpegPath = {
    'development-win32': path.join(__dirname, '../../resources/ffmpeg/win-amd64/bin/ffmpeg.exe'),
    'development-linux': path.join(__dirname, '../../resources/ffmpeg/linux-amd64/ffmpeg'),
    `development-darwin`: path.join(__dirname, `../../resources/ffmpeg/mac-${arch}/bin/ffmpeg`),
    'production-win32': path.join(
      process.resourcesPath,
      'app.asar.unpacked',
      'resources',
      'ffmpeg',
      'win-amd64',
      'bin',
      'ffmpeg.exe'
    ),
    'production-linux': path.join(
      process.resourcesPath,
      'app.asar.unpacked',
      'resources',
      'ffmpeg',
      'linux-amd64',
      'ffmpeg'
    ),
    `production-darwin`: path.join(
      process.resourcesPath,
      'app.asar.unpacked',
      'resources',
      'ffmpeg',
      `mac-${arch}`,
      'ffmpeg'
    )
  }

  if(process.env.NODE_ENV === undefined){
    process.env.NODE_ENV = 'production'
  }

  const platformKey = `${process.env.NODE_ENV}-${process.platform}`
  let ffmpegPathValue = ffmpegPath[platformKey]

  // Fallback to system ffmpeg on macOS if bundled binary is missing
  if (process.platform === 'darwin' && (!ffmpegPathValue || !require('fs').existsSync(ffmpegPathValue))) {
    const { execSync } = require('child_process')
    try {
      ffmpegPathValue = execSync('which ffmpeg', { encoding: 'utf8' }).trim()
      log.info('Using system ffmpeg on macOS:', ffmpegPathValue)
    } catch (e) {
      log.warn('No system ffmpeg found on macOS, please install via: brew install ffmpeg')
    }
  }

  log.debug('ENV:', platformKey)
  log.info('FFmpeg path:', ffmpegPathValue)
  ffmpeg.setFfmpegPath(ffmpegPathValue)

  const ffprobePath = {
    'development-win32': path.join(__dirname, '../../resources/ffmpeg/win-amd64/bin/ffprobe.exe'),
    'development-linux': path.join(__dirname, '../../resources/ffmpeg/linux-amd64/ffprobe'),
    `development-darwin`: path.join(__dirname, `../../resources/ffmpeg/mac-${arch}/bin/ffprobe`),
    'production-win32': path.join(
      process.resourcesPath,
      'app.asar.unpacked',
      'resources',
      'ffmpeg',
      'win-amd64',
      'bin',
      'ffprobe.exe'
    ),
    'production-linux': path.join(
      process.resourcesPath,
      'app.asar.unpacked',
      'resources',
      'ffmpeg',
      'linux-amd64',
      'ffprobe'
    ),
    `production-darwin`: path.join(
      process.resourcesPath,
      'app.asar.unpacked',
      'resources',
      'ffmpeg',
      `mac-${arch}`,
      'ffprobe'
    )
  }

  let ffprobePathValue = ffprobePath[platformKey]

  // Fallback to system ffprobe on macOS if bundled binary is missing
  if (process.platform === 'darwin' && (!ffprobePathValue || !require('fs').existsSync(ffprobePathValue))) {
    const { execSync } = require('child_process')
    try {
      ffprobePathValue = execSync('which ffprobe', { encoding: 'utf8' }).trim()
      log.info('Using system ffprobe on macOS:', ffprobePathValue)
    } catch (e) {
      log.warn('No system ffprobe found on macOS, please install via: brew install ffmpeg')
    }
  }

  log.info('FFprobe path:', ffprobePathValue)
  ffmpeg.setFfprobePath(ffprobePathValue)
}

initFFmpeg()

export function extractAudio(videoPath, audioPath) {
  return new Promise((resolve, reject) => {
    ffmpeg(videoPath)
      .noVideo()
      .save(audioPath)
      .on('end', () => {
        log.info('audio split done')
        resolve(true)
      })
      .on('error', (err) => {
        reject(err)
      })
  })
}

export async function toH264(videoPath, outputPath) {
  // const hasNvidia = await detectNvidia()
  return new Promise((resolve, reject) => {
    ffmpeg(videoPath)
      .videoCodec('libx264')
      .outputOptions('-pix_fmt yuv420p')
      .save(outputPath)
      .on('end', () => {
        log.info('video convert to h264 done')
        resolve(true)
      })
      .on('error', (err) => {
        reject(err)
      })
  })
}

function detectNvidia() {
  return new Promise((resolve) => {
    const exec = require('child_process').exec;
    exec('nvidia-smi', (error, stdout, stderr) => {
      if (error || stderr) {
        resolve(false);
      } else {
        resolve(true);
      }
    });
  });
}

export function getVideoDuration(videoPath) {
  return new Promise((resolve, reject) => {
    ffmpeg(videoPath).ffprobe((err, data) => {
      if (err) {
        log.error("🚀 ~ ffmpeg ~ err:", err)
        reject(err)
      } else if (data && data.streams && data.streams.length > 0) {
        resolve(data.streams[0].duration) // 单位秒
      } else {
        log.error('No streams found')
        reject(new Error('No streams found'))
      }
    })
  })
}
