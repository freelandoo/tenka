/** Mantém títulos e nomes em uma linha, sem interferir na formatação do WhatsApp. */
export function messageText(value: string): string {
  return value.replace(/[\s*_~`]+/g, ' ').trim();
}

export function countedHeading(title: string, count: number): string {
  return `*${title}${count > 4 ? ` (${count})` : ''}*`;
}
