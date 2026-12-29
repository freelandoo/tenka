import { CONTACT_EMAIL, PHONE_DISPLAY, PHONE_E164, SERVICE_AREAS, hasWhatsapp } from '../../config/contact';
import { CONTACT_DIVISIONS, useContactForm } from '../../hooks/useContactForm';
import { routeFor } from '../../seo/routes';
import { BotaoWhatsapp, Duvidas } from '../Blocos';
import Casca from '../Casca';
import type { DivisaoFilha } from '../contrato';
import { Bloco, Topo } from './Interna';

export default function Contato() {
  const f = useContactForm();
  return (
    // A página veste a cor da divisão escolhida.
    <Casca divisao={f.division as DivisaoFilha} titulo="Contato">
      <Topo
        titulo="Conte o que você precisa."
        texto="Fazemos um diagnóstico sem compromisso, com o tempo necessário para entender o seu projeto."
        acoes={
          <>
            <BotaoWhatsapp rota="/contato">Chamar no WhatsApp</BotaoWhatsapp>
            <a className="nv-link" href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>
          </>
        }
        midia={
          <form className="nt-form" onSubmit={f.handleSubmit}>
            <fieldset>
              <legend>É sobre o quê?</legend>
              {CONTACT_DIVISIONS.map((d) => (
                <label key={d.id} className="nt-escolha">
                  <input type="radio" name="divisao" value={d.id} checked={f.division === d.id} onChange={() => f.setDivision(d.id)} />
                  <span><strong>{d.label}</strong>{d.hint}</span>
                </label>
              ))}
            </fieldset>
            <label>Seu nome<input value={f.name} onChange={(e) => f.setName(e.target.value)} autoComplete="name" required /></label>
            <label>Seu e-mail<input type="email" value={f.email} onChange={(e) => f.setEmail(e.target.value)} autoComplete="email" required /></label>
            <label>Empresa (opcional)<input value={f.company} onChange={(e) => f.setCompany(e.target.value)} autoComplete="organization" /></label>
            <label>O que precisa acontecer<textarea rows={4} value={f.brief} onChange={(e) => f.setBrief(e.target.value)} placeholder="Objetivo, prazo e o que já existe" required /></label>
            {f.error && <p role="alert">{f.error}</p>}
            <button type="submit" className="nv-botao">{hasWhatsapp ? 'Enviar pelo WhatsApp' : 'Enviar por e-mail'}</button>
            <small>O botão abre {hasWhatsapp ? 'o WhatsApp' : 'o seu e-mail'} com a mensagem pronta. Você revisa antes de enviar.</small>
          </form>
        }
      />
      <Bloco titulo="Onde atendemos.">
        <p className="nt-grande">Online em todo o Brasil. Presencial em {SERVICE_AREAS.join(' e ')}, com visita agendada.</p>
        <a className="nv-link" href={`tel:${PHONE_E164}`}>{PHONE_DISPLAY}</a>
      </Bloco>
      <Bloco titulo="Perguntas frequentes."><Duvidas itens={routeFor('/contato')?.faq ?? []} /></Bloco>
    </Casca>
  );
}
