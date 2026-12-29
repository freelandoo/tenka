import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { seoPlugin } from './scripts/seo-plugin';
import { innovationWeekDevPlugin } from './scripts/innovation-week-dev';

export default defineConfig({
  plugins: [react(), tailwindcss(), seoPlugin(), innovationWeekDevPlugin()],
  // O worker da nova experiência importa cada cena sob demanda; isso exige módulos ES.
  worker: { format: 'es' },
});
