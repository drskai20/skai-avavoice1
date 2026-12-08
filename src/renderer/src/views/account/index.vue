<template>
  <div class="premier-account-page">
    <div class="hero-strip">
      <div>
        <div class="eyebrow">SKAI.AVATAR PREMIER • WEB + DESKTOP APPS SYNC</div>
        <h1>{{ userStore.isPremier ? 'Premier Full Context Active' : 'Unlock Full Context Enhancement' }}</h1>
        <p>
          {{
            userStore.isPremier
              ? 'Full 15,000-char context window, Context Vaults, AI Script Enhancer, and 1080p HD renders are unlocked.'
              : 'Public Starter caps scripts at 300 characters. Upgrade to Premier for $10/month to unlock Full Context across Web and Desktop Apps.'
          }}
        </p>
      </div>
      <div class="plan-pill" :class="{ active: userStore.isPremier }">
        {{ userStore.isPremier ? 'PREMIER • $10/mo ACTIVE' : 'PUBLIC STARTER • FREE' }}
      </div>
    </div>

    <div class="grid-two">
      <!-- Cloud Account & Sync -->
      <t-card title="Public Cloud Account &amp; Sync" :bordered="true" class="card-panel">
        <div class="field-block">
          <label class="field-label">Public Cloud Server URL</label>
          <div class="row-gap">
            <t-input v-model="cloudUrlInput" placeholder="https://skai-avatar-premier.drskapps.workers.dev" />
            <t-button variant="outline" @click="saveCloudUrl">Save</t-button>
          </div>
        </div>

        <div v-if="userStore.isLogined" class="profile-summary">
          <div class="kv"><span>Account</span><strong>{{ userStore.userInfo.name }} ({{ userStore.userInfo.email }})</strong></div>
          <div class="kv"><span>Plan</span><strong>{{ userStore.isPremier ? 'Premier Full Context ($10/mo)' : 'Public Starter (Free)' }}</strong></div>
          <div class="kv"><span>Context Window</span><strong>{{ userStore.maxContextChars.toLocaleString() }} characters</strong></div>
          <div v-if="userStore.licenseKey" class="kv">
            <span>License Key</span>
            <code>{{ userStore.licenseKey }}</code>
          </div>
          <div class="row-gap mt-12">
            <t-button variant="outline" @click="handleLogout">Sign Out</t-button>
          </div>
        </div>

        <div v-else class="auth-box">
          <t-radio-group v-model="authMode" variant="default-filled" class="mb-12">
            <t-radio-button value="login">Sign In</t-radio-button>
            <t-radio-button value="register">Create Account</t-radio-button>
          </t-radio-group>

          <t-input v-if="authMode === 'register'" v-model="form.name" placeholder="Full Name" class="mb-10" />
          <t-input v-model="form.email" placeholder="Email address" class="mb-10" />
          <t-input v-model="form.password" type="password" placeholder="Password (min 6 chars)" class="mb-12" />
          <t-button theme="primary" block :loading="loading" @click="submitAuth">
            {{ authMode === 'login' ? 'Sign In & Sync' : 'Create Public Account' }}
          </t-button>
        </div>
      </t-card>

      <!-- $10/mo Premier Subscription -->
      <t-card title="Premier Full Context Subscription — $10/month" :bordered="true" class="card-panel premier-card">
        <ul class="benefits-list">
          <li>✓ Expand context limit from 300 chars to <strong>15,000 characters</strong> per video</li>
          <li>✓ Unlimited <strong>Full Context Vaults</strong> (Persona, Glossary, Memory Notes)</li>
          <li>✓ Built-in <strong>AI Script &amp; Context Enhancer</strong> inside Video Studio</li>
          <li>✓ 1080p HD renders, zero watermark, Web + Desktop App sync</li>
        </ul>

        <div v-if="!userStore.isPremier" class="subscribe-actions">
          <t-input v-model="cardLast4" placeholder="Card Last 4 (e.g. 4242)" class="mb-10" />
          <t-button theme="primary" block :loading="loading" @click="handleSubscribe">
            Subscribe to Premier ($10/month)
          </t-button>
        </div>
        <div v-else class="subscribe-actions">
          <t-tag theme="success" variant="light" size="large" class="mb-10">Premier Full Context Active</t-tag>
          <t-button variant="outline" theme="danger" block :loading="loading" @click="handleCancel">
            Cancel Subscription
          </t-button>
        </div>

        <t-divider />
        <label class="field-label">Activate Desktop App with Premier License Key</label>
        <div class="row-gap">
          <t-input v-model="licenseInput" placeholder="SKAI-PREMIER-XXXX-XXXX-XXXX" />
          <t-button variant="outline" :loading="loading" @click="handleActivateLicense">Activate</t-button>
        </div>
      </t-card>
    </div>

    <!-- Context Vault Manager -->
    <t-card title="Synced Full Context Vaults" :bordered="true" class="card-panel mt-16">
      <div class="vault-grid">
        <div class="vault-list">
          <div v-for="ctx in userStore.contexts" :key="ctx.id" class="vault-item">
            <strong>{{ ctx.title }}</strong>
            <p>{{ ctx.persona }} • {{ ctx.tone }}</p>
          </div>
          <p v-if="!userStore.contexts.length" class="muted">Sign in or connect to Cloud to sync Context Vaults.</p>
        </div>
        <div class="vault-create">
          <t-input v-model="newVault.title" placeholder="New Context Vault Title" class="mb-8" />
          <t-input v-model="newVault.persona" placeholder="Presenter Persona" class="mb-8" />
          <t-textarea v-model="newVault.system_prompt" placeholder="Brand context, rules, and session memory..." :autosize="{ minRows: 2 }" class="mb-10" />
          <t-button theme="primary" :loading="loading" @click="handleCreateVault">Save Context Vault</t-button>
        </div>
      </div>
    </t-card>
  </div>
