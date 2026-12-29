import { SOCIAL_PROFILES } from '../config/contact';

/** Ícone por endereço: rede nova em `SOCIAL_PROFILES` precisa de uma linha aqui. */
const REDES = [
  { host: 'instagram.com', nome: 'Instagram', d: 'M8 3h8a5 5 0 0 1 5 5v8a5 5 0 0 1-5 5H8a5 5 0 0 1-5-5V8a5 5 0 0 1 5-5ZM12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8ZM17 7h.01' },
  { host: 'facebook.com', nome: 'Facebook', d: 'M16.5 3.5H15a4 4 0 0 0-4 4V21M7 12.5h8' },
  { host: 'linkedin.com', nome: 'LinkedIn', d: 'M5.5 10v9M5.5 5.5v.01M11 19v-9M11 14a4 4 0 0 1 8 0v5' },
];

export default function Redes() {
  return (
    <ul className="nt-redes">
      {REDES.map((r) => {
        const href = SOCIAL_PROFILES.find((p) => p.includes(r.host));
        return href && (
          <li key={r.host}>
            <a href={href} target="_blank" rel="noopener noreferrer" aria-label={`${r.nome} da Tenka`}>
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d={r.d} /></svg>
            </a>
          </li>
        );
      })}
    </ul>
  );
}
