import { ABERTURAS } from './conteudo';
import type { Divisao } from './contrato';

/** Traçado original de `public/images/brand/tenka-*.svg`: dois triângulos entrelaçados e as letras. */
export const TRIANGULOS = [
  'M0,0l12.27,20.95,54.44,92.87,11.66,19.92,12.2-20.69,54.31-92.1L157.22,0H0ZM78.89,93.13L36.58,20.95h84.87l-42.56,72.19Z',
  'M157.22,148.01l-12.27-20.95-54.44-92.87-11.66-19.92-12.2,20.69L12.35,127.06,0,148.01h157.22ZM78.33,54.87l42.31,72.19H35.77l42.56-72.19Z',
];
const LETRAS = [
  '226.81 85.71 203 85.75 202.89 22.28 165.27 22.17 165.29 .04 263.54 .04 263.67 22.19 226.81 22.28 226.81 85.71',
  '310.29 51.34 300.69 65.91 358.02 66.01 357.75 85.74 272.98 85.71 272.88 70.06 290.25 45.89 273.59 .16 357.85 .07 357.88 20 302.89 20.11 308.72 32.71 346.74 32.68 346.68 51.48 310.29 51.34',
  '470.38 85.37 439.63 85.79 395.85 27.22 395.47 85.5 371.26 85.6 371.19 .11 403.12 .14 445.93 57.85 446.26 .14 470.38 .12 470.38 85.37',
  '649.38 0 689.92 85.35 663.39 85.44 634.73 23.28 606.17 85.62 553.26 85.65 533.45 54.65 508.27 85.51 485.33 85.6 485.26 .25 509.49 .19 509.78 53.03 552.51 .17 579.01 .26 549.33 36.3 580.74 83.64 619.71 .21 649.38 0',
];

/** O símbolo usa `--nv-logo` (cor da divisão); as letras herdam a cor do texto. */
export default function Logo({ divisao, className }: { divisao: Divisao; className?: string }) {
  const { nome } = ABERTURAS[divisao];
  return (
    <svg className={className} viewBox="0 0 726.22 148.01" role="img" aria-label={nome} fill="currentColor">
      <g fill="var(--nv-logo)">
        {TRIANGULOS.map((d) => <path key={d} className="nv-tri" d={d} />)}
      </g>
      <g className="nv-letras">
        {LETRAS.map((p) => <polygon key={p} points={p} />)}
        <path fill="var(--nv-logo)" d="M726.22,85.22l-62.88.24c-3.02-6.6-6.04-13.2-9.06-19.8h71.9l.04,19.55Z" />
        <text x="198.12" y="147" fontFamily="Montserrat, sans-serif" fontWeight="800" fontSize="46">
          {nome.replace('Tenka ', '').toUpperCase()}
        </text>
      </g>
    </svg>
  );
}