</template>

<script setup>
import { ref, reactive, onMounted } from 'vue'
import { MessagePlugin } from 'tdesign-vue-next'
import { useUserStore } from '@renderer/stores/user.js'

const userStore = useUserStore()
const loading = ref(false)
const authMode = ref('login')
const cloudUrlInput = ref(userStore.cloudUrl)
const cardLast4 = ref('4242')
const licenseInput = ref(userStore.licenseKey || '')

const form = reactive({ name: '', email: '', password: '' })
const newVault = reactive({ title: '', persona: '', system_prompt: '' })

onMounted(async () => {
  await userStore.initFromContext()
  cloudUrlInput.value = userStore.cloudUrl
  licenseInput.value = userStore.licenseKey || ''
})

async function saveCloudUrl() {
  await userStore.setCloudUrl(cloudUrlInput.value)
  MessagePlugin.success('Cloud server URL updated')
}

async function submitAuth() {
  loading.value = true
  try {
    if (authMode.value === 'login') {
      await userStore.loginToCloud({ email: form.email, password: form.password })
    } else {
      await userStore.registerToCloud({ name: form.name, email: form.email, password: form.password })
    }
    MessagePlugin.success('Synced with Premier Cloud!')
  } catch (err) {
    MessagePlugin.error(err.message)
  } finally {
    loading.value = false
  }
}

async function handleSubscribe() {
  loading.value = true
  try {
    await userStore.subscribePremier({ cardLast4: cardLast4.value || '4242' })
    licenseInput.value = userStore.licenseKey
    MessagePlugin.success('Premier Full Context ($10/month) activated!')
  } catch (err) {
    MessagePlugin.error(err.message)
  } finally {
    loading.value = false
  }
}

async function handleActivateLicense() {
  if (!licenseInput.value.trim()) return MessagePlugin.warning('Enter a Premier license key')
  loading.value = true
  try {
    await userStore.activateLicenseKey(licenseInput.value)
    MessagePlugin.success('Premier license activated on this Desktop App!')
  } catch (err) {
    MessagePlugin.error(err.message)
  } finally {
    loading.value = false
  }
}

async function handleCancel() {
  loading.value = true
  try {
    await userStore.cancelPremier()
    MessagePlugin.info('Subscription cancelled; reverted to Public Starter.')
  } catch (err) {
    MessagePlugin.error(err.message)
  } finally {
    loading.value = false
  }
}

async function handleCreateVault() {
  if (!newVault.title.trim()) return MessagePlugin.warning('Context Vault title is required')
  loading.value = true
  try {
    await userStore.saveContextVault({
      title: newVault.title,
      persona: newVault.persona,
      system_prompt: newVault.system_prompt
    })
    newVault.title = ''
    newVault.persona = ''
    newVault.system_prompt = ''
    MessagePlugin.success('Context Vault saved & synced!')
  } catch (err) {
    MessagePlugin.error(err.message)
  } finally {
    loading.value = false
  }
}

async function handleLogout() {
  await userStore.logout()
  MessagePlugin.info('Signed out')
}
</script>

<style lang="less" scoped>
.premier-account-page {
  height: calc(100vh - 60px);
  overflow-y: auto;
  padding: 22px;
  background: #f4f5f8;
}

.hero-strip {
  background: linear-gradient(135deg, #111827, #1e293b);
  color: #ffffff;
  border-radius: 14px;
  padding: 22px 26px;
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 20px;
  margin-bottom: 18px;

  .eyebrow {
    font-size: 11px;
    font-weight: 700;
    letter-spacing: 1.2px;
    color: #38bdf8;
    margin-bottom: 6px;
  }

  h1 {
    font-size: 22px;
    margin: 0 0 6px;
  }

  p {
    margin: 0;
    color: #cbd5e1;
    font-size: 13px;
  }
}

.plan-pill {
  padding: 8px 14px;
  border-radius: 999px;
  font-size: 12px;
  font-weight: 700;
  white-space: nowrap;
  background: rgba(255, 255, 255, 0.12);

  &.active {
    background: linear-gradient(135deg, #6366f1, #06b6d4);
  }
}

.grid-two {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 16px;
}

.card-panel {
  border-radius: 12px;
}

.field-label {
  display: block;
  font-size: 12px;
  color: #64748b;
  margin-bottom: 6px;
  font-weight: 600;
}

.row-gap {
  display: flex;
  gap: 8px;
  align-items: center;
}

.kv {
  display: flex;
  justify-content: space-between;
  padding: 8px 0;
  border-bottom: 1px solid #f1f5f9;
  font-size: 13px;

  span {
    color: #64748b;
  }
}

.benefits-list {
  list-style: none;
  padding: 0;
  margin: 0 0 16px;
  display: flex;
  flex-direction: column;
  gap: 8px;
  font-size: 13px;
  color: #334155;
}

.vault-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 16px;
}

.vault-item {
  padding: 10px 12px;
  border: 1px solid #e2e8f0;
  border-radius: 8px;
  margin-bottom: 8px;

  p {
    margin: 4px 0 0;
    font-size: 12px;
    color: #64748b;
  }
}

.muted {
  color: #64748b;
  font-size: 13px;
}

.mb-8 { margin-bottom: 8px; }
.mb-10 { margin-bottom: 10px; }
.mb-12 { margin-bottom: 12px; }
.mt-12 { margin-top: 12px; }
.mt-16 { margin-top: 16px; }
</style>
