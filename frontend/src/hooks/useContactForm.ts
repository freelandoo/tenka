import { useState, type FormEvent } from 'react';
import { hasWhatsapp, mailtoUrl, whatsappUrl } from '../config/contact';
import { isValidEmail, normalizeEmailInput } from '../features/panel/format';
import { trackLead } from '../lib/analytics';
import { saveLead } from '../lib/api/leads';

export const CONTACT_DIVISIONS = [
  {
    id: 'games',
    label: 'Games e realidade virtual',
    hint: 'Jogos, advergame, gamificação, ativação em evento, treinamento em VR',
  },
  {
    id: 'studios',
    label: '3D, branding e identidade',
    hint: 'Maquete 3D, animação 3D, mockup de produto, identidade visual, logo',
  },
  {
    id: 'tech',
    label: 'Sites, sistemas e automações',
    hint: 'Site, SaaS, sistema sob medida, aplicativo, automação com IA',
  },
];

/** Estado e envio do formulário de contato, igual no site atual e em /novo. */
export function useContactForm() {
  // `?divisao=tech` chega das páginas de divisão; valor desconhecido cai no padrão.
  const [division, setDivision] = useState(
    () => CONTACT_DIVISIONS.find((d) => d.id === new URLSearchParams(window.location.search).get('divisao'))?.id ?? 'games',
  );
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [company, setCompany] = useState('');
  const [brief, setBrief] = useState('');
  const [error, setError] = useState<string | null>(null);

  const selected = CONTACT_DIVISIONS.find((item) => item.id === division) ?? CONTACT_DIVISIONS[0];

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (!isValidEmail(email)) {
      setError('Informe um e-mail válido para podermos responder.');
      return;
    }
    setError(null);

    const subject = `Projeto — ${selected.label}`;
    const body = [
      `Divisão: ${selected.label}`,
      `Nome: ${name || '—'}`,
      `E-mail: ${normalizeEmailInput(email)}`,
      `Empresa: ${company || '—'}`,
      '',
      brief || '—',
    ].join('\n');

    const method = hasWhatsapp ? 'whatsapp' : 'email';
    if (hasWhatsapp) {
      // Nova aba, e antes do await: `location.href` descarta o formulário, e
      // depois do await o navegador deixa de tratar a abertura como resultado
      // do clique — o bloqueador de popup barra a janela.
      window.open(whatsappUrl(`Olá, TENKA! ${body}`), '_blank', 'noopener');
    }

    const stored = await saveLead({
      source: 'contato',
      division: selected.id,
      name: name.trim(),
      email: normalizeEmailInput(email),
      company: company.trim(),
      message: body,
    });
    trackLead(method, `contato_${selected.id}`, stored);

    if (!hasWhatsapp) window.location.href = mailtoUrl(subject, body);
  }

  return { division, setDivision, name, setName, email, setEmail, company, setCompany, brief, setBrief, error, handleSubmit };
}
