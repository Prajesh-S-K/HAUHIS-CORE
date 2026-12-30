import {defineConfig} from 'vite';
import tailwindcss from '@tailwindcss/vite';
export default defineConfig({
  plugins:[tailwindcss()],
  server:{proxy:{'/rover-v2/':'http://127.0.0.1:8000','/api':{target:'http://127.0.0.1:8000',ws:true}}},
  build:{rollupOptions:{output:{manualChunks:{charts:['recharts']}}}},
  test:{environment:'jsdom',setupFiles:['./src/test/setup.js'],include:['src/**/*.test.{js,jsx}'],restoreMocks:true},
});
