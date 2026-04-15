import axios from "axios";
import { getToken, clearAuth } from "./utils/auth";

// IMPORTANT: must be exactly http://127.0.0.1:8000 (no /api)
const RAW = import.meta.env.VITE_API_BASE_URL || "http://127.0.0.1:8000";
export const API_BASE = RAW.replace(/\/+$/, "");

const api = axios.create({
  baseURL: API_BASE,
  timeout: 120000,
});

api.interceptors.request.use((config) => {
  const token = getToken();
  if (token) config.headers.Authorization = `Bearer ${token}`;
  return config;
});

api.interceptors.response.use(
  (r) => r,
  (err) => {
    if (err?.response?.status === 401) clearAuth();
    return Promise.reject(err);
  }
);

export default api;
