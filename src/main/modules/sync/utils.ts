import { createCipheriv, createDecipheriv, publicEncrypt, privateDecrypt, constants, pbkdf2Sync, randomBytes, createHash } from 'node:crypto'
import os from 'node:os'
import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'
import cp from 'node:child_process'


// https://stackoverflow.com/a/75309339
export const getComputerName = () => {
  let name: string | undefined
  switch (process.platform) {
    case 'win32':
      name = process.env.COMPUTERNAME
      break
    case 'darwin':
      try {
        name = cp.execSync('scutil --get ComputerName').toString().trim()
      } catch {}
      break
    case 'linux':
      // Don't fail even if hostnamectl is unavailable
      try {
        name = cp.execSync('hostnamectl --pretty').toString().trim()
      } catch {}
      break
  }
  if (!name) name = os.hostname()
  return name
}

const gzip = async(data: string) => new Promise<string>((resolve, reject) => {
  zlib.gzip(data, (err, buf) => {
    if (err) {
      reject(err)
      return
    }
    resolve(buf.toString('base64'))
  })
})
const unGzip = async(data: string) => new Promise<string>((resolve, reject) => {
  zlib.gunzip(Buffer.from(data, 'base64'), (err, buf) => {
    if (err) {
      reject(err)
      return
    }
    resolve(buf.toString())
  })
})

export const encodeData = async(data: string) => {
  return data.length > 1024
    ? 'cg_' + await gzip(data)
    : data
}

export const decodeData = async(enData: string) => {
  return enData.substring(0, 3) == 'cg_'
    ? await unGzip(enData.replace('cg_', ''))
    : enData
}


/**
 * 内容指纹（SHA-256）。
 *
 * 用于「同一份内容算出同一个 key」的等价判定：不做密钥派生、不参与签名，
 * 因此可以独立替换。历史快照里的旧键由快照管理器在启动时按内容重算迁移。
 */
export const toContentKey = (str: string) => createHash('sha256').update(str).digest('hex')

/**
 * 从同步口令派生 AES-256-GCM 密钥（PBKDF2-HMAC-SHA256）。
 *
 * 旧实现用 MD5 截断 16 位当 AES-128-ECB 密钥：既无盐也无迭代，ECB 还泄露明文块结构。
 * 现在统一 PBKDF2（固定协议盐 + 12 万次迭代）派生 32 字节，配合 GCM 的认证标签，
 * 报文体同时获得机密性与完整性。盐是协议的一部分（口令才是唯一秘密），
 * 因此写成常量；迭代次数单独列出，便于整体调高。
 */
export const deriveSyncKey = (password: string) => {
  const salt = Buffer.from('chiverve-music/sync/aes-256-gcm', 'utf8')
  return pbkdf2Sync(password, salt, 120_000, 32, 'sha256')
}

const GCM_IV_BYTES = 12
const GCM_TAG_BYTES = 16

/**
 * AES-256-GCM 加密，输出 `base64(iv || tag || ciphertext)`。
 *
 * 报文自带 IV 与认证标签，解密方无需额外协商；GCM 在解密时校验标签，
 * 密文被篡改或密钥不对都会直接抛错，不再像 ECB 那样「解出乱码也算成功」。
 */
export const aesEncrypt = (text: string, key: string) => {
  const keyBuffer = Buffer.from(key, 'base64')
  const iv = randomBytes(GCM_IV_BYTES)
  const cipher = createCipheriv('aes-256-gcm', keyBuffer, iv)
  const ciphertext = Buffer.concat([cipher.update(Buffer.from(text)), cipher.final()])
  return Buffer.concat([iv, cipher.getAuthTag(), ciphertext]).toString('base64')
}

export const aesDecrypt = (text: string, key: string) => {
  const keyBuffer = Buffer.from(key, 'base64')
  const payload = Buffer.from(text, 'base64')
  const iv = payload.subarray(0, GCM_IV_BYTES)
  const tag = payload.subarray(GCM_IV_BYTES, GCM_IV_BYTES + GCM_TAG_BYTES)
  const ciphertext = payload.subarray(GCM_IV_BYTES + GCM_TAG_BYTES)
  const decipher = createDecipheriv('aes-256-gcm', keyBuffer, iv)
  decipher.setAuthTag(tag)
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString()
}

export const rsaEncrypt = (buffer: Buffer, key: string): string => {
  return publicEncrypt({ key, padding: constants.RSA_PKCS1_OAEP_PADDING }, buffer).toString('base64')
}
export const rsaDecrypt = (buffer: Buffer, key: string): Buffer => {
  return privateDecrypt({ key, padding: constants.RSA_PKCS1_OAEP_PADDING }, buffer)
}


export const exists = async(path: string) => fs.promises.stat(path).then(() => true).catch(() => false)

/**
 * 把常量相对路径拼到数据根下，并校验结果仍在根内。
 *
 * 这里所有调用方的片段都来自 `constants_sync` 的固定枚举，正常不会越界；
 * 之所以仍做一次 resolve + 前缀校验，是为了让「数据根 + 片段」这条链在
 * 被将来的人改成含用户输入的参数时立刻失败，而不是静默写到根目录之外。
 */
export const resolveDataPath = (root: string, ...segments: string[]) => {
  const base = path.resolve(root)
  const target = path.resolve(base, ...segments)
  if (target !== base && !target.startsWith(base + path.sep)) {
    throw new Error(`path escapes data root: ${segments.join('/')}`)
  }
  return target
}
