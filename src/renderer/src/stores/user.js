import { defineStore } from 'pinia'
import { useAppStore } from './app'
import { getContext, saveContext } from '@renderer/api/index.js'
import {
  premierTokenKey,
  premierLicenseKey,
  premierCloudUrlKey,
  DEFAULT_CLOUD_URL,
  FREE_MAX_CONTEXT_CHARS,
  PREMIER_MAX_CONTEXT_CHARS
} from '@renderer/utils/const.js'

export const useUserStore = defineStore('user', {
  state: () => ({
    userInfo: {},
    token: '',
    plan: 'free',
    licenseKey: '',
    cloudUrl: DEFAULT_CLOUD_URL,
    contexts: [],
    selectedContextId: null,
    initialized: false
  }),
  getters: {
    isLogined: (state) => !!state.token && !!state.userInfo?.id,
    isPremier: (state) => state.plan === 'premier',
    maxContextChars: (state) =>
      state.plan === 'premier' ? PREMIER_MAX_CONTEXT_CHARS : FREE_MAX_CONTEXT_CHARS
  },
  actions: {
    async requestCloud(endpoint, options = {}) {
      const base = (this.cloudUrl || DEFAULT_CLOUD_URL).replace(/\/$/, '')
      const headers = { ...(options.headers || {}) }
      if (this.token) headers.Authorization = `Bearer ${this.token}`
      if (options.body && !headers['Content-Type']) {
        headers['Content-Type'] = 'application/json'
      }
      const res = await fetch(`${base}${endpoint}`, { ...options, headers })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        const err = new Error(data.msg || `Cloud error (${res.status})`)
        err.data = data
        throw err
      }
      return data
    },

    async persistAuth({ token, user }) {
      if (token !== undefined) {
        this.token = token
        await saveContext(premierTokenKey, token).catch(() => {})
      }
      if (user) {
        this.userInfo = user
        this.plan = user.plan || 'free'
        this.licenseKey = user.license_key || ''
        await saveContext(premierLicenseKey, this.licenseKey).catch(() => {})
      }
    },

    async initFromContext() {
      if (this.initialized) return
      try {
        const [tokRow, licRow, urlRow] = await Promise.all([
          getContext(premierTokenKey).catch(() => null),
          getContext(premierLicenseKey).catch(() => null),
          getContext(premierCloudUrlKey).catch(() => null)
        ])
        if (urlRow?.val) this.cloudUrl = urlRow.val
        if (tokRow?.val) this.token = tokRow.val
        if (licRow?.val) {
          this.licenseKey = licRow.val
          if (licRow.val.startsWith('SKAI-PREMIER-')) {
            this.plan = 'premier'
          }
        }
        if (this.token) {
          const me = await this.requestCloud('/api/auth/me').catch(() => null)
          if (me?.user) {
            await this.persistAuth({ user: me.user })
            await this.fetchContexts().catch(() => {})
          }
        }
      } finally {
        this.initialized = true
      }
    },

    async setCloudUrl(url) {
      this.cloudUrl = (url || DEFAULT_CLOUD_URL).trim()
      await saveContext(premierCloudUrlKey, this.cloudUrl).catch(() => {})
    },

    async loginToCloud({ email, password }) {
      const res = await this.requestCloud('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email, password })
      })
      await this.persistAuth(res)
      await this.fetchContexts().catch(() => {})
      return res.user
    },

    async registerToCloud({ name, email, password }) {
      const res = await this.requestCloud('/api/auth/register', {
        method: 'POST',
        body: JSON.stringify({ name, email, password })
      })
      await this.persistAuth(res)
      await this.fetchContexts().catch(() => {})
      return res.user
    },

    async ensureCloudSession() {
      if (this.token && this.userInfo?.id) return this.userInfo
      const res = await this.requestCloud('/api/auth/guest', { method: 'POST' })
      await this.persistAuth(res)
      await this.fetchContexts().catch(() => {})
      return res.user
    },

    async subscribePremier({ cardLast4 = '4242' } = {}) {
      await this.ensureCloudSession()
      const res = await this.requestCloud('/api/billing/subscribe-premier', {
        method: 'POST',
        body: JSON.stringify({ card_last4: cardLast4 })
      })
      await this.persistAuth({ user: res.user })
      return res.user
    },

    async activateLicenseKey(licenseKey) {
      const clean = (licenseKey || '').trim().toUpperCase()
      await this.ensureCloudSession()
      const res = await this.requestCloud('/api/billing/activate-license', {
        method: 'POST',
        body: JSON.stringify({ license_key: clean })
      })
      await this.persistAuth({ user: res.user })
      return res.user
    },

    async cancelPremier() {
      const res = await this.requestCloud('/api/billing/cancel', { method: 'POST' })
      await this.persistAuth({ user: res.user })
      return res.user
    },

    async fetchContexts() {
      if (!this.token) return []
      const res = await this.requestCloud('/api/contexts')
      this.contexts = res.contexts || []
      if (!this.selectedContextId && this.contexts.length) {
        this.selectedContextId = this.contexts[0].id
      }
      return this.contexts
    },

    async saveContextVault(payload) {
      await this.ensureCloudSession()
      const res = await this.requestCloud('/api/contexts', {
        method: 'POST',
        body: JSON.stringify(payload)
      })
      await this.fetchContexts()
      return res.context
    },

    async enhanceScript({ draft, contextId, language = 'en' }) {
      await this.ensureCloudSession()
      return this.requestCloud('/api/context/enhance', {
        method: 'POST',
        body: JSON.stringify({ draft, context_id: contextId || this.selectedContextId, language })
      })
    },

    setToken(token) {
      this.token = token
    },
    setUserInfo(userInfo) {
      this.userInfo = userInfo
    },
    async logout() {
      this.token = ''
      this.userInfo = {}
      this.plan = 'free'
      this.licenseKey = ''
      this.contexts = []
      await saveContext(premierTokenKey, '').catch(() => {})
      await saveContext(premierLicenseKey, '').catch(() => {})
    },
    async loginGuard() {
      if (this.isLogined) {
        return this.userInfo
      } else {
        const appStore = useAppStore()
        await appStore.loginApp()
        if (this.isLogined) {
          return this.userInfo
        } else {
          throw new Error('登录失败')
        }
      }
    }
  }
})
