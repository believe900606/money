import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// 若你的 GitHub Repo 名稱不是 ledger-app，請把 base 改成 '/你的Repo名稱/'
export default defineConfig({
  plugins: [react()],
  base: '/money/'
});