<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import api, { getApiErrorMessage } from '@/api'
import BaseInput from '@/components/ui/BaseInput.vue'
import BrandMark from '@/components/ui/BrandMark.vue'

const router = useRouter()
const cardKey = ref('')
const username = ref('')
const password = ref('')
const confirmPassword = ref('')
const loading = ref(false)
const succeeded = ref(false)
const allowRegistration = ref(true)
const checkingConfig = ref(true)
const errorMessage = ref('')

const usernameValid = computed(() => {
  const name = username.value.trim()
  if (!name) return { valid: false, message: '' }
  if (!/^[A-Za-z0-9_]{3,32}$/.test(name)) return { valid: false, message: '需为 3-32 位字母、数字或下划线' }
  return { valid: true, message: '' }
})

async function loadConfig() {
  try {
    const res = await api.get('/api/auth/registration-config')
    allowRegistration.value = res.data?.data?.allowRegistration !== false
  }
  catch {
    allowRegistration.value = true
  }
  finally {
    checkingConfig.value = false
  }
}

function validate(): string {
  if (!cardKey.value.trim()) return '请输入卡密'
  if (!usernameValid.value.valid) return usernameValid.value.message || '请输入用户名'
  if (password.value.length < 6) return '密码长度至少 6 位'
  if (!/[a-z]/.test(password.value) && !/[A-Z]/.test(password.value)) return '密码需包含字母'
  if (!/\d/.test(password.value)) return '密码需包含数字'
  if (password.value !== confirmPassword.value) return '两次输入的密码不一致'
  return ''
}

async function handleSubmit() {
  if (loading.value) return
  errorMessage.value = validate()
  if (errorMessage.value) return
  loading.value = true
  try {
    const res = await api.post('/api/register', {
      username: username.value.trim(),
      password: password.value,
      cardKey: cardKey.value.trim(),
    })
    if (res.data.ok) {
      succeeded.value = true
      setTimeout(() => router.push('/login'), 1200)
    }
    else {
      errorMessage.value = res.data.error || '注册失败'
    }
  }
  catch (e: any) {
    errorMessage.value = getApiErrorMessage(e, '注册失败，请稍后重试')
  }
  finally {
    loading.value = false
  }
}

onMounted(loadConfig)
</script>

<template>
  <main class="register-container">
    <section class="register-card">
      <div v-if="succeeded" class="register-success">
        <span class="success-icon"><span class="i-carbon-checkmark-filled" /></span>
        <h1>注册成功</h1>
        <p>正在跳转到登录页，请使用新账号登录。</p>
        <RouterLink to="/login" class="primary-link">
          立即登录
        </RouterLink>
      </div>

      <template v-else>
        <header class="register-head">
          <span class="logo-icon"><BrandMark :size="34" /></span>
          <div>
            <span class="kicker">QQ FARM</span>
            <h1>注册账号</h1>
            <p>注册后登录，即可管理自己名下的农场账号。</p>
          </div>
        </header>

        <div v-if="checkingConfig" class="state-box">
          正在检查注册状态…
        </div>
        <div v-else-if="!allowRegistration" class="state-box state-box--warn">
          当前已关闭新用户注册，请联系管理员开启。
        </div>

        <form v-else class="register-form" @submit.prevent="handleSubmit">
          <label class="field">
            <span>卡密</span>
            <BaseInput v-model="cardKey" placeholder="请输入管理员提供的卡密" autocomplete="off" />
            <small>注册必须填写时间卡密，每张卡密仅可使用一次；注册后获得卡密设置的账号配额和有效期</small>
          </label>

          <label class="field">
            <span>用户名</span>
            <BaseInput v-model="username" placeholder="3-32 位字母、数字或下划线" autocomplete="username" />
            <small v-if="username && !usernameValid.valid">{{ usernameValid.message }}</small>
          </label>

          <label class="field">
            <span>密码</span>
            <BaseInput v-model="password" type="password" placeholder="至少 6 位，建议字母+数字" autocomplete="new-password" />
            <small>密码需包含字母和数字，至少 6 位</small>
          </label>

          <label class="field">
            <span>确认密码</span>
            <BaseInput v-model="confirmPassword" type="password" placeholder="再次输入密码" autocomplete="new-password" />
          </label>

          <div v-if="errorMessage" class="error-box" role="alert">
            <span class="i-carbon-warning-alt" /> {{ errorMessage }}
          </div>

          <button class="submit-btn" type="submit" :disabled="loading">
            {{ loading ? '正在注册…' : '注册' }}
          </button>
        </form>

        <footer class="register-footer">
          已有账号？
          <RouterLink to="/login" class="login-link">
            返回登录
          </RouterLink>
        </footer>
      </template>
    </section>
  </main>
