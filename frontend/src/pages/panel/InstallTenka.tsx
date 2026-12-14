import { useEffect, useId, useState } from 'react';
import { Smartphone } from 'lucide-react';

type InstallPrompt = Event & {
  prompt(): Promise<{ outcome: 'accepted' | 'dismissed' }>;
};

export default function InstallTenka() {
  const instructionsId = useId();
  const [installPrompt, setInstallPrompt] = useState<InstallPrompt>();
  const [prompting, setPrompting] = useState(false);
  const [showInstructions, setShowInstructions] = useState(false);
  const [installed, setInstalled] = useState(false);

  useEffect(() => {
    const onPrompt = (event: Event) => {
      event.preventDefault();
      setInstallPrompt(event as InstallPrompt);
    };
    const onInstalled = () => {
      setInstallPrompt(undefined);
      setInstalled(true);
    };
    window.addEventListener('beforeinstallprompt', onPrompt);
    window.addEventListener('appinstalled', onInstalled);

    const manifest = document.createElement('link');
    manifest.rel = 'manifest';
    manifest.href = '/painel.webmanifest';
    document.head.append(manifest);

    // Safari can prefer the touch icon over the icons in the manifest.
    const touchIcon = document.querySelector<HTMLLinkElement>('link[rel="apple-touch-icon"]');
    const originalIcon = touchIcon?.getAttribute('href') ?? '/favicon.svg';
    touchIcon?.setAttribute('href', '/tenka-app/apple-touch-icon.png');

    return () => {
      manifest.remove();
      touchIcon?.setAttribute('href', originalIcon);
      window.removeEventListener('beforeinstallprompt', onPrompt);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);

  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent)
    || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const android = /Android/i.test(navigator.userAgent);
  const standalone = window.matchMedia('(display-mode: standalone)').matches
    || (navigator as Navigator & { standalone?: boolean }).standalone;

  if (installed || standalone || (!ios && !android && !installPrompt && !showInstructions)) {
    return null;
  }

  async function install() {
    if (!installPrompt) {
      setShowInstructions((visible) => !visible);
      return;
    }

    setPrompting(true);
    try {
      const { outcome } = await installPrompt.prompt();
      if (outcome === 'accepted') setInstalled(true);
      else setShowInstructions(true);
    } catch {
      setShowInstructions(true);
    } finally {
      setInstallPrompt(undefined);
      setPrompting(false);
    }
  }

  return (
    <div className="panel-login__install">
      <button
        type="button"
        className="panel-btn panel-btn--ghost"
        onClick={install}
        disabled={prompting}
        aria-expanded={installPrompt ? undefined : showInstructions}
        aria-controls={instructionsId}
      >
        <Smartphone size={17} aria-hidden="true" />
        Adicionar à tela inicial
      </button>
      <p id={instructionsId} hidden={!showInstructions}>
        {ios
          ? <>No Safari, toque em <strong>Compartilhar</strong> e em <strong>Adicionar à Tela de Início</strong>. Se aparecer, ative <strong>Abrir como App da Web</strong> e confirme.</>
          : <>No Chrome, abra o menu <strong>⋮</strong> e selecione <strong>Instalar app</strong> ou <strong>Adicionar à tela inicial</strong>. Confirme a instalação.</>}
      </p>
    </div>
  );
}
