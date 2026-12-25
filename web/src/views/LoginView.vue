<template>
  <div class="login-page">
    <div class="login-visual">
      <div class="visual-inner">
        <div class="badge">DON'T STARVE TOGETHER</div>
        <h1>把专服运维<br />收进一个网页</h1>
        <p>初始化 · 存档 · MOD · 自动备份 · 控制台<br />都在这块面板里完成。</p>
        <ul class="feature-list">
          <li><el-icon><CircleCheck /></el-icon> 多存档管理，一键启停</li>
          <li><el-icon><CircleCheck /></el-icon> 全员退出自动备份，2 小时窗口去重</li>
          <li><el-icon><CircleCheck /></el-icon> MOD 配置项可视化编辑</li>
        </ul>
      </div>
    </div>

    <div class="login-form-wrap">
      <div class="login-card">
        <div class="mark">DS</div>
        <h2>登录面板</h2>
        <p class="sub">使用初始化时设置的账号密码</p>
        <el-form :model="form" @submit.prevent="submit" label-position="top" size="large">
          <el-form-item label="用户名">
            <el-input v-model="form.username" placeholder="请输入用户名" autocomplete="username" />
          </el-form-item>
          <el-form-item label="密码">
            <el-input
              v-model="form.password"
              type="password"
              show-password
              placeholder="请输入密码"
              autocomplete="current-password"
              @keyup.enter="submit"
            />
          </el-form-item>
          <el-button type="primary" class="submit" :loading="loading" @click="submit">登录</el-button>
        </el-form>
        <div class="foot">
          <span v-if="mode === 'mock'" class="mock-tip">当前为 MOCK 演示模式，数据来自本地样例存档</span>
          <span v-else class="mock-tip">面板运行在 Linux 主机上，可直接管理 DST 专服</span>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup>
import { computed, reactive, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ElMessage } from 'element-plus';
import { useAuthStore } from '../stores/auth.js';

const router = useRouter();
const route = useRoute();
const auth = useAuthStore();
const loading = ref(false);
const form = reactive({ username: '', password: '' });
const mode = computed(() => auth.mode);

async function submit() {
  if (!form.username || !form.password) {
    ElMessage.warning('请输入用户名和密码');
    return;
  }
  loading.value = true;
  try {
    await auth.login(form.username, form.password);
    router.replace(route.query.redirect || '/');
  } catch (err) {
    ElMessage.error(err.message || '登录失败');
  } finally {
    loading.value = false;
  }
}
</script>

<style scoped>
.login-page {
  min-height: 100vh;
  display: grid;
  grid-template-columns: 1.1fr 1fr;
  background: var(--el-bg-color-page);
}

.login-visual {
  background:
    radial-gradient(circle at 20% 20%, color-mix(in srgb, var(--el-color-white) 12%, transparent), transparent 45%),
    linear-gradient(150deg, var(--el-color-black) 0%, var(--el-color-primary-dark-2) 55%, var(--el-color-primary) 100%);
  color: var(--el-color-white);
  display: flex;
  align-items: center;
  padding: 4rem;
}

.visual-inner {
  max-width: 28.75rem;
}

.badge {
  font-size: var(--el-font-size-extra-small);
  letter-spacing: 2px;
  opacity: 0.65;
  margin-bottom: 1.5rem;
}

h1 {
  font-size: 2.5rem;
  line-height: 1.25;
  margin: 0 0 1.25rem;
  font-weight: 650;
  letter-spacing: 0.5px;
}

.visual-inner p {
  color: var(--el-color-white);
  opacity: 0.72;
  line-height: 1.8;
  margin: 0 0 1.75rem;
  font-size: var(--el-font-size-base);
}

.feature-list {
  list-style: none;
  padding: 0;
  margin: 0;
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
  font-size: var(--el-font-size-small);
  color: var(--el-color-white);
  opacity: 0.86;
}

.feature-list li {
  display: flex;
  align-items: center;
  gap: 0.5rem;
}

.login-form-wrap {
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 2.5rem;
}

.login-card {
  width: 100%;
  max-width: 23.75rem;
}

.mark {
  width: 2.5rem;
  height: 2.5rem;
  background: var(--el-color-primary);
  color: var(--el-color-white);
  display: flex;
  align-items: center;
  justify-content: center;
  font-weight: 700;
  margin-bottom: 1.25rem;
}

h2 {
  margin: 0 0 0.5rem;
  font-size: var(--el-font-size-large);
  font-weight: 650;
}

.sub {
  margin: 0 0 1.5rem;
  color: var(--el-text-color-secondary);
  font-size: var(--el-font-size-small);
}

.submit {
  width: 100%;
  margin-top: 0.25rem;
}

.foot {
  margin-top: 1.25rem;
  text-align: center;
}

.mock-tip {
  font-size: var(--el-font-size-extra-small);
  color: var(--el-text-color-placeholder);
}

@media (max-width: 900px) {
  .login-page {
    grid-template-columns: 1fr;
  }
  .login-visual {
    display: none;
  }
}
</style>
