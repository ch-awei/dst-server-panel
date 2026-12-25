import axios from 'axios';
import { ElMessage } from 'element-plus';

const http = axios.create({
  baseURL: '/api',
  timeout: 60000,
  withCredentials: true,
});

http.interceptors.response.use(
  (res) => res.data,
  (err) => {
    const status = err.response?.status;
    const message = err.response?.data?.message || err.message || '请求失败';
    if (status === 401) {
      if (!location.pathname.startsWith('/login')) location.href = '/login';
    } else if (status === 428) {
      if (!location.pathname.startsWith('/init')) location.href = '/init';
    } else if (!err.config?.silent) {
      ElMessage.error(message);
    }
    const e = new Error(message);
    e.status = status;
    e.payload = err.response?.data;
    return Promise.reject(e);
  },
);

export async function get(url, params, config = {}) {
  const body = await http.get(url, { params, ...config });
  return body.data;
}

export async function post(url, data, config = {}) {
  const body = await http.post(url, data, config);
  return body.data;
}

export async function put(url, data) {
  const body = await http.put(url, data);
  return body.data;
}

export async function patch(url, data) {
  const body = await http.patch(url, data);
  return body.data;
}

export async function del(url, params) {
  const body = await http.delete(url, { params });
  return body.data;
}

export async function upload(url, formData, onProgress) {
  const body = await http.post(url, formData, {
    headers: { 'Content-Type': 'multipart/form-data' },
    timeout: 10 * 60 * 1000,
    onUploadProgress: (e) => {
      if (onProgress && e.total) onProgress(Math.round((e.loaded / e.total) * 100));
    },
  });
  return body.data;
}
