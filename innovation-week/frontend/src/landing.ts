import { isEmbedded } from './preview.ts';
import './styles/showroom.css';

const showroom = isEmbedded && new URLSearchParams(location.search).get('showroom') === '1';

if (showroom) {
  // The opening uses the same markup and label as the full landing. CSS
  // animates it without starting the campaign's 3D, storage, or API client.
  const html = document.documentElement;
  html.classList.add('no-boot');
  html.dataset.tier = 'low';
  const kicker = document.getElementById('hero-kicker');
  if (kicker) kicker.textContent = 'INNOVATION WEEK 2026';
  html.dataset.tenkaShowroom = 'ready';
} else {
  void import('./main.ts').catch((error) => {
    document.documentElement.classList.add('no-boot');
    console.error('[innovation-week] Não foi possível iniciar a experiência.', error);
  });
}