</template>

<style scoped>
.register-container {
  display: grid;
  min-height: 100dvh;
  place-items: center;
  padding: 28px 18px;
  color: var(--theme-text);
  background: var(--app-bg);
}

.register-card {
  width: min(440px, 100%);
  padding: 30px;
  border: 1px solid var(--glass-border);
  border-radius: var(--ui-radius-card);
  background: var(--surface-1);
  box-shadow: var(--glass-edge), var(--glass-shadow);
}

.register-head {
  display: flex;
  align-items: center;
  gap: 14px;
  padding-bottom: 22px;
  border-bottom: 1px solid var(--surface-border);
}

.logo-icon {
  display: grid;
  width: 56px;
  height: 56px;
  flex: none;
  place-items: center;
  border: 1px solid var(--surface-border);
  border-radius: 16px;
  background: var(--surface-2);
}

.kicker {
  font-size: 11px;
  letter-spacing: 0.14em;
  color: var(--muted-text);
}

.register-head h1 {
  margin: 2px 0 4px;
  font-size: 22px;
}

.register-head p {
  margin: 0;
  font-size: 13px;
  color: var(--muted-text);
  line-height: 1.5;
}

.register-form {
  display: flex;
  flex-direction: column;
  gap: 16px;
  margin-top: 22px;
}

.field {
  display: flex;
  flex-direction: column;
  gap: 7px;
  font-size: 13px;
  font-weight: 600;
}

.field small {
  font-weight: 400;
  color: var(--muted-text);
}

.error-box {
  padding: 10px 12px;
  border: 1px solid rgba(220, 38, 38, 0.35);
  border-radius: 10px;
  background: rgba(220, 38, 38, 0.08);
  color: #dc2626;
  font-size: 13px;
  line-height: 1.5;
}

.submit-btn {
  height: 44px;
  margin-top: 4px;
  border: 0;
  border-radius: 12px;
  background: var(--ui-primary, #3b82f6);
  color: #fff;
  font-size: 15px;
  font-weight: 600;
  cursor: pointer;
}

.submit-btn:disabled {
  opacity: 0.65;
  cursor: not-allowed;
}

.state-box {
  margin-top: 22px;
  padding: 16px;
  border: 1px solid var(--surface-border);
  border-radius: 12px;
  background: var(--surface-2);
  font-size: 14px;
  line-height: 1.6;
}

.state-box--warn {
  color: #b45309;
}

.register-footer {
  margin-top: 18px;
  text-align: center;
  font-size: 13px;
  color: var(--muted-text);
}

.login-link {
  color: var(--ui-primary, #3b82f6);
  font-weight: 600;
  text-decoration: none;
}

.register-success {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
  padding: 14px 0 4px;
  text-align: center;
}

.success-icon {
  display: grid;
  width: 58px;
  height: 58px;
  place-items: center;
  border-radius: 50%;
  background: rgba(22, 163, 74, 0.12);
  color: #16a34a;
  font-size: 32px;
}

.register-success h1 {
  margin: 4px 0 0;
  font-size: 21px;
}

.register-success p {
  margin: 0;
  color: var(--muted-text);
  font-size: 13px;
}

.primary-link {
  margin-top: 10px;
  padding: 10px 22px;
  border-radius: 12px;
  background: var(--ui-primary, #3b82f6);
  color: #fff;
  text-decoration: none;
  font-weight: 600;
}
</style>
